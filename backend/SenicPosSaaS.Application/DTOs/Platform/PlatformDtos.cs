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
    /// <summary>"global" or "tenant": whether signing in also needs the tenant (its loginCode or its id).</summary>
    public string OwnerLoginScope { get; set; } = string.Empty;
    /// <summary>True: /announcements is implemented.</summary>
    public bool SupportsAnnouncements { get; set; }
    /// <summary>True: /legacy/plans is implemented and tenants carry their <c>legacy</c> block.</summary>
    public bool SupportsLegacyImport { get; set; }
    /// <summary>True: /tenants/{id}/owners and /tenants/{id}/owner-recovery are implemented.</summary>
    public bool SupportsOwnerRecovery { get; set; }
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
    /// <summary>What users type to say which shop they are signing in to. The tenant id works too.</summary>
    public string? LoginCode { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? TaxId { get; set; }
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Address { get; set; }
    public DateTime CreatedAt { get; set; }
    /// <summary>The tenant's own subscription from before the platform; null when it had none.</summary>
    public LegacySubscriptionDto? Legacy { get; set; }
    public EntitlementDto? Entitlement { get; set; }
}

/// <summary>A plan this product sold on its own before the platform (GET /legacy/plans).</summary>
public class LegacyPlanDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public decimal MonthlyPrice { get; set; }
    /// <summary>Null: the plan was never sold by the year.</summary>
    public decimal? YearlyPrice { get; set; }
    /// <summary>Every limit key of this product; -1 is unlimited.</summary>
    public Dictionary<string, int> Limits { get; set; } = [];
    public List<string> Features { get; set; } = [];
    /// <summary>Still offered to new tenants.</summary>
    public bool IsActive { get; set; }
}

public class LegacyPlanListDto
{
    public List<LegacyPlanDto> Items { get; set; } = [];
}

public enum LegacyBillingCycle
{
    Monthly,
    Yearly
}

/// <summary>The <c>legacy</c> block of a tenant: its row of the old Subscriptions table, read-only.</summary>
public class LegacySubscriptionDto
{
    /// <summary>A code from GET /legacy/plans.</summary>
    public string PlanCode { get; set; } = string.Empty;
    public EntitlementStatus Status { get; set; }
    /// <summary>End of the paid period.</summary>
    public DateTime? ValidUntil { get; set; }
    public LegacyBillingCycle? BillingCycle { get; set; }
    /// <summary>What the tenant pays per cycle today.</summary>
    public decimal? Price { get; set; }
}

public class UsageDto
{
    public DateTime AsOf { get; set; }
    public Dictionary<string, int> Metrics { get; set; } = [];
}

/// <summary>Both the body of PUT /announcements/{id} and how a held announcement is reported.</summary>
public class AnnouncementDto
{
    /// <summary>Must be the id in the path.</summary>
    [Required]
    public Guid? Id { get; set; }

    [Range(1, long.MaxValue)]
    public long Version { get; set; }

    // The contract asks only for minLength 1: null and "" are refused (an omitted field stays ""),
    // text of only spaces or line breaks is valid. [Required] alone would refuse that too.
    [Required(AllowEmptyStrings = true), StringLength(200, MinimumLength = 1)]
    public string Title { get; set; } = string.Empty;

    /// <summary>Plain text, line breaks kept.</summary>
    [Required(AllowEmptyStrings = true), StringLength(2000, MinimumLength = 1)]
    public string Message { get; set; } = string.Empty;

    // EnumDataType: the JSON converter also accepts numbers, and any number at all.
    [Required, EnumDataType(typeof(AnnouncementSeverity))]
    public AnnouncementSeverity? Severity { get; set; }

    [Required]
    public DateTime? StartsAt { get; set; }

    /// <summary>Exclusive; null means until withdrawn.</summary>
    public DateTime? EndsAt { get; set; }

    [Required]
    public AnnouncementAudienceDto? Audience { get; set; }
}

/// <summary>Both lists empty: every tenant. Otherwise a tenant listed by id, or on a listed plan.</summary>
public class AnnouncementAudienceDto : IValidatableObject
{
    public const int MaxPlanCodeLength = 50;

    [Required, MaxLength(100)]
    public List<string>? PlanCodes { get; set; }

    [Required, MaxLength(1000)]
    public List<Guid>? TenantIds { get; set; }

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        if (PlanCodes != null && PlanCodes.Any(code => code is null || code.Length > MaxPlanCodeLength))
            yield return new ValidationResult($"Every plan code must be a string of at most {MaxPlanCodeLength} characters.", [nameof(PlanCodes)]);
    }
}

public class AnnouncementListDto
{
    public List<AnnouncementDto> Items { get; set; } = [];
}

public class ImpersonationRequestDto
{
    [Required, StringLength(200)]
    public string Actor { get; set; } = string.Empty;

    [Required, StringLength(500)]
    public string Reason { get; set; } = string.Empty;
}

public class ImpersonationLinkDto
{
    /// <summary>Opens the web app and starts the session. The token is in the fragment.</summary>
    public string LoginUrl { get; set; } = string.Empty;

    /// <summary>Until when the link can start its session.</summary>
    public DateTime ExpiresAt { get; set; }
}
