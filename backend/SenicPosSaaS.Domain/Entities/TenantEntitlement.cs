using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// What a tenant has paid for, as last told by the tenants platform: one row per tenant. The API
/// enforces from this copy and never asks the platform while serving a request.
/// </summary>
public class TenantEntitlement : TenantEntity
{
    /// <summary>
    /// Grows with every change the platform makes; a push with a lower or equal version is
    /// ignored. 0 marks a row made from the old Subscriptions table, so the platform's first
    /// push (version 1) always replaces it.
    /// </summary>
    public long Version { get; set; }
    public EntitlementStatus Status { get; set; }
    public string PlanCode { get; set; } = string.Empty;
    public string PlanName { get; set; } = string.Empty;
    /// <summary>End of the paid or trial period. Shown to the shop; it blocks nothing by itself.</summary>
    public DateTime? ValidUntil { get; set; }
    /// <summary>After this moment the tenant is stopped even if the status still allows work. Null: never.</summary>
    public DateTime? BlockAfter { get; set; }
    /// <summary>JSON object: limit key → maximum. -1 or a missing key means unlimited.</summary>
    public string Limits { get; set; } = "{}";
    /// <summary>JSON array of the feature keys that are switched on.</summary>
    public string Features { get; set; } = "[]";
    /// <summary>When the platform issued this entitlement.</summary>
    public DateTime IssuedAt { get; set; }
    /// <summary>When this API stored it.</summary>
    public DateTime ReceivedAt { get; set; }
}
