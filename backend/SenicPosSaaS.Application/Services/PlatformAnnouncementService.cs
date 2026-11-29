using System.Text.Json;
using System.Text.Json.Serialization;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

/// <summary>
/// What the tenants platform does to its announcements here through the integration API. Like
/// <see cref="IPlatformTenantService"/> it works across tenants, so it must only ever be reached
/// through the integration API's access checks. It reads and writes only
/// <see cref="PlatformAnnouncement"/>: whatever a product's own operators may announce one day
/// lives elsewhere and is out of the platform's reach.
/// </summary>
public interface IPlatformAnnouncementService
{
    /// <summary>Every announcement the platform has put here and not withdrawn, oldest first.</summary>
    Task<List<AnnouncementDto>> ListAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Stores the announcement if its version is higher than the one held (or none is), and
    /// returns the one now held.
    /// </summary>
    /// <param name="actor">Who caused the call at the platform; recorded in the audit log.</param>
    Task<AnnouncementDto> PutAsync(Guid id, AnnouncementDto dto, string actor, CancellationToken cancellationToken = default);

    /// <summary>Removes it. An id that is not held changes nothing.</summary>
    Task DeleteAsync(Guid id, string actor, CancellationToken cancellationToken = default);
}

public class PlatformAnnouncementService : IPlatformAnnouncementService
{
    /// <summary>
    /// The audit log's tenant for a change that is no single shop's: no tenant has this id (the
    /// integration API refuses it), so no shop's history shows it.
    /// </summary>
    public static readonly Guid InstallationTenantId = Guid.Empty;

    private static readonly JsonSerializerOptions AuditJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private sealed record Change(object? Old, object? New);

    private readonly IRepository<PlatformAnnouncement> _announcements;
    private readonly IRepository<AuditLog> _auditLogs;

    public PlatformAnnouncementService(IRepository<PlatformAnnouncement> announcements, IRepository<AuditLog> auditLogs)
    {
        _announcements = announcements;
        _auditLogs = auditLogs;
    }

    public async Task<List<AnnouncementDto>> ListAsync(CancellationToken cancellationToken = default) =>
        (await _announcements.GetAllAsync(cancellationToken))
            .OrderBy(a => a.CreatedAt)
            .ThenBy(a => a.Id)
            .Select(MapToDto)
            .ToList();

    public Task<AnnouncementDto> PutAsync(Guid id, AnnouncementDto dto, string actor, CancellationToken cancellationToken = default) =>
        // Two bodies at once: the loser re-reads and compares versions again, so the higher
        // version is the one that stays whatever the order of arrival.
        ConcurrencyRetry.RunAsync(() => PutOnceAsync(id, dto, actor, cancellationToken), _announcements.DiscardChanges,
            PlatformErrorCodes.Busy, "The same announcement is being written by another request. Send the request again.");

    public Task DeleteAsync(Guid id, string actor, CancellationToken cancellationToken = default) =>
        ConcurrencyRetry.RunAsync(() => DeleteOnceAsync(id, actor, cancellationToken), _announcements.DiscardChanges,
            PlatformErrorCodes.Busy, "The same announcement is being written by another request. Send the request again.");

