using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// Legacy. Plans and renewals are now owned by the tenants platform and arrive as a
/// <see cref="TenantEntitlement"/>; nothing writes this any more. Only the integration API reads
/// it, as the <c>legacy</c> block the platform imports a tenant's subscription from. The table is
/// kept because dropping it would destroy data that cannot be recovered; remove it in a later
/// migration once the platform holds every tenant's subscription.
/// </summary>
public class Subscription : BaseEntity
{
    public Guid TenantId { get; set; }
    public string TenantName { get; set; } = string.Empty;
    public SubscriptionPlan Plan { get; set; }
    public SubscriptionStatus Status { get; set; }
    public DateTime StartDate { get; set; }
    public DateTime EndDate { get; set; }
    public decimal MonthlyFee { get; set; }
    public bool AutoRenew { get; set; } = true;
    public string? PaymentReference { get; set; }
    public DateTime? LastPaymentDate { get; set; }
}
