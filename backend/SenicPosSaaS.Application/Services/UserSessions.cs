using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

/// <summary>What the services that start and end a user's sessions share.</summary>
internal static class UserSessions
{
    /// <summary>
    /// The lock (<see cref="ITenantLock"/>, on the user's id) held while a session is started and
    /// while an owner's account is recovered. Without it, a sign-in or a refresh that was already
    /// under way could save a new session just after the recovery ended all of them.
    /// </summary>
    public const string Lock = "sessions";

    /// <summary>Marks the user's refresh tokens as revoked. Saved by the caller, together with its own change.</summary>
    public static async Task RevokeAsync(IRepository<RefreshToken> refreshTokens, Guid userId, string? exceptTokenHash, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var active = await refreshTokens.FindAsync(t => t.UserId == userId && t.RevokedAt == null, cancellationToken);
        foreach (var token in active.Where(t => t.TokenHash != exceptTokenHash))
        {
            token.RevokedAt = now;
            await refreshTokens.UpdateAsync(token, cancellationToken);
        }
    }
}
