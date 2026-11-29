using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// A notice the tenants platform sends to the shops of this installation, as last received
/// through the integration API. It belongs to no single tenant (<see cref="TenantIds"/> and
/// <see cref="PlanCodes"/> say who sees it), and the platform alone writes it: nothing a shop's
/// user can call changes it. This table holds only what the platform sent.
/// </summary>
public class PlatformAnnouncement : BaseEntity
{
    /// <summary>Grows with every edit on the platform; a body with a lower or equal version is ignored.</summary>
    public long Version { get; set; }
    public string Title { get; set; } = string.Empty;
    /// <summary>Plain text; line breaks are kept and nothing in it is markup.</summary>
    public string Message { get; set; } = string.Empty;
    public AnnouncementSeverity Severity { get; set; }
    public DateTime StartsAt { get; set; }
    /// <summary>Exclusive. Null: until the platform withdraws it.</summary>
    public DateTime? EndsAt { get; set; }
    /// <summary>JSON array of plan codes. Both lists empty: every tenant.</summary>
    public string PlanCodes { get; set; } = "[]";
    /// <summary>JSON array of tenant ids. Both lists empty: every tenant.</summary>
    public string TenantIds { get; set; } = "[]";
    /// <summary>When this API stored the version it holds.</summary>
    public DateTime ReceivedAt { get; set; }
}
