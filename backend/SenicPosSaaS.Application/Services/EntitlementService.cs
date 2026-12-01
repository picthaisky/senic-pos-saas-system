using Microsoft.Extensions.Logging;
using System.Text.Json;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class EntitlementService : IEntitlementService
{
    private readonly IRepository<TenantEntitlement> _entitlements;
    private readonly IRepository<User> _users;
    private readonly IRepository<InventoryItem> _items;
    private readonly IEntitlementSettings _settings;
    private readonly ITenantLock _lock;
    private readonly ILogger<EntitlementService> _logger;

    /// <summary>How often one blocked tenant is named in the log: its open pages keep asking.</summary>
    public static readonly TimeSpan BlockedLogEvery = TimeSpan.FromMinutes(10);
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, DateTime> BlockedLogged = new();

    /// <summary>For tests: as if no blocked tenant was reported yet.</summary>
    public static void ForgetBlockedLog() => BlockedLogged.Clear();

    public EntitlementService(
        IRepository<TenantEntitlement> entitlements,
        IRepository<User> users,
        IRepository<InventoryItem> items,
        IEntitlementSettings settings,
        ITenantLock tenantLock,
        ILogger<EntitlementService>? logger = null)
    {
        _logger = logger ?? Microsoft.Extensions.Logging.Abstractions.NullLogger<EntitlementService>.Instance;
        _entitlements = entitlements;
        _users = users;
        _items = items;
        _settings = settings;
        _lock = tenantLock;
    }

    /// <summary>
    /// The rule of the contract: Trial, Active and PastDue let the tenant work, until
    /// <see cref="TenantEntitlement.BlockAfter"/> if one is set. No entitlement: no work.
    /// </summary>
    public static bool AllowsWork(TenantEntitlement? entitlement, DateTime utcNow) =>
        entitlement is { Status: EntitlementStatus.Trial or EntitlementStatus.Active or EntitlementStatus.PastDue }
        && (entitlement.BlockAfter == null || utcNow < entitlement.BlockAfter);

    public async Task EnsureCanSignInAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        if (!_settings.EnforceEntitlements) return;
        await RequireWorkingAsync(tenantId, cancellationToken);
    }

    public async Task<ITenantLockScope> ReserveUserSeatAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        if (!_settings.EnforceEntitlements) return NoTenantLock.Instance;

        var entitlement = await RequireWorkingAsync(tenantId, cancellationToken);
        if (LimitOf(entitlement, PlatformCatalog.Limits.MaxUsers) is not { } limit) return NoTenantLock.Instance;

        return await CountUnderLockAsync(tenantId, PlatformCatalog.Limits.MaxUsers, async () =>
        {
            if (await CountUsersAsync(tenantId, cancellationToken) >= limit)
                throw new ConflictException(ErrorCodes.UserLimitReached, $"The plan allows {limit} active users.", ("limit", limit));
        }, cancellationToken);
    }

    public async Task<ITenantLockScope> ReserveItemsAsync(Guid tenantId, int count, CancellationToken cancellationToken = default)
    {
        if (!_settings.EnforceEntitlements || count <= 0) return NoTenantLock.Instance;

        var entitlement = await RequireWorkingAsync(tenantId, cancellationToken);
        if (LimitOf(entitlement, PlatformCatalog.Limits.MaxProducts) is not { } limit) return NoTenantLock.Instance;

        return await CountUnderLockAsync(tenantId, PlatformCatalog.Limits.MaxProducts, async () =>
        {
            if (await CountItemsAsync(tenantId, cancellationToken) + count > limit)
                throw new ConflictException(ErrorCodes.ProductLimitReached, $"The plan allows {limit} items.", ("limit", limit));
        }, cancellationToken);
    }

    /// <summary>
    /// Counts with the tenant's lock for that limit held, and keeps holding it for the caller's
    /// insert: counted and then added without it, requests sent at once all pass the same count
    /// (a file import as many times over as it has rows). Released at once when refused.
    /// </summary>
    private async Task<ITenantLockScope> CountUnderLockAsync(Guid tenantId, string limitKey, Func<Task> check, CancellationToken cancellationToken)
    {
        var scope = await _lock.AcquireAsync(tenantId, limitKey, cancellationToken);
        try
        {
            await check();
            return scope;
        }
        catch
        {
            await scope.DisposeAsync();
            throw;
        }
    }

    public async Task<bool> HasFeatureAsync(Guid tenantId, string featureKey, CancellationToken cancellationToken = default)
    {
        if (!_settings.EnforceEntitlements) return true;

        var entitlement = await FindAsync(tenantId, cancellationToken);
        return entitlement != null && ReadFeatures(entitlement.Features).Contains(featureKey);
    }

    public async Task EnsureFeatureAsync(Guid tenantId, string featureKey, CancellationToken cancellationToken = default)
    {
        if (!await HasFeatureAsync(tenantId, featureKey, cancellationToken))
            throw new ForbiddenException(ErrorCodes.FeatureNotInPlan, $"The shop's plan does not include {featureKey}.");
    }

    public async Task<CurrentSubscriptionDto?> GetCurrentAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        var entitlement = await FindAsync(tenantId, cancellationToken);
        if (entitlement == null) return null;

        // One moment and one reading of the switch for the whole answer, so it cannot disagree with itself.
        var now = DateTime.UtcNow;
        var enforced = _settings.EnforceEntitlements;
        var features = ReadFeatures(entitlement.Features);
        return new CurrentSubscriptionDto
        {
            PlanCode = entitlement.PlanCode,
            PlanName = entitlement.PlanName,
            Status = entitlement.Status,
            ValidUntil = AsUtc(entitlement.ValidUntil),
            DaysUntilExpiry = entitlement.ValidUntil is { } end ? (int)Math.Floor((end - now).TotalDays) : null,
            BlockAfter = AsUtc(entitlement.BlockAfter),
            Limits = PlatformCatalog.LimitKeys.ToDictionary(k => k.Key, k => LimitOf(entitlement, k.Key) ?? -1),
            Features = PlatformCatalog.FeatureKeys.Select(k => k.Key).Where(features.Contains).ToList(),
            Usage = await GetUsageAsync(tenantId, cancellationToken),
            Enforced = enforced,
            MayWork = !enforced || AllowsWork(entitlement, now)
        };
    }

    public async Task<Dictionary<string, int>> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken = default) => new()
    {
        [PlatformCatalog.Limits.MaxUsers] = await CountUsersAsync(tenantId, cancellationToken),
        [PlatformCatalog.Limits.MaxProducts] = await CountItemsAsync(tenantId, cancellationToken)
    };

    /// <summary>The maximum for a limit key, or null when the plan does not limit it (key absent, or negative).</summary>
    public static int? LimitOf(TenantEntitlement entitlement, string limitKey) =>
        ReadLimits(entitlement.Limits).TryGetValue(limitKey, out var limit) && limit >= 0 ? limit : null;

    public static Dictionary<string, int> ReadLimits(string json) =>
        JsonSerializer.Deserialize<Dictionary<string, int>>(json) ?? [];

    public static HashSet<string> ReadFeatures(string json) =>
        JsonSerializer.Deserialize<HashSet<string>>(json) ?? [];

    private Task<int> CountUsersAsync(Guid tenantId, CancellationToken cancellationToken) =>
        _users.CountAsync(u => u.TenantId == tenantId && u.IsActive, cancellationToken);

    private Task<int> CountItemsAsync(Guid tenantId, CancellationToken cancellationToken) =>
        _items.CountAsync(i => i.TenantId == tenantId, cancellationToken);

    private async Task<TenantEntitlement> RequireWorkingAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        var entitlement = await FindAsync(tenantId, cancellationToken);
        var now = DateTime.UtcNow;
        if (!AllowsWork(entitlement, now))
        {
            LogBlocked(tenantId, entitlement, now);
            throw new ForbiddenException(ErrorCodes.SubscriptionInactive, "The shop's subscription does not allow it to be used at the moment.");
        }
        return entitlement!;
    }

    /// <summary>
    /// Says in the log which tenant was stopped and why, so that after enforcement is switched on
    /// an operator can list the shops that were blocked. Once per tenant in ten minutes.
    /// </summary>
    private void LogBlocked(Guid tenantId, TenantEntitlement? entitlement, DateTime now)
    {
        if (BlockedLogged.TryGetValue(tenantId, out var before) && now - before < BlockedLogEvery) return;
        BlockedLogged[tenantId] = now;
        var reason = entitlement == null ? "no_entitlement"
            : entitlement.BlockAfter != null && now >= entitlement.BlockAfter ? "past_block_date"
            : "status";
        _logger.LogWarning("Blocked tenant {TenantId}: {Reason} (status {Status}, valid until {ValidUntil:o}, block after {BlockAfter:o})",
            tenantId, reason, entitlement?.Status.ToString() ?? "none", entitlement?.ValidUntil, entitlement?.BlockAfter);
    }

    private async Task<TenantEntitlement?> FindAsync(Guid tenantId, CancellationToken cancellationToken) =>
        (await _entitlements.FindAsync(e => e.TenantId == tenantId, cancellationToken)).FirstOrDefault();

    private static DateTime? AsUtc(DateTime? value) =>
        value is { } time ? DateTime.SpecifyKind(time, DateTimeKind.Utc) : null;
}
