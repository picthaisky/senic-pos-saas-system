using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

/// <summary>
/// What the tenants platform does to this product through the integration API: register and
/// update tenants, replace their entitlement, read their usage and, for the import, the
/// subscription each had before the platform (read-only). It works across tenants, so it
/// must only ever be reached through the integration API's access checks, never from a
/// tenant's own request.
/// </summary>
public interface IPlatformTenantService
{
    Task<PageDto<TenantStateDto>> ListAsync(int page, int pageSize, CancellationToken cancellationToken = default);

    /// <summary>Null when the tenant is not known.</summary>
    Task<TenantStateDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Creates the tenant with its settings and first owner in one transaction, or updates the
    /// profile of an existing one (its users and settings are never touched).
    /// </summary>
    /// <param name="actor">Who caused the call at the platform; recorded in the audit log.</param>
    Task<(TenantStateDto Tenant, bool Created)> UpsertAsync(Guid tenantId, TenantUpsertDto dto, string actor, CancellationToken cancellationToken = default);

    /// <summary>
    /// Stores the entitlement if its version is higher than the stored one, and returns the one
    /// now in force. Null when the tenant is not known.
    /// </summary>
    Task<EntitlementDto?> PutEntitlementAsync(Guid tenantId, EntitlementDto dto, string actor, CancellationToken cancellationToken = default);

    /// <summary>Null when the tenant is not known.</summary>
    Task<UsageDto?> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken = default);
}

public class PlatformTenantService : IPlatformTenantService
{
    /// <summary>A write that collided with the same write from another request is tried again this often.</summary>
    private const int MaxAttempts = 3;

    private static readonly JsonSerializerOptions AuditJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private sealed record Change(object? Old, object? New);

    private readonly ITenantRepository _tenants;
    private readonly IRepository<TenantEntitlement> _entitlements;
    private readonly IRepository<Subscription> _legacySubscriptions;
    private readonly IRepository<ShopSettings> _settings;
    private readonly IRepository<User> _users;
    private readonly IRepository<AuditLog> _auditLogs;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IEntitlementService _usage;
    private readonly ILoginCodeGenerator _loginCodes;
    private readonly TimeProvider _time;

    public PlatformTenantService(
        ITenantRepository tenants,
        IRepository<TenantEntitlement> entitlements,
        IRepository<Subscription> legacySubscriptions,
        IRepository<ShopSettings> settings,
        IRepository<User> users,
        IRepository<AuditLog> auditLogs,
        IPasswordHasher passwordHasher,
        IEntitlementService usage,
        ILoginCodeGenerator loginCodes,
        TimeProvider time)
    {
        _tenants = tenants;
        _entitlements = entitlements;
        _legacySubscriptions = legacySubscriptions;
        _settings = settings;
        _users = users;
        _auditLogs = auditLogs;
        _passwordHasher = passwordHasher;
        _usage = usage;
        _loginCodes = loginCodes;
        _time = time;
    }

    public async Task<PageDto<TenantStateDto>> ListAsync(int page, int pageSize, CancellationToken cancellationToken = default)
    {
        var (tenants, total) = await _tenants.ListAsync((page - 1) * pageSize, pageSize, cancellationToken);
        var ids = tenants.Select(t => t.Id).ToList();
        var entitlements = (await _entitlements.FindAsync(e => ids.Contains(e.TenantId), cancellationToken))
            .ToDictionary(e => e.TenantId);
        // One per tenant at most (unique index on TenantId).
        var legacy = (await _legacySubscriptions.FindAsync(s => ids.Contains(s.TenantId), cancellationToken))
            .ToDictionary(s => s.TenantId);
        // One instant for the whole page, so no two shops of it are judged at different moments.
        var now = _time.GetUtcNow().UtcDateTime;

        return new PageDto<TenantStateDto>
        {
            Items = tenants.Select(t => MapToState(t, entitlements.GetValueOrDefault(t.Id), legacy.GetValueOrDefault(t.Id), now)).ToList(),
            Total = total,
            Page = page,
            PageSize = pageSize
        };
    }

