using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// The registry of shops this installation serves. <see cref="BaseEntity.Id"/> is the tenant id
/// that every <see cref="TenantEntity"/> row carries.
/// Rows are written by the tenants platform through the integration API (and by the first-user
/// bootstrap); the shop itself never edits this profile. What it prints on receipts lives in
/// <see cref="ShopSettings"/>.
/// </summary>
public class Tenant : BaseEntity
{
    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// What users type to say which shop they are signing in to (the tenant id works too), as
    /// <see cref="Common.LoginCode"/> stores it; unique. Null only on a row written by a version
    /// of this API from before codes, until this version next starts or the platform next
    /// sends the tenant.
    /// </summary>
    public string? LoginCode { get; set; }

    public string? TaxId { get; set; }
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Address { get; set; }
}
