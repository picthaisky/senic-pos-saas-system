using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Announcement;

/// <summary>
/// An announcement of the tenants platform as a shop's user sees it. Who else it is for (the
/// audience) is never part of it: that names other tenants.
/// </summary>
public class ActiveAnnouncementDto
{
    public Guid Id { get; set; }
    /// <summary>With <see cref="Id"/>, what the app remembers a dismissal by: an edit shows it again.</summary>
    public long Version { get; set; }
    public string Title { get; set; } = string.Empty;
    /// <summary>Plain text, line breaks kept. Never markup.</summary>
    public string Message { get; set; } = string.Empty;
    public AnnouncementSeverity Severity { get; set; }
    public DateTime StartsAt { get; set; }
    public DateTime? EndsAt { get; set; }
}