    public async Task<TenantStateDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        var tenant = await _tenants.GetByIdAsync(tenantId, cancellationToken);
        return tenant == null ? null : await StateOfAsync(tenant, cancellationToken);
    }

    public Task<(TenantStateDto Tenant, bool Created)> UpsertAsync(Guid tenantId, TenantUpsertDto dto, string actor, CancellationToken cancellationToken = default) =>
        // Two creations of the same tenant at once: one wins, the other finds the tenant on its
        // second attempt and becomes an update. Two tenants that drew the same shop code at
        // once: the other draws again.
        RetryAsync(() => UpsertOnceAsync(tenantId, dto, actor, cancellationToken));

    public Task<EntitlementDto?> PutEntitlementAsync(Guid tenantId, EntitlementDto dto, string actor, CancellationToken cancellationToken = default) =>
        // Two pushes at once: the loser re-reads and compares versions again, so the higher
        // version is the one that stays whatever the order of arrival.
        RetryAsync(() => PutEntitlementOnceAsync(tenantId, dto, actor, cancellationToken));

    public async Task<UsageDto?> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        if (await _tenants.GetByIdAsync(tenantId, cancellationToken) == null)
            return null;

        return new UsageDto
        {
            AsOf = DateTime.UtcNow,
            Metrics = await _usage.GetUsageAsync(tenantId, cancellationToken)
        };
    }

    private async Task<(TenantStateDto Tenant, bool Created)> UpsertOnceAsync(Guid tenantId, TenantUpsertDto dto, string actor, CancellationToken cancellationToken)
    {
        var name = dto.Name.Trim();
        var taxId = NullIfBlank(dto.TaxId);
        var email = NullIfBlank(dto.Email);
        var phone = NullIfBlank(dto.Phone);
        var address = NullIfBlank(dto.Address);
        // PostgreSQL keeps microseconds. Cut the rest now, so the 201 answer carries exactly the
        // createdAt every later answer reads back (the contract says repeats answer the same body).
        var utcNow = DateTime.UtcNow;
        var now = new DateTime(utcNow.Ticks - utcNow.Ticks % 10, DateTimeKind.Utc);

        var tenant = await _tenants.GetByIdAsync(tenantId, cancellationToken);
        if (tenant != null)
        {
            var changes = new Dictionary<string, Change>();
            void Note(string field, string? before, string? after)
            {
                if (before != after) changes[field] = new Change(before, after);
            }
            Note("name", tenant.Name, name);
            Note("taxId", tenant.TaxId, taxId);
            Note("email", tenant.Email, email);
            Note("phone", tenant.Phone, phone);
            Note("address", tenant.Address, address);
            // Every tenant gets its code when it is created; this is for one that an older
            // version of this API created since (after going back to it for a while).
            var loginCode = tenant.LoginCode ?? await NextLoginCodeAsync(cancellationToken);
            Note("loginCode", tenant.LoginCode, loginCode);

            // The same body again changes nothing and records nothing.
            if (changes.Count > 0)
            {
                tenant.Name = name;
                tenant.TaxId = taxId;
                tenant.Email = email;
                tenant.Phone = phone;
                tenant.Address = address;
                tenant.LoginCode = loginCode;
                tenant.UpdatedAt = now;
                tenant.UpdatedBy = actor;
                await _tenants.UpdateAsync(tenant, cancellationToken);
                await AuditAsync(tenantId, actor, AuditAction.Updated, nameof(Tenant), tenantId, name, changes, now, cancellationToken);
                await _tenants.SaveChangesAsync(cancellationToken);
            }

            return (await StateOfAsync(tenant, cancellationToken), false);
        }

        tenant = new Tenant
        {
            Id = tenantId,
            Name = name,
            TaxId = taxId,
            Email = email,
            Phone = phone,
            Address = address,
            LoginCode = await NextLoginCodeAsync(cancellationToken),
            CreatedAt = now,
            CreatedBy = actor
        };
        var created = new Dictionary<string, Change>
        {
            ["name"] = new(null, name),
            ["taxId"] = new(null, taxId),
            ["email"] = new(null, email),
            ["phone"] = new(null, phone),
            ["address"] = new(null, address),
            ["loginCode"] = new(null, tenant.LoginCode)
        };

        // A shop that was working here before the registry existed (and was missed by the
        // migration's backfill, e.g. created by hand) already has users: it is only registered.
        var hasUsers = await _users.CountAsync(u => u.TenantId == tenantId, cancellationToken) > 0;
        if (!hasUsers)
        {
            var ownerEmail = NullIfBlank(dto.Owner?.Email)?.ToLower();
            if (dto.Owner == null || ownerEmail == null || !new EmailAddressAttribute().IsValid(ownerEmail))
                throw new InvalidRequestException(PlatformErrorCodes.OwnerRequired, "A new tenant needs an owner with an email address, a display name and a password.");

            await _users.AddAsync(new User
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                // Sign-in looks emails up in lower case.
                Email = ownerEmail,
                Name = dto.Owner.DisplayName.Trim(),
                PasswordHash = _passwordHasher.Hash(dto.Owner.Password),
                Role = UserRole.Owner,
                IsActive = true,
                CreatedAt = now,
                CreatedBy = actor
            }, cancellationToken);
            created["ownerEmail"] = new(null, ownerEmail);

            // What the shop prints on receipts starts as the registered profile; from here on it
            // is the shop's own to change. Its columns are narrower than the registry's.
            await _settings.AddAsync(new ShopSettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ShopName = name,
                Address = address,
                Phone = phone is { Length: <= 20 } ? phone : null,
                TaxId = taxId is { Length: <= 13 } ? taxId : null,
                CreatedAt = now,
                CreatedBy = actor
            }, cancellationToken);
        }

        await _tenants.AddAsync(tenant, cancellationToken);
        await AuditAsync(tenantId, actor, AuditAction.Created, nameof(Tenant), tenantId, name, created, now, cancellationToken);
        // One save, one transaction: the tenant, its settings, its owner and the audit entry.
        await _tenants.SaveChangesAsync(cancellationToken);

        return (await StateOfAsync(tenant, cancellationToken), true);
    }

    private async Task<EntitlementDto?> PutEntitlementOnceAsync(Guid tenantId, EntitlementDto dto, string actor, CancellationToken cancellationToken)
    {
        var tenant = await _tenants.GetByIdAsync(tenantId, cancellationToken);
        if (tenant == null) return null;

        var stored = await FindEntitlementAsync(tenantId, cancellationToken);
        if (stored != null && stored.Version >= dto.Version)
            return MapToDto(stored);

        var now = DateTime.UtcNow;
        var isNew = stored == null;
        var before = stored == null ? null : Describe(stored);
        stored ??= new TenantEntitlement { Id = Guid.NewGuid(), TenantId = tenantId, CreatedAt = now, CreatedBy = actor };

        stored.Version = dto.Version;
        stored.Status = dto.Status!.Value;
        stored.PlanCode = dto.PlanCode.Trim();
        stored.PlanName = dto.PlanName.Trim();
        stored.ValidUntil = AsUtc(dto.ValidUntil);
        stored.BlockAfter = AsUtc(dto.BlockAfter);
        // Stored as received, unknown keys included: a later version of this product may know them.
        stored.Limits = JsonSerializer.Serialize(dto.Limits ?? []);
        stored.Features = JsonSerializer.Serialize((dto.Features ?? []).Distinct().ToList());
        stored.IssuedAt = AsUtc(dto.IssuedAt)!.Value;
        stored.ReceivedAt = now;

        if (isNew)
        {
            await _entitlements.AddAsync(stored, cancellationToken);
        }
        else
        {
            stored.UpdatedAt = now;
            stored.UpdatedBy = actor;
            await _entitlements.UpdateAsync(stored, cancellationToken);
        }

        var after = Describe(stored);
        var changes = after
            .Where(field => before == null || !Equals(before[field.Key], field.Value))
            .ToDictionary(field => field.Key, field => new Change(before?[field.Key], field.Value));
        await AuditAsync(tenantId, actor, isNew ? AuditAction.Created : AuditAction.Updated, nameof(TenantEntitlement), stored.Id, stored.PlanName, changes, now, cancellationToken);
        await _entitlements.SaveChangesAsync(cancellationToken);

        return MapToDto(stored);
    }

    /// <summary>The fields of an entitlement as the audit log shows them.</summary>
    private static Dictionary<string, object?> Describe(TenantEntitlement entitlement) => new()
    {
        ["version"] = entitlement.Version,
        ["status"] = entitlement.Status.ToString(),
        ["planCode"] = entitlement.PlanCode,
        ["planName"] = entitlement.PlanName,
        ["validUntil"] = entitlement.ValidUntil,
        ["blockAfter"] = entitlement.BlockAfter,
        ["limits"] = entitlement.Limits,
        ["features"] = entitlement.Features
    };

    private async Task AuditAsync(Guid tenantId, string actor, AuditAction action, string entityType, Guid entityId, string label, Dictionary<string, Change> changes, DateTime now, CancellationToken cancellationToken)
    {
        await _auditLogs.AddAsync(new AuditLog
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            // Not a user of the shop: the platform, on behalf of the actor.
            UserId = Guid.Empty,
            Actor = actor,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            EntityLabel = label.Length > 200 ? label[..200] : label,
            Changes = JsonSerializer.Serialize(changes, AuditJson),
            CreatedAt = now
        }, cancellationToken);
    }

    private async Task<T> RetryAsync<T>(Func<Task<T>> attempt)
    {
        for (var number = 1; ; number++)
        {
            try
            {
                return await attempt();
            }
            catch (Exception exception) when (exception is ConcurrencyException or DuplicateKeyException)
            {
                _tenants.DiscardChanges();
                if (number >= MaxAttempts)
                    throw new ConflictException(PlatformErrorCodes.Busy, "The same record is being written by another request. Send the request again.");
            }
        }
    }

    private Task<string> NextLoginCodeAsync(CancellationToken cancellationToken) =>
        LoginCodeGenerator.NextFreeAsync(_loginCodes, async code =>
            await _tenants.CountAsync(t => t.LoginCode == code, cancellationToken) > 0);

    private async Task<TenantEntitlement?> FindEntitlementAsync(Guid tenantId, CancellationToken cancellationToken) =>
        (await _entitlements.FindAsync(e => e.TenantId == tenantId, cancellationToken)).FirstOrDefault();

    /// <summary>The tenant with its entitlement and its old subscription, as every answer about one reports it.</summary>
    private async Task<TenantStateDto> StateOfAsync(Tenant tenant, CancellationToken cancellationToken)
    {
        var entitlement = await FindEntitlementAsync(tenant.Id, cancellationToken);
        var legacy = (await _legacySubscriptions.FindAsync(s => s.TenantId == tenant.Id, cancellationToken)).FirstOrDefault();
        return MapToState(tenant, entitlement, legacy, _time.GetUtcNow().UtcDateTime);
    }

    private static TenantStateDto MapToState(Tenant tenant, TenantEntitlement? entitlement, Subscription? legacy, DateTime utcNow) => new()
    {
        TenantId = tenant.Id,
        LoginCode = LoginCode.Format(tenant.LoginCode),
        Name = tenant.Name,
        TaxId = tenant.TaxId,
        Email = tenant.Email,
        Phone = tenant.Phone,
        Address = tenant.Address,
        CreatedAt = AsUtc(tenant.CreatedAt)!.Value,
        Legacy = legacy == null ? null : MapToLegacy(legacy, utcNow),
        Entitlement = entitlement == null ? null : MapToDto(entitlement)
    };

    /// <summary>
    /// A row of the old Subscriptions table as the contract's LegacySubscription, read the way the
    /// migrations read it into a version-0 entitlement (<see cref="LegacyCatalog"/>). The old
    /// product billed by the month at MonthlyFee and renewed a month at a time. ValidUntil is
    /// EndDate only while it lies ahead of <paramref name="utcNow"/>; one that has passed, as it
    /// often has for a shop that still works, is no end (<see cref="LegacyCatalog.ValidUntilOf"/>).
    /// Only the row and the clock decide: never the entitlement, the platform's or the default.
    /// </summary>
    private static LegacySubscriptionDto MapToLegacy(Subscription subscription, DateTime utcNow) => new()
    {
        PlanCode = LegacyCatalog.PlanOf(subscription.Plan).Code,
        Status = LegacyCatalog.StatusOf(subscription.Status),
        ValidUntil = LegacyCatalog.ValidUntilOf(subscription.EndDate, utcNow),
        BillingCycle = LegacyBillingCycle.Monthly,
        Price = subscription.MonthlyFee >= 0 ? subscription.MonthlyFee : null
    };

    private static EntitlementDto MapToDto(TenantEntitlement entitlement) => new()
    {
        Version = entitlement.Version,
        Status = entitlement.Status,
        PlanCode = entitlement.PlanCode,
        PlanName = entitlement.PlanName,
        ValidUntil = AsUtc(entitlement.ValidUntil),
        BlockAfter = AsUtc(entitlement.BlockAfter),
        Limits = EntitlementService.ReadLimits(entitlement.Limits),
        Features = JsonSerializer.Deserialize<List<string>>(entitlement.Features) ?? [],
        IssuedAt = AsUtc(entitlement.IssuedAt)
    };

    /// <summary>
    /// Times are stored and reported in UTC. One that arrives with an offset is converted; one
    /// with neither "Z" nor an offset is taken as UTC, as the contract says times are.
    /// </summary>
    internal static DateTime? AsUtc(DateTime? value) => value switch
    {
        null => null,
        { Kind: DateTimeKind.Local } time => time.ToUniversalTime(),
        { } time => DateTime.SpecifyKind(time, DateTimeKind.Utc)
    };

    private static string? NullIfBlank(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