    private async Task<AnnouncementDto> PutOnceAsync(Guid id, AnnouncementDto dto, string actor, CancellationToken cancellationToken)
    {
        var stored = await _announcements.GetByIdAsync(id, cancellationToken);
        if (stored != null && stored.Version >= dto.Version)
            return MapToDto(stored);

        var now = DateTime.UtcNow;
        var isNew = stored == null;
        var before = stored == null ? null : Describe(stored);
        stored ??= new PlatformAnnouncement { Id = id, CreatedAt = now, CreatedBy = actor };

        // Kept exactly as sent: it is plain text, and its spaces and line breaks are the platform's.
        stored.Version = dto.Version;
        stored.Title = dto.Title;
        stored.Message = dto.Message;
        stored.Severity = dto.Severity!.Value;
        stored.StartsAt = Stored(dto.StartsAt)!.Value;
        stored.EndsAt = Stored(dto.EndsAt);
        stored.PlanCodes = JsonSerializer.Serialize(dto.Audience!.PlanCodes ?? []);
        stored.TenantIds = JsonSerializer.Serialize(dto.Audience.TenantIds ?? []);
        stored.ReceivedAt = now;

        if (isNew)
        {
            await _announcements.AddAsync(stored, cancellationToken);
        }
        else
        {
            stored.UpdatedAt = now;
            stored.UpdatedBy = actor;
            await _announcements.UpdateAsync(stored, cancellationToken);
        }

        var after = Describe(stored);
        var changes = after
            .Where(field => before == null || !Equals(before[field.Key], field.Value))
            .ToDictionary(field => field.Key, field => new Change(before?[field.Key], field.Value));
        await AuditAsync(actor, isNew ? AuditAction.Created : AuditAction.Updated, stored, changes, now, cancellationToken);
        await _announcements.SaveChangesAsync(cancellationToken);

        return MapToDto(stored);
    }

    private async Task<bool> DeleteOnceAsync(Guid id, string actor, CancellationToken cancellationToken)
    {
        var stored = await _announcements.GetByIdAsync(id, cancellationToken);
        // Already gone, or never here: nothing changes and nothing is recorded.
        if (stored == null) return false;

        var changes = Describe(stored).ToDictionary(field => field.Key, field => new Change(field.Value, null));
        await _announcements.DeleteAsync(stored, cancellationToken);
        await AuditAsync(actor, AuditAction.Deleted, stored, changes, DateTime.UtcNow, cancellationToken);
        await _announcements.SaveChangesAsync(cancellationToken);
        return true;
    }

    /// <summary>The fields of an announcement as the audit log shows them.</summary>
    private static Dictionary<string, object?> Describe(PlatformAnnouncement announcement) => new()
    {
        ["version"] = announcement.Version,
        ["title"] = announcement.Title,
        ["message"] = announcement.Message,
        ["severity"] = announcement.Severity.ToString(),
        ["startsAt"] = announcement.StartsAt,
        ["endsAt"] = announcement.EndsAt,
        ["planCodes"] = announcement.PlanCodes,
        ["tenantIds"] = announcement.TenantIds
    };

    private async Task AuditAsync(string actor, AuditAction action, PlatformAnnouncement announcement, Dictionary<string, Change> changes, DateTime now, CancellationToken cancellationToken)
    {
        await _auditLogs.AddAsync(new AuditLog
        {
            Id = Guid.NewGuid(),
            TenantId = InstallationTenantId,
            // Not a user of a shop: the platform, on behalf of the actor.
            UserId = Guid.Empty,
            Actor = actor,
            Action = action,
            EntityType = nameof(PlatformAnnouncement),
            EntityId = announcement.Id,
            EntityLabel = announcement.Title.Length > 200 ? announcement.Title[..200] : announcement.Title,
            Changes = JsonSerializer.Serialize(changes, AuditJson),
            CreatedAt = now
        }, cancellationToken);
    }

    private static AnnouncementDto MapToDto(PlatformAnnouncement announcement) => new()
    {
        Id = announcement.Id,
        Version = announcement.Version,
        Title = announcement.Title,
        Message = announcement.Message,
        Severity = announcement.Severity,
        StartsAt = PlatformTenantService.AsUtc(announcement.StartsAt),
        EndsAt = PlatformTenantService.AsUtc(announcement.EndsAt),
        Audience = new AnnouncementAudienceDto
        {
            PlanCodes = AnnouncementService.ReadPlanCodes(announcement.PlanCodes),
            TenantIds = AnnouncementService.ReadTenantIds(announcement.TenantIds)
        }
    };

    /// <summary>
    /// In UTC and cut to the microsecond PostgreSQL keeps, so the answer to the PUT carries
    /// exactly what every later answer reads back (the contract says repeats answer the same).
    /// </summary>
    private static DateTime? Stored(DateTime? value) =>
        PlatformTenantService.AsUtc(value) is { } utc ? new DateTime(utc.Ticks - utc.Ticks % 10, DateTimeKind.Utc) : null;
}
