using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Subscription;

/// <summary>
/// The shop's plan as the tenants platform last set it, with what the shop uses of it
/// (GET /api/subscriptions/current). Read-only here: plans are changed on the platform.
/// </summary>
public class CurrentSubscriptionDto
{
    public string PlanCode { get; set; } = string.Empty;
    public string PlanName { get; set; } = string.Empty;
    public EntitlementStatus Status { get; set; }

    /// <summary>End of the paid or trial period; null when the plan has no end.</summary>
    public DateTime? ValidUntil { get; set; }

    /// <summary>When the shop stops working even though its status allows work; null when no time is set.</summary>
    public DateTime? BlockAfter { get; set; }

    /// <summary>Whole days until <see cref="ValidUntil"/>, negative once it has passed; null when there is no end.</summary>
    public int? DaysUntilExpiry { get; set; }

    /// <summary>Every limit this product knows → the plan's maximum; -1 means unlimited.</summary>
    public Dictionary<string, int> Limits { get; set; } = [];

    /// <summary>The features this product knows that the plan switches on.</summary>
    public List<string> Features { get; set; } = [];

    /// <summary>What the shop uses now, keyed like <see cref="Limits"/>.</summary>
    public Dictionary<string, int> Usage { get; set; } = [];

    /// <summary>
    /// False while this installation does not enforce plans yet: limits and features are then
    /// shown for information and nothing is blocked.
    /// </summary>
    public bool Enforced { get; set; }

    /// <summary>
    /// Whether the shop may be used now, by the rule that sign-in follows and this server's
    /// clock. Always true while <see cref="Enforced"/> is false.
    /// </summary>
    public bool MayWork { get; set; }
}
