using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Domain.Entities;

namespace SenicPosSaaS.Application.Interfaces;

public interface IAuthService
{
    /// <summary>
    /// The shop someone means by what they typed: its code or its tenant id. Never null, and the
    /// same for a shop that does not exist; see <see cref="SignInShop"/>.
    /// </summary>
    Task<SignInShop> FindShopAsync(string typed, CancellationToken cancellationToken = default);

    /// <summary>
    /// Null when the shop, email or password is wrong, or the user is inactive, after the same
    /// work in each case, so neither the answer nor the time it takes says which. Throws
    /// <see cref="Common.ForbiddenException"/> when the shop's plan does not allow it to work.
    /// </summary>
    Task<AuthResult?> LoginAsync(SignInShop shop, string email, string password, CancellationToken cancellationToken = default);

    /// <summary>
    /// Exchanges a refresh token for a new token pair and revokes the one presented.
    /// Null when the token is unknown, expired or already used. Throws
    /// <see cref="Common.ForbiddenException"/> when the shop's plan does not allow it to work.
    /// </summary>
    Task<AuthResult?> RefreshAsync(string refreshToken, CancellationToken cancellationToken = default);

    /// <summary>Revokes the refresh token. Unknown tokens are ignored.</summary>
    Task LogoutAsync(string refreshToken, CancellationToken cancellationToken = default);

    Task<UserDto?> GetUserAsync(Guid userId, CancellationToken cancellationToken = default);
}

public interface IPasswordHasher
{
    string Hash(string password);

    /// <summary>
    /// With no hash (there is no such user) it does the same work as with one, and is false.
    /// </summary>
    bool Verify(string? hash, string password);
}

public interface IAccessTokenFactory
{
    (string Token, DateTime ExpiresAt) Create(User user);

    /// <summary>
    /// The token of a support session: an owner's view of the tenant, no user id, and the mark
    /// that makes every request with it read-only. It ends at <paramref name="expiresAt"/>.
    /// </summary>
    string CreateForSupport(Guid tenantId, string actor, Guid sessionId, DateTime expiresAt);

    /// <summary>How long a refresh token stays valid.</summary>
    TimeSpan RefreshTokenLifetime { get; }
}
