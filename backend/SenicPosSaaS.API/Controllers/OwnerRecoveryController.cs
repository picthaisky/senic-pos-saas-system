using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// The public half of owner recovery: what the page behind a recovery link calls. The links are
/// made through the integration API. The token travels in the body, never in an address, because
/// addresses are logged. Every token that cannot be used gets the same answer. Nobody is signed
/// in: the owner signs in afterwards as usual, and is refused as usual if the shop is blocked.
/// </summary>
[ApiController]
[AllowAnonymous]
[IgnoreSignedInUser]
[EnableRateLimiting(OwnerRecoveryOptions.RateLimitPolicy)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/auth/owner-recovery")]
public class OwnerRecoveryController : ControllerBase
{
    private readonly IOwnerRecoveryService _recovery;
    private readonly LoginAttemptLimiter _loginAttempts;
    private readonly ILogger<OwnerRecoveryController> _logger;

    public OwnerRecoveryController(IOwnerRecoveryService recovery, LoginAttemptLimiter loginAttempts, ILogger<OwnerRecoveryController> logger)
    {
        _recovery = recovery;
        _loginAttempts = loginAttempts;
        _logger = logger;
    }

    /// <summary>Whose password the link sets. Changes nothing.</summary>
    [HttpPost("check")]
    [ProducesResponseType(typeof(RecoveryAccountDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<RecoveryAccountDto>> Check([FromBody] RecoveryTokenDto request, CancellationToken cancellationToken)
    {
        var account = await _recovery.FindAccountAsync(request.Token, cancellationToken);
        return account == null ? LinkInvalid() : Ok(account);
    }

    /// <summary>Sets the new password, once, and signs the owner out everywhere.</summary>
    [HttpPost("complete")]
    [ProducesResponseType(typeof(RecoveryCompletedDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<ActionResult<RecoveryCompletedDto>> Complete([FromBody] CompleteRecoveryDto request, CancellationToken cancellationToken)
    {
        var recovered = await _recovery.CompleteAsync(request.Token, request.NewPassword, cancellationToken);
        if (recovered == null)
            return LinkInvalid();

        // Someone who has just forgotten a password has often also locked the account.
        _loginAttempts.RecordSuccess(SignInShop.KeyOf(recovered.TenantId), recovered.Response.Email);
        _logger.LogWarning("An owner of tenant {TenantId} set a new password with a recovery link", recovered.TenantId);
        return Ok(recovered.Response);
    }

    private ObjectResult LinkInvalid() =>
        this.CodedProblem(StatusCodes.Status400BadRequest, ErrorCodes.RecoveryLinkInvalid, "This link cannot be used. It may have expired, been used already or been replaced by a newer one.");
}
