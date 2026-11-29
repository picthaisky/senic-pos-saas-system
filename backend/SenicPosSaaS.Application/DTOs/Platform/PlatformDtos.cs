using System.ComponentModel.DataAnnotations;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Platform;

// The bodies of the integration API, as the tenants platform's contract defines them
// (senic-tenants-platform/contracts/product-integration.v1.yaml).

public record KeyLabelDto(string Key, string Label);

public class CapabilitiesDto
{
    public string Product { get; set; } = string.Empty;
    public string ContractVersion { get; set; } = string.Empty;
    public string OwnerLoginField { get; set; } = string.Empty;
    public List<KeyLabelDto> LimitKeys { get; set; } = [];
    public List<KeyLabelDto> FeatureKeys { get; set; } = [];
    public bool SupportsImpersonation { get; set; }
    /// <summary>"global" or "tenant": whether signing in also needs the tenant id.</summary>
    public string OwnerLoginScope { get; set; } = string.Empty;
}

public class TenantOwnerDto
{
    [StringLength(200)]
    public string? Email { get; set; }

    /// <summary>Not used by this product: users sign in with their email.</summary>
    [StringLength(100)]
    public string? Username { get; set; }

    [Required, StringLength(200)]
    public string DisplayName { get; set; } = string.Empty;

    [Required, StringLength(200, MinimumLength = 8)]
    public string Password { get; set; } = string.Empty;
}

public class TenantUpsertDto
{
    [Required, StringLength(200)]
    public string Name { get; set; } = string.Empty;

    [StringLength(20)]
    public string? TaxId { get; set; }

    [StringLength(200)]
    public string? Email { get; set; }

    [StringLength(50)]
    public string? Phone { get; set; }

    [StringLength(500)]
    public string? Address { get; set; }

    /// <summary>Needed when the tenant is created; ignored when it exists.</summary>
    public TenantOwnerDto? Owner { get; set; }
}

/// <summary>Both the body of PUT …/entitlement and how a stored entitlement is reported.</summary>
public class EntitlementDto
{
    [Range(1, long.MaxValue)]
    public long Version { get; set; }

    [Required]
    public EntitlementStatus? Status { get; set; }

    [Required, StringLength(50)]
    public string PlanCode { get; set; } = string.Empty;

    [Required, StringLength(200)]
    public string PlanName { get; set; } = string.Empty;

    public DateTime? ValidUntil { get; set; }
    public DateTime? BlockAfter { get; set; }

    [Required]
    public Dictionary<string, int>? Limits { get; set; }

    [Required]
    public List<string>? Features { get; set; }

    [Required]
    public DateTime? IssuedAt { get; set; }
}

public class TenantStateDto
{
    public Guid TenantId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? TaxId { get; set; }
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Address { get; set; }
    public DateTime CreatedAt { get; set; }
    public EntitlementDto? Entitlement { get; set; }
}

public class UsageDto
{
    public DateTime AsOf { get; set; }
    public Dictionary<string, int> Metrics { get; set; } = [];
}

public class ImpersonationRequestDto
{
    [Required, StringLength(200)]
    public string Actor { get; set; } = string.Empty;

    [Required, StringLength(500)]
    public string Reason { get; set; } = string.Empty;
}
