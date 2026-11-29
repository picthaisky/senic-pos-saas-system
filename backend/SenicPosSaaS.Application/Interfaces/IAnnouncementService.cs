using SenicPosSaaS.Application.DTOs.Announcement;

namespace SenicPosSaaS.Application.Interfaces;

/// <summary>The announcements of the tenants platform, as one tenant's users see them.</summary>
public interface IAnnouncementService
{
    /// <summary>
    /// What the platform announces to this tenant right now: its time has come and not yet
    /// passed, and the tenant is in the audience. Most severe first, then newest first.
    /// </summary>
    Task<List<ActiveAnnouncementDto>> GetActiveAsync(Guid tenantId, CancellationToken cancellationToken = default);
}
