using System.Text.Json;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class SupportAccessService : ISupportAccessService
{
    /// <summary>The lock (<see cref="ITenantLock"/>, on the link's id) held while a link is spent, so it starts one session only.</summary>
    private const string Lock = "support-session";

    private static readonly JsonSerializerOptions AuditJson = new(JsonSerializerDefaults.Web);

    private sealed record Change(object? Old, object? New);

    private readonly IRepository<SupportSession> _sessions;
    private readonly IRepository<User> _users;
    private readonly IRepository<AuditLog> _auditLogs;
    private readonly ITenantRepository _tenants;
    private readonly IEntitlementService _entitlements;
    private readonly ITenantLock _lock;
    private readonly ISupportAccessSettings _settings;

    public SupportAccessService(
        IRepository<SupportSession> sessions,
        IRepository<User> users,
        IRepository<AuditLog> auditLogs,
        ITenantRepository tenants,
        IEntitlementService entitlements,
        ITenantLock tenantLock,
        ISupportAccessSettings settings)
    {
        _sessions = sessions;
        _users = users;
        _auditLogs = auditLogs;
        _tenants = tenants;
        _entitlements = entitlements;
        _lock = tenantLock;
        _settings = settings;
    }

    public async Task<ImpersonationLinkDto?> CreateLinkAsync(Guid tenantId, string actor, string reason, CancellationToken cancellationToken = default)
    {
        if (_settings.PageUrl is not { } page)
            return null;

        if (await _tenants.GetByIdAsync(tenantId, cancellationToken) == null)
            throw new NotFoundException(PlatformErrorCodes.TenantNotFound, $"Tenant {tenantId} is not known to this product.");
        if (await _users.CountAsync(u => u.TenantId == tenantId && u.Role == UserRole.Owner && u.IsActive, cancellationToken) == 0)
            throw new NotFoundException(PlatformErrorCodes.NoActiveUser, "The tenant has no active owner.");

        var now = Now();
        var token = SecretToken.NewForUrl();
        var session = new SupportSession
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            Actor = actor,
            TokenHash = SecretToken.Hash(token),
            Reason = reason,
            ExpiresAt = now + _settings.LinkLifetime,
            CreatedAt = now,
            CreatedBy = actor
        };
        await _sessions.AddAsync(session, cancellationToken);
        await AuditAsync(session, AuditAction.Created, now, new()
        {
            ["reason"] = new(null, session.Reason),
            ["expiresAt"] = new(null, session.ExpiresAt)
        }, cancellationToken);
        await _sessions.SaveChangesAsync(cancellationToken);

        // In the fragment: a browser never sends it, so it is in no server's or proxy's log.
        return new ImpersonationLinkDto { LoginUrl = $"{page}#token={token}", ExpiresAt = session.ExpiresAt };
    }

    public async Task<StartedSupportSession?> StartAsync(string token, CancellationToken cancellationToken = default)
    {
        // Switched off after the link was made: it no longer works.
        if (_settings.PageUrl == null)
            return null;

        var tokenHash = SecretToken.Hash(token);
        if (await FindUsableAsync(tokenHash, cancellationToken) is not { } seen)
            return null;

        // Only someone who holds a link learns that the shop is blocked.
        await _entitlements.EnsureCanSignInAsync(seen.TenantId, cancellationToken);

        await using var spending = await _lock.AcquireAsync(seen.Id, Lock, cancellationToken);
        // Read again now that nobody else can spend it: another request may have, while this one waited.
        _sessions.DiscardChanges();
        if (await FindUsableAsync(tokenHash, cancellationToken) is not { } session)
            return null;

        var now = Now();
        session.UsedAt = now;
        session.SessionExpiresAt = now + _settings.SessionLifetime;
        session.UpdatedAt = now;
        await AuditAsync(session, AuditAction.Updated, now, new()
        {
            ["usedAt"] = new(null, now),
            ["sessionExpiresAt"] = new(null, session.SessionExpiresAt)
        }, cancellationToken);
        await _sessions.SaveChangesAsync(cancellationToken);
        await spending.CommitAsync(cancellationToken);

        return new StartedSupportSession(session.Id, session.TenantId, session.Actor, session.SessionExpiresAt.Value);
    }

    private async Task<SupportSession?> FindUsableAsync(string tokenHash, CancellationToken cancellationToken)
    {
        var session = (await _sessions.FindAsync(s => s.TokenHash == tokenHash, cancellationToken)).FirstOrDefault();
        return session != null && session.IsUsable(DateTime.UtcNow) ? session : null;
    }

    /// <summary>Under the name of whoever asked for the link: nobody of the shop did this.</summary>
    private Task AuditAsync(SupportSession session, AuditAction action, DateTime now, Dictionary<string, Change> changes, CancellationToken cancellationToken) =>
        _auditLogs.AddAsync(new AuditLog
        {
            Id = Guid.NewGuid(),
            TenantId = session.TenantId,
            UserId = Guid.Empty,
            Actor = session.Actor,
            Action = action,
            EntityType = nameof(SupportSession),
            EntityId = session.Id,
            // Not the person's email: the shop is told that the provider looked, and why.
            EntityLabel = SupportSession.DisplayName,
            Changes = JsonSerializer.Serialize(changes, AuditJson),
            CreatedAt = now
        }, cancellationToken);

    /// <summary>To the microsecond, which is what PostgreSQL keeps: the answer is what is stored.</summary>
    private static DateTime Now()
    {
        var utcNow = DateTime.UtcNow;
        return new DateTime(utcNow.Ticks - utcNow.Ticks % TimeSpan.TicksPerMicrosecond, DateTimeKind.Utc);
    }
}
