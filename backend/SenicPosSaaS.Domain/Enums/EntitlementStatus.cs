namespace SenicPosSaaS.Domain.Enums;

/// <summary>
/// The states of the tenants platform's contract (product-integration.v1). Trial, Active and
/// PastDue let the tenant work; Suspended, Cancelled and Expired do not.
/// </summary>
public enum EntitlementStatus
{
    Trial,
    Active,
    PastDue,
    Suspended,
    Cancelled,
    Expired
}
