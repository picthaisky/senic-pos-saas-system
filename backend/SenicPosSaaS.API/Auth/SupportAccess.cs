using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.API.Auth;

/// <summary>
/// Bound from the "SupportAccess" configuration section. Off unless <see cref="Enabled"/> is set:
/// the integration API then answers that this product has no impersonation, as before.
/// </summary>
public class SupportAccessOptions
{
    public const string SectionName = "SupportAccess";

    public const int MinimumLinkMinutes = 1;
    public const int MaximumLinkMinutes = 30;
    public const int MinimumSessionMinutes = 5;
    public const int MaximumSessionMinutes = 120;

    /// <summary>
    /// True lets the tenants platform ask for links with which its staff look at a shop,
    /// read-only. It also needs the app's public address (OwnerRecovery:PublicUrl).
    /// </summary>
    public bool Enabled { get; set; }

    /// <summary>How long a link can start its session. Kept between 1 and 30 minutes.</summary>
    public int LinkMinutes { get; set; } = 5;

    /// <summary>How long a session lasts. Kept between 5 minutes and 2 hours.</summary>
    public int SessionMinutes { get; set; } = 30;
}

/// <summary>Gives the application layer the settings, checked.</summary>
public class SupportAccessSettings : ISupportAccessSettings
{
    /// <summary>The page of the web app (frontend/src/app/router.tsx).</summary>
    public const string PagePath = "/auth/support";

    private readonly IOptionsMonitor<SupportAccessOptions> _options;
    private readonly IOptionsMonitor<OwnerRecoveryOptions> _publicAddress;

    public SupportAccessSettings(IOptionsMonitor<SupportAccessOptions> options, IOptionsMonitor<OwnerRecoveryOptions> publicAddress)
    {
        _options = options;
        _publicAddress = publicAddress;
    }

    public string? PageUrl => _options.CurrentValue.Enabled
        ? OwnerRecoverySettings.BuildPageUrl(_publicAddress.CurrentValue.PublicUrl, PagePath)
        : null;

    public TimeSpan LinkLifetime => TimeSpan.FromMinutes(
        Math.Clamp(_options.CurrentValue.LinkMinutes, SupportAccessOptions.MinimumLinkMinutes, SupportAccessOptions.MaximumLinkMinutes));

    public TimeSpan SessionLifetime => TimeSpan.FromMinutes(
        Math.Clamp(_options.CurrentValue.SessionMinutes, SupportAccessOptions.MinimumSessionMinutes, SupportAccessOptions.MaximumSessionMinutes));
}

/// <summary>What a support session's access token says about itself.</summary>
public static class SupportIdentity
{
    /// <summary>Shown where a user's name would be.</summary>
    public const string DisplayName = SenicPosSaaS.Domain.Entities.SupportSession.DisplayName;

    /// <summary>The id of the session, when the caller is the service provider's staff and not a user of the shop.</summary>
    public static string? SessionOf(ClaimsPrincipal user) => user.FindFirstValue(AppClaims.SupportSession);

    /// <summary>
    /// Who a support session is, in the shape of a user: no user id, the email of the person at
    /// the platform, and an owner's view of the shop.
    /// </summary>
    public static UserDto Describe(Guid tenantId, string actor) => new()
    {
        Id = Guid.Empty,
        Email = actor,
        Name = DisplayName,
        TenantId = tenantId,
        Role = UserRole.Owner,
        IsSupport = true
    };
}

/// <summary>
/// A support session reads and never writes. Whatever the endpoint and whatever its role checks
/// say, a request with a support token that is not a read is refused here, before any controller
/// runs. So are the live notifications. The only exceptions are the endpoints that act for
/// nobody (<see cref="IgnoreSignedInUserAttribute"/>: sign-in, starting another support session),
/// which drop the token before they do anything.
/// </summary>
public class SupportReadOnlyMiddleware
{
    private readonly RequestDelegate _next;

    public SupportReadOnlyMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        if (SupportIdentity.SessionOf(context.User) == null || IsAllowed(context))
        {
            await _next(context);
            return;
        }

        var problem = new ProblemDetails
        {
            Status = StatusCodes.Status403Forbidden,
            Title = "Forbidden",
            Detail = "A support session can look at the shop and cannot change anything."
        };
        problem.Extensions["code"] = ErrorCodes.SupportReadOnly;
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        await context.RequestServices.GetRequiredService<IProblemDetailsService>()
            .WriteAsync(new ProblemDetailsContext { HttpContext = context, ProblemDetails = problem });
    }

    private static bool IsAllowed(HttpContext context)
    {
        if (context.GetEndpoint()?.Metadata.GetMetadata<IgnoreSignedInUserAttribute>() != null)
            return true;
        if (context.Request.Path.StartsWithSegments("/hubs"))
            return false;
        var method = context.Request.Method;
        return HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method);
    }
}
