using System.Text.Json;
using SenicPosSaaS.Application.DTOs.Announcement;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class AnnouncementService : IAnnouncementService
{
    private readonly IRepository<PlatformAnnouncement> _announcements;
    private readonly IRepository<TenantEntitlement> _entitlements;

    public AnnouncementService(IRepository<PlatformAnnouncement> announcements, IRepository<TenantEntitlement> entitlements)
    {
        _announcements = announcements;
        _entitlements = entitlements;
    }

    public async Task<List<ActiveAnnouncementDto>> GetActiveAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        // The window is narrowed in the database; the audience is checked here, as it is JSON
        // and the announcements running at any one time are few.
        var running = await _announcements.FindAsync(a => a.StartsAt <= now && (a.EndsAt == null || a.EndsAt > now), cancellationToken);
        var planCode = (await _entitlements.FindAsync(e => e.TenantId == tenantId, cancellationToken)).FirstOrDefault()?.PlanCode;

        return running
            .Where(a => IsShownTo(a, tenantId, planCode, now))
            .OrderByDescending(a => a.Severity)
            .ThenByDescending(a => a.StartsAt)
            .ThenBy(a => a.Id)
            .Select(a => new ActiveAnnouncementDto
            {
                Id = a.Id,
                Version = a.Version,
                Title = a.Title,
                Message = a.Message,
                Severity = a.Severity,
                StartsAt = DateTime.SpecifyKind(a.StartsAt, DateTimeKind.Utc),
                EndsAt = a.EndsAt is { } end ? DateTime.SpecifyKind(end, DateTimeKind.Utc) : null
            })
            .ToList();
    }

    /// <summary>
    /// The rule of the contract: shown while <c>startsAt &lt;= now &lt; endsAt</c> (no end: until
    /// withdrawn), to every tenant when both audience lists are empty, otherwise to a tenant
    /// whose id is listed or whose current plan is. <paramref name="planCode"/> is that of the
    /// tenant's entitlement, null when it has none: then only its id can match.
    /// </summary>
    public static bool IsShownTo(PlatformAnnouncement announcement, Guid tenantId, string? planCode, DateTime utcNow)
    {
        if (utcNow < announcement.StartsAt || (announcement.EndsAt is { } end && utcNow >= end))
            return false;

        var planCodes = ReadPlanCodes(announcement.PlanCodes);
        var tenantIds = ReadTenantIds(announcement.TenantIds);
        if (planCodes.Count == 0 && tenantIds.Count == 0)
            return true;

        return tenantIds.Contains(tenantId) || (planCode != null && planCodes.Contains(planCode));
    }

    public static List<string> ReadPlanCodes(string json) =>
        JsonSerializer.Deserialize<List<string>>(json) ?? [];

    public static List<Guid> ReadTenantIds(string json) =>
        JsonSerializer.Deserialize<List<Guid>>(json) ?? [];
}
