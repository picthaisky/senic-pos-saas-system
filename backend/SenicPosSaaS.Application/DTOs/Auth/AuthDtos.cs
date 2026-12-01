using System.ComponentModel.DataAnnotations;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Auth;

public class LoginRequestDto
{
    /// <summary>The shop code or the tenant id. Capitals, spaces and dashes make no difference.</summary>
    [Required, StringLength(100)]
    public string TenantId { get; set; } = string.Empty;

    [Required, EmailAddress, StringLength(200)]
    public string Email { get; set; } = string.Empty;

    /// <summary>Only a maximum: a short wrong password is a failed sign-in like any other.</summary>
    [Required, StringLength(PasswordRules.MaximumLength)]
    public string Password { get; set; } = string.Empty;
}

/// <summary>
/// The shop named when signing in. <paramref name="TenantId"/> is null when the code belongs to
/// no shop (a tenant id is taken as it is). <paramref name="Key"/> is what failed attempts are
/// counted under: the tenant id whenever there is one, so that the code and the id of a shop
/// share one count, otherwise the code itself.
/// </summary>
public record SignInShop(Guid? TenantId, string Key)
{
    public static SignInShop Of(Guid tenantId) => new(tenantId, KeyOf(tenantId));

    public static string KeyOf(Guid tenantId) => tenantId.ToString();
}

public class UserDto
{
    public Guid Id { get; set; }
    public string Email { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public Guid TenantId { get; set; }
    public UserRole Role { get; set; }
    /// <summary>
    /// True for a support session: the service provider's staff looking at the shop, read-only.
    /// <see cref="Id"/> is then the empty GUID and <see cref="Email"/> is who they are at the platform.
    /// </summary>
    public bool IsSupport { get; set; }
}

/// <summary>The token of a support link, which starts its session.</summary>
public class SupportTokenDto
{
    [Required, StringLength(200)]
    public string Token { get; set; } = string.Empty;
}

/// <summary>Body of a successful login or refresh.</summary>
public class AuthResponseDto
{
    public string AccessToken { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }
    public UserDto User { get; set; } = new();
}

/// <summary>
/// What a successful login or refresh produces: the response body plus the new refresh token,
/// which the API layer sends as an HttpOnly cookie and never in the body.
/// </summary>
public record AuthResult(AuthResponseDto Response, string RefreshToken, DateTime RefreshTokenExpiresAt);
