using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// The shop's own plan, read-only. Plans are created, renewed and changed on the tenants
/// platform, which pushes the result here through the integration API; nothing a shop's user
/// can call changes a plan, and nothing here reaches another tenant.
/// </summary>
[Route("api/[controller]")]
public class SubscriptionsController : TenantControllerBase
{
    private readonly IEntitlementService _entitlements;

    public SubscriptionsController(IEntitlementService entitlements)
    {
        _entitlements = entitlements;
    }

    /// <summary>
    /// The plan of the signed-in user's shop with its limits, features and current usage. Open
    /// to every role: the app uses it to hide what the plan does not include. 404 when no plan
    /// is on record.
    /// </summary>
    [HttpGet("current")]
    [ProducesResponseType(typeof(CurrentSubscriptionDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<CurrentSubscriptionDto>> GetCurrentSubscription(CancellationToken cancellationToken)
    {
        var subscription = await _entitlements.GetCurrentAsync(TenantId, cancellationToken);
        if (subscription == null)
            return NotFound();

        return Ok(subscription);
    }
}
