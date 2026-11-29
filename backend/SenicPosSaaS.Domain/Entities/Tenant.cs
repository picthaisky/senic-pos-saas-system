using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// The registry of shops this installation serves. <see cref="BaseEntity.Id"/> is the tenant id
/// that every <see cref="TenantEntity"/> row carries and that users type when signing in.
/// Rows are written by the tenants platform through the integration API (and by the first-user
/// bootstrap); the shop itself never edits this profile. What it prints on receipts lives in
/// <see cref="ShopSettings"/>.
/// </summary>
public class Tenant : BaseEntity
{
    public string Name { get; set; } = string.Empty;
    public string? TaxId { get; set; }
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Address { get; set; }
}
