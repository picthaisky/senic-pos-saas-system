using System.ComponentModel.DataAnnotations;

namespace SenicPosSaaS.Application.DTOs.Platform;

/// <summary>An owner whose account can be recovered (GET /tenants/{id}/owners).</summary>
public class RecoverableOwnerDto
{
    public Guid Id { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
}

public class RecoverableOwnerListDto
{
    public List<RecoverableOwnerDto> Items { get; set; } = [];
}

/// <summary>The body of POST /tenants/{id}/owner-recovery.</summary>
public class OwnerRecoveryRequestDto : IValidatableObject
{
    /// <summary>Chosen by the platform, new for every request, so that a repeat makes no second link.</summary>
    [Required]
    public Guid? RequestId { get; set; }

    [Required]
    public Guid? OwnerId { get; set; }

    // The contract asks only for 1 to 500 characters, so text of only spaces is valid.
    [Required(AllowEmptyStrings = true), StringLength(500, MinimumLength = 1)]
    public string Reason { get; set; } = string.Empty;

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        if (RequestId == Guid.Empty)
            yield return new ValidationResult("The request id must not be the empty GUID.", [nameof(RequestId)]);
        // PostgreSQL cannot store it.
        if (Reason?.Contains('\0') == true)
            yield return new ValidationResult("The reason must not contain a null character.", [nameof(Reason)]);
    }
}

public class OwnerRecoveryLinkDto
{
    /// <summary>Holds the token, in its fragment. Given once: it is not stored and cannot be asked for again.</summary>
    public string RecoveryUrl { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }
}
