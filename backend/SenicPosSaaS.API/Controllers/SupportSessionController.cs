using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// The public half of support access: what the page behind a support link calls. The links are
/// made through the integration API. The token travels in the body, never in an address, because
/// addresses are logged. Every token that cannot be used gets the same answer. The session it
/// starts has an access token only: no refresh token and no cookie, so it ends when that token
/// does and never touches the session of a user of the shop in the same browser.
/// </summary>
[ApiController]
[AllowAnonymous]
[IgnoreSignedInUser]
[EnableRateLimiting(OwnerRecoveryOptions.RateLimitPolicy)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/auth/support-session")]
public class SupportSessionController : ControllerBase
{
    private readonly ISupportAccessService _support;
    private readonly IAccessTokenFactory _accessTokens;
    private readonly ILogger<SupportSessionController> _logger;

    public SupportSessionController(ISupportAccessService support, IAccessTokenFactory accessTokens, ILogger<SupportSessionController> logger)
    {
        _support = support;
        _accessTokens = accessTokens;
        _logger = logger;
    }

    [HttpPost]
    [ProducesResponseType(typeof(AuthResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<AuthResponseDto>> Start([FromBody] SupportTokenDto request, CancellationToken cancellationToken)
    {
        var session = await _support.StartAsync(request.Token, cancellationToken);
        if (session == null)
            return this.CodedProblem(StatusCodes.Status400BadRequest, ErrorCodes.SupportLinkInvalid, "This link cannot be used. It may have expired or been used already.");

        _logger.LogWarning("Support session {SessionId} started in tenant {TenantId} for {Actor}, until {ExpiresAt:o}", session.Id, session.TenantId, session.Actor, session.ExpiresAt);
        return Ok(new AuthResponseDto
        {
            AccessToken = _accessTokens.CreateForSupport(session.TenantId, session.Actor, session.Id, session.ExpiresAt),
            ExpiresAt = session.ExpiresAt,
            User = SupportIdentity.Describe(session.TenantId, session.Actor)
        });
    }
}
