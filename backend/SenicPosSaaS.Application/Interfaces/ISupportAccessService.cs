using SenicPosSaaS.Application.DTOs.Platform;

namespace SenicPosSaaS.Application.Interfaces;

/// <summary>Whether and how support links are made (the "SupportAccess" configuration section).</summary>
public interface ISupportAccessSettings
{
    /// <summary>
    /// The public address of the page that takes the token. Null when support access is switched
    /// off or there is no valid public address: no link is made then, and none can be used.
    /// </summary>
    string? PageUrl { get; }

    /// <summary>How long a link can start its session.</summary>
    TimeSpan LinkLifetime { get; }

    /// <summary>How long the session lasts. It cannot be extended.</summary>
    TimeSpan SessionLifetime { get; }
}

/// <summary>
/// Lets the service provider's staff look at a shop to help its owner: the tenants platform asks
/// for a link, and whoever opens it gets one short session that can read what an owner can read
/// and can change nothing. Both steps are written to the shop's audit log under the name of the
/// person who asked.
/// </summary>
public interface ISupportAccessService
{
    /// <summary>
    /// Makes a link. Null when support access is off. Throws
    /// <see cref="Common.NotFoundException"/> when the tenant is not known, or has no active
    /// owner (nobody who could see that someone looked).
    /// </summary>
    Task<ImpersonationLinkDto?> CreateLinkAsync(Guid tenantId, string actor, string reason, CancellationToken cancellationToken = default);

    /// <summary>
    /// Spends the token and starts its session. Null when the token cannot be used, whatever the
    /// reason. A shop that may not be signed in to is refused as it is for its own users.
    /// </summary>
    Task<StartedSupportSession?> StartAsync(string token, CancellationToken cancellationToken = default);
}

public record StartedSupportSession(Guid Id, Guid TenantId, string Actor, DateTime ExpiresAt);
