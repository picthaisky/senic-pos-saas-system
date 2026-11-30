using System.Text.Json;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class OwnerRecoveryService : IOwnerRecoveryService
{
    private static readonly JsonSerializerOptions AuditJson = new(JsonSerializerDefaults.Web);

    private sealed record Change(object? Old, object? New);

    private readonly IRepository<OwnerRecovery> _recoveries;
    private readonly IRepository<User> _users;
    private readonly IRepository<RefreshToken> _refreshTokens;
    private readonly IRepository<AuditLog> _auditLogs;
    private readonly ITenantRepository _tenants;
    private readonly IPasswordHasher _passwordHasher;
    private readonly ITenantLock _lock;
    private readonly IOwnerRecoverySettings _settings;

    public OwnerRecoveryService(
        IRepository<OwnerRecovery> recoveries,
        IRepository<User> users,
        IRepository<RefreshToken> refreshTokens,
        IRepository<AuditLog> auditLogs,
        ITenantRepository tenants,
        IPasswordHasher passwordHasher,
        ITenantLock tenantLock,
        IOwnerRecoverySettings settings)
    {
        _recoveries = recoveries;
        _users = users;
        _refreshTokens = refreshTokens;
        _auditLogs = auditLogs;
        _tenants = tenants;
        _passwordHasher = passwordHasher;
        _lock = tenantLock;
        _settings = settings;
    }

    public async Task<List<RecoverableOwnerDto>> ListOwnersAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await RequireTenantAsync(tenantId, cancellationToken);
        var owners = await _users.FindAsync(u => u.TenantId == tenantId && u.Role == UserRole.Owner && u.IsActive, cancellationToken);
        return owners
            .OrderBy(u => u.CreatedAt)
            .ThenBy(u => u.Id)
            .Select(u => new RecoverableOwnerDto { Id = u.Id, DisplayName = u.Name, Email = u.Email })
            .ToList();
    }

    public async Task<OwnerRecoveryLinkDto> CreateLinkAsync(Guid tenantId, OwnerRecoveryRequestDto request, string actor, CancellationToken cancellationToken = default)
    {
        var page = _settings.PageUrl
            ?? throw new UnavailableException(PlatformErrorCodes.RecoveryNotConfigured, "This product has no valid public HTTPS address to build the link from (OwnerRecovery:PublicUrl).");
        await RequireTenantAsync(tenantId, cancellationToken);

        var requestId = request.RequestId!.Value;
        var ownerId = request.OwnerId!.Value;

        // One at a time per owner, so the link made last is the only one that works, and none is
        // made while an earlier one is being used.
        await using var sessions = await _lock.AcquireAsync(ownerId, UserSessions.Lock, cancellationToken);

        if (await _recoveries.CountAsync(r => r.RequestId == requestId, cancellationToken) > 0)
            throw AlreadyRequested();

        var owner = await _users.GetByIdAsync(ownerId, cancellationToken);
        if (!IsActiveOwner(owner, tenantId))
            throw new NotFoundException(PlatformErrorCodes.OwnerNotFound, "The tenant has no active owner with this id.");

        var now = Now();
        foreach (var earlier in await _recoveries.FindAsync(r => r.UserId == ownerId && r.UsedAt == null && r.CancelledAt == null, cancellationToken))
            earlier.CancelledAt = now;

        var token = SecretToken.NewForUrl();
        var recovery = new OwnerRecovery
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            UserId = ownerId,
            RequestId = requestId,
            TokenHash = SecretToken.Hash(token),
            Reason = request.Reason,
            ExpiresAt = now + _settings.LinkLifetime,
            CreatedAt = now,
            CreatedBy = actor
        };
        await _recoveries.AddAsync(recovery, cancellationToken);
        await AuditAsync(recovery, AuditAction.Created, owner!.Email, now, new()
        {
            ["reason"] = new(null, recovery.Reason),
            ["expiresAt"] = new(null, recovery.ExpiresAt)
        }, cancellationToken);

        try
        {
            await _recoveries.SaveChangesAsync(cancellationToken);
        }
        catch (DuplicateKeyException)
        {
            // The same request id at the same moment for another owner, whose lock is another one.
            throw AlreadyRequested();
        }
        await sessions.CommitAsync(cancellationToken);

        // In the fragment: a browser never sends it, so it is in no server's or proxy's log.
        return new OwnerRecoveryLinkDto { RecoveryUrl = $"{page}#token={token}", ExpiresAt = recovery.ExpiresAt };
    }

    public async Task<RecoveryAccountDto?> FindAccountAsync(string token, CancellationToken cancellationToken = default)
    {
        if (await FindUsableAsync(SecretToken.Hash(token), cancellationToken) is not var (recovery, owner))
            return null;

        var tenant = await _tenants.GetByIdAsync(recovery.TenantId, cancellationToken);
        return new RecoveryAccountDto
        {
            ShopName = tenant?.Name ?? string.Empty,
            Name = owner.Name,
            Email = owner.Email,
            ExpiresAt = DateTime.SpecifyKind(recovery.ExpiresAt, DateTimeKind.Utc)
        };
    }

    public async Task<RecoveredAccount?> CompleteAsync(string token, string newPassword, CancellationToken cancellationToken = default)
    {
        var tokenHash = SecretToken.Hash(token);
        if (await FindUsableAsync(tokenHash, cancellationToken) is not var (seen, _))
            return null;

        // Hashed before the lock is held: it is slow, and the owner's sign-ins wait for the lock.
        var passwordHash = _passwordHasher.Hash(newPassword);

        await using var sessions = await _lock.AcquireAsync(seen.UserId, UserSessions.Lock, cancellationToken);
        // Read again now that nobody else can change it: the token may have been used, or replaced
        // by a newer one, while this request waited.
        _recoveries.DiscardChanges();
        if (await FindUsableAsync(tokenHash, cancellationToken) is not var (recovery, owner))
            return null;

        // Both are tracked, so only these columns are written: the owner's name or role changed
        // by someone else at the same moment is kept.
        var now = Now();
        owner.PasswordHash = passwordHash;
        owner.UpdatedAt = now;
        recovery.UsedAt = now;
        recovery.UpdatedAt = now;
        await UserSessions.RevokeAsync(_refreshTokens, owner.Id, exceptTokenHash: null, cancellationToken);

        // Recorded under whoever asked for the link, because that is what let someone in. Nobody
        // is signed in, so there is no user of the shop to name.
        await AuditAsync(recovery, AuditAction.Updated, owner.Email, now, new()
        {
            ["usedAt"] = new(null, now),
            ["passwordHash"] = new("***", "***")
        }, cancellationToken);
        await _recoveries.SaveChangesAsync(cancellationToken);

        var tenant = await _tenants.GetByIdAsync(recovery.TenantId, cancellationToken);
        await sessions.CommitAsync(cancellationToken);

        return new RecoveredAccount(recovery.TenantId, new RecoveryCompletedDto
        {
            ShopCode = LoginCode.Format(tenant?.LoginCode) ?? recovery.TenantId.ToString(),
            Email = owner.Email
        });
    }

    /// <summary>
    /// The link and its owner, if it can be used now. It never says why not: an unknown, used,
    /// replaced or expired token, and an account that is no longer an active owner, look the same.
    /// </summary>
    private async Task<(OwnerRecovery Recovery, User Owner)?> FindUsableAsync(string tokenHash, CancellationToken cancellationToken)
    {
        var recovery = (await _recoveries.FindAsync(r => r.TokenHash == tokenHash, cancellationToken)).FirstOrDefault();
        if (recovery == null || !recovery.IsUsable(DateTime.UtcNow))
            return null;

        var owner = await _users.GetByIdAsync(recovery.UserId, cancellationToken);
        return IsActiveOwner(owner, recovery.TenantId) ? (recovery, owner!) : null;
    }

    private static bool IsActiveOwner(User? user, Guid tenantId) =>
        user is { IsActive: true, Role: UserRole.Owner } && user.TenantId == tenantId;

    private async Task RequireTenantAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (await _tenants.GetByIdAsync(tenantId, cancellationToken) == null)
            throw new NotFoundException(PlatformErrorCodes.TenantNotFound, $"Tenant {tenantId} is not known to this product.");
    }

    private static ConflictException AlreadyRequested() =>
        new(PlatformErrorCodes.RecoveryAlreadyRequested, "This request id was used before, and its link is not shown again. Send a new request id to get a new link.");

    private Task AuditAsync(OwnerRecovery recovery, AuditAction action, string label, DateTime now, Dictionary<string, Change> changes, CancellationToken cancellationToken) =>
        _auditLogs.AddAsync(new AuditLog
        {
            Id = Guid.NewGuid(),
            TenantId = recovery.TenantId,
            UserId = Guid.Empty,
            Actor = recovery.CreatedBy,
            Action = action,
            EntityType = nameof(OwnerRecovery),
            EntityId = recovery.Id,
            EntityLabel = label,
            Changes = JsonSerializer.Serialize(changes, AuditJson),
            CreatedAt = now
        }, cancellationToken);

    /// <summary>To the microsecond, which is what PostgreSQL keeps: the answer is what is stored.</summary>
    private static DateTime Now()
    {
        var utcNow = DateTime.UtcNow;
        return new DateTime(utcNow.Ticks - utcNow.Ticks % TimeSpan.TicksPerMicrosecond, DateTimeKind.Utc);
    }
}
