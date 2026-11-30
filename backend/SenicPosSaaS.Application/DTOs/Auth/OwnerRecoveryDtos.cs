using System.ComponentModel.DataAnnotations;

namespace SenicPosSaaS.Application.DTOs.Auth;

// The bodies of the public endpoints behind a recovery link (/api/auth/owner-recovery).

public class RecoveryTokenDto
{
    [Required, StringLength(200)]
    public string Token { get; set; } = string.Empty;
}

/// <summary>Whose password the link sets, for the person holding it to check.</summary>
public class RecoveryAccountDto
{
    public string ShopName { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }
}

public class CompleteRecoveryDto : RecoveryTokenDto
{
    [Required, StringLength(PasswordRules.MaximumLength, MinimumLength = PasswordRules.MinimumLength)]
    public string NewPassword { get; set; } = string.Empty;
}

/// <summary>What to sign in with, next to the new password. The recovery itself signs nobody in.</summary>
public class RecoveryCompletedDto
{
    /// <summary>The shop code, or the tenant id of a shop that has no code yet.</summary>
    public string ShopCode { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
}
