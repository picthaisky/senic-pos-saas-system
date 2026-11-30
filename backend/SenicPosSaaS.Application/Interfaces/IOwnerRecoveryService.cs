using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;

namespace SenicPosSaaS.Application.Interfaces;

/// <summary>How recovery links are made (the "OwnerRecovery" configuration section).</summary>
public interface IOwnerRecoverySettings
{
    /// <summary>The public address of the page that takes the token, or null when none can be built.</summary>
    string? PageUrl { get; }

    TimeSpan LinkLifetime { get; }
}

/// <summary>
/// Lets an owner who forgot the password back in: the tenants platform asks for a link for one
/// owner it has identified, and whoever holds the link sets a new password, once. It changes
/// nothing but the password: what the shop's plan allows stays as it is.
/// </summary>
public interface IOwnerRecoveryService
{
    /// <summary>
    /// The active owners of a tenant. Throws <see cref="Common.NotFoundException"/> when the
    /// tenant is not known. For the integration API only, like <see cref="CreateLinkAsync"/>.
    /// </summary>
    Task<List<RecoverableOwnerDto>> ListOwnersAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Makes a link for one active owner and cancels their earlier unused ones. Throws
    /// <see cref="Common.UnavailableException"/> when no public address is configured,
    /// <see cref="Common.NotFoundException"/> when the tenant or the owner is not known, and
    /// <see cref="Common.ConflictException"/> when the request id was used before.
    /// </summary>
    /// <param name="actor">Who caused the call at the platform; recorded in the audit log.</param>
    Task<OwnerRecoveryLinkDto> CreateLinkAsync(Guid tenantId, OwnerRecoveryRequestDto request, string actor, CancellationToken cancellationToken = default);

    /// <summary>Whose password the token would set. Null when it cannot be used, whatever the reason.</summary>
    Task<RecoveryAccountDto?> FindAccountAsync(string token, CancellationToken cancellationToken = default);

    /// <summary>
    /// Sets the password, spends the token and ends all the owner's sessions, all or nothing.
    /// Null when the token cannot be used, whatever the reason.
    /// </summary>
    Task<RecoveredAccount?> CompleteAsync(string token, string newPassword, CancellationToken cancellationToken = default);
}

/// <param name="TenantId">With the email, the account whose sign-in lock is to be lifted.</param>
public record RecoveredAccount(Guid TenantId, RecoveryCompletedDto Response);
