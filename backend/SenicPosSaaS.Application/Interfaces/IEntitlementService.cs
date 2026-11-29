using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Interfaces;

/// <summary>The switch for enforcement (PlatformIntegration:EnforceEntitlements).</summary>
public interface IEntitlementSettings
{
    /// <summary>
    /// False: nothing is blocked, limited or gated, whatever the stored entitlements say. It
    /// stays false until every existing tenant has received an entitlement from the platform.
    /// </summary>
    bool EnforceEntitlements { get; }
}

/// <summary>
/// The one place that answers "what may this tenant do": it reads the entitlement the tenants
/// platform pushed and the tenant's current usage. Every method allows everything while
/// enforcement is off. The <c>Ensure…</c> methods throw an exception the API turns into a
/// response with a code from <see cref="Common.ErrorCodes"/>.
/// </summary>
public interface IEntitlementService
{
    /// <summary>
    /// For sign-in and for refreshing a session. Refuses (403 subscription_inactive) a tenant
    /// with no entitlement, with a status that does not allow work, or past its block date.
    /// </summary>
    Task EnsureCanSignInAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Before a user is added or let back in. Refuses (409 user_limit_reached) at the limit.
    /// Otherwise the returned scope holds the seat: add the user, save, then commit the scope.
    /// Until then another request of the tenant asking for a seat waits, so two requests at once
    /// cannot both take the last one.
    /// </summary>
    Task<ITenantLockScope> ReserveUserSeatAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Before <paramref name="count"/> items are added. Refuses (409 product_limit_reached) when
    /// they do not fit; otherwise holds the room as <see cref="ReserveUserSeatAsync"/> does.
    /// </summary>
    Task<ITenantLockScope> ReserveItemsAsync(Guid tenantId, int count, CancellationToken cancellationToken = default);

    /// <param name="featureKey">One of <see cref="Common.PlatformCatalog.Features"/>.</param>
    Task<bool> HasFeatureAsync(Guid tenantId, string featureKey, CancellationToken cancellationToken = default);

    /// <summary>Refuses (403 feature_not_in_plan) when the feature is off for the tenant.</summary>
    Task EnsureFeatureAsync(Guid tenantId, string featureKey, CancellationToken cancellationToken = default);

    /// <summary>What the shop sees about its own plan. Null when no entitlement is on record.</summary>
    Task<CurrentSubscriptionDto?> GetCurrentAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>Current usage, keyed like the limits (<see cref="Common.PlatformCatalog.Limits"/>).</summary>
    Task<Dictionary<string, int>> GetUsageAsync(Guid tenantId, CancellationToken cancellationToken = default);
}
