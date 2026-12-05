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
    /// stop it the moment the platform's entitlement is enforced. No value of the row means
    /// "stopped", so the block never says Suspended, Cancelled or Expired.
    /// </summary>
    public static EntitlementStatus StatusOf(SubscriptionStatus status) => EntitlementStatus.Active;

    /// <summary>
    /// The end of an old subscription as the legacy block reports it at <paramref name="utcNow"/>:
    /// EndDate while it lies ahead, and no end at all (null) from the instant it is reached.
    ///
    /// Nothing in this product ever read EndDate to stop a shop, with plans enforced or not: the
    /// only check there is (EntitlementService.AllowsWork) looks at an entitlement's status and
    /// blockAfter, and the version-0 entitlement a shop from before the platform holds is Active
    /// with no blockAfter. So a date that has passed is not an end the shop ever met. The platform
    /// keeps every end date a product reports and imports a working status whose date is at or
    /// before its own now as lapsed (Expired, or PastDue within its grace days), which would stop a
    /// shop that works; one reported without a date runs until the date its operator chooses.
    ///
    /// The boundary is the platform's: it cuts the date to microseconds and takes
    /// <c>until &lt;= now</c> as lapsed. The date is cut the same way here and reported only when it
    /// is after <paramref name="utcNow"/>, so at the instant itself the answer is already null.
    /// </summary>
    public static DateTime? ValidUntilOf(DateTime endDate, DateTime utcNow)
    {
        var until = Services.PlatformTenantService.AsUtc(endDate)!.Value;
        until = new DateTime(until.Ticks - until.Ticks % 10, DateTimeKind.Utc);
        return until > utcNow ? until : null;
    }
}
