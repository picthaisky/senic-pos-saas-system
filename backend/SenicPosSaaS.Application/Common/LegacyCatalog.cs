using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.Common;

/// <summary>
/// What this product sold on its own before the tenants platform, for the platform's import
/// (GET /legacy/plans and the <c>legacy</c> block of a tenant). It reads the old Subscriptions
/// table and never changes it. The platform creates its plans from <see cref="Plans"/> once and
/// gives each imported tenant a subscription from its legacy block; the entitlement it then pushes
/// must leave the tenant exactly where it is.
///
/// The mapping is the one the migrations used when they turned each old subscription into a
/// version-0 entitlement (plan codes in AddTenantsAndEntitlements, statuses as corrected by
/// KeepPrePlatformShopsWorking), so the import and that entitlement agree on plan code and
/// status. Never change a code: the platform keys its plans by it.
/// </summary>
public static class LegacyCatalog
{
    /// <param name="MonthlyPrice">What the old SubscriptionService charged for the plan (it put this in MonthlyFee).</param>
    public sealed record Plan(string Code, string Name, decimal MonthlyPrice);

    public static readonly Plan Basic = new("basic", "Basic", 299m);
    public static readonly Plan Pro = new("pro", "Pro", 599m);
    public static readonly Plan Enterprise = new("enterprise", "Enterprise", 1499m);

    /// <summary>In the order of <see cref="SubscriptionPlan"/>. Each was on sale until the platform took over.</summary>
    public static readonly IReadOnlyList<Plan> Plans = [Basic, Pro, Enterprise];

    /// <summary>
    /// Nothing was ever limited or switched off before the platform: every limit this product
    /// knows is unlimited (-1) and every feature it knows is on, on every plan.
    /// </summary>
    public static Dictionary<string, int> Limits() =>
        PlatformCatalog.LimitKeys.ToDictionary(k => k.Key, _ => -1);

    /// <inheritdoc cref="Limits"/>
    public static List<string> Features() =>
        PlatformCatalog.FeatureKeys.Select(k => k.Key).ToList();

    /// <summary>The plan of an old subscription. A value outside the enum reads as Enterprise, as in the migration.</summary>
    public static Plan PlanOf(SubscriptionPlan plan) => plan switch
    {
        SubscriptionPlan.Basic => Basic,
        SubscriptionPlan.Pro => Pro,
        _ => Enterprise
    };

    /// <summary>
    /// The status of an old subscription in the contract's terms: Active, whatever the row says
    /// (a value outside the enum included). Nothing in this product ever stopped a shop on
    /// Subscriptions.Status, as nothing ever stopped one on its EndDate: sign-in looked only at
    /// the user, the old SubscriptionService only ever wrote Active, and nothing reads the column
    /// today. So every shop with a row works today, and a status that does not let it work would
    /// stop it the moment the platform's entitlement is enforced.
    /// </summary>
    public static EntitlementStatus StatusOf(SubscriptionStatus status) => EntitlementStatus.Active;
}
