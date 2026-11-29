using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.Application.DTOs.Announcement;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// What the tenants platform announces to the signed-in user's shop, read-only. Announcements
/// arrive through the integration API; nothing a shop's user can call writes one.
/// </summary>
[Route("api/[controller]")]
public class AnnouncementsController : TenantControllerBase
{
    private readonly IAnnouncementService _announcements;

    public AnnouncementsController(IAnnouncementService announcements)
    {
        _announcements = announcements;
    }

    /// <summary>
    /// The announcements running now for this shop (the tenant of the access token), for every
    /// role. Title and message are plain text.
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(List<ActiveAnnouncementDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult<List<ActiveAnnouncementDto>>> GetActive(CancellationToken cancellationToken) =>
        Ok(await _announcements.GetActiveAsync(TenantId, cancellationToken));
}
