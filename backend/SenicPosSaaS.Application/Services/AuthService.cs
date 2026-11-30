using System.Security.Cryptography;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class AuthService : IAuthService
{
    private readonly IRepository<User> _users;
    private readonly IRepository<RefreshToken> _refreshTokens;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IAccessTokenFactory _accessTokens;
    private readonly IEntitlementService _entitlements;
    private readonly IRepository<Tenant> _tenants;
    private readonly IRepository<OwnerRecovery> _recoveries;
    private readonly ITenantLock _lock;

    public AuthService(
        IRepository<User> users,
        IRepository<RefreshToken> refreshTokens,
        IPasswordHasher passwordHasher,
        IAccessTokenFactory accessTokens,
        IEntitlementService entitlements,
        IRepository<Tenant> tenants,
        IRepository<OwnerRecovery> recoveries,
        ITenantLock tenantLock)
    {
        _entitlements = entitlements;
        _tenants = tenants;
        _recoveries = recoveries;
        _lock = tenantLock;
        _users = users;
        _refreshTokens = refreshTokens;
        _passwordHasher = passwordHasher;
        _accessTokens = accessTokens;
    }

    public async Task<SignInShop> FindShopAsync(string typed, CancellationToken cancellationToken = default)
    {
        // A tenant id without its dashes is 32 hexadecimal digits, far longer than any code. It
        // is taken as it is: a shop may have users here without being in the registry.
        var code = LoginCode.Normalize(typed);
        if (Guid.TryParseExact(code, "N", out var tenantId))
            return SignInShop.Of(tenantId);

        var tenant = (await _tenants.FindAsync(t => t.LoginCode == code, cancellationToken)).FirstOrDefault();
        return tenant == null ? new SignInShop(null, $"code:{code}") : SignInShop.Of(tenant.Id);
    }

    public async Task<AuthResult?> LoginAsync(SignInShop shop, string email, string password, CancellationToken cancellationToken = default)
    {
        // The same steps whoever exists: look for the user even when there is no such shop, and
        // check the password against something even when there is no such user. So neither the
        // answer nor how long it takes tells a caller which shops and accounts are real.
        email = email.Trim().ToLower();
        var tenantId = shop.TenantId ?? Guid.Empty;
        var found = (await _users.FindAsync(u => u.TenantId == tenantId && u.Email == email, cancellationToken)).FirstOrDefault();
        var user = shop.TenantId != null && found is { IsActive: true } ? found : null;
        if (!_passwordHasher.Verify(user?.PasswordHash, password))
            return null;

        // After the password: only someone who belongs to the shop learns that it is blocked.
        await _entitlements.EnsureCanSignInAsync(user!.TenantId, cancellationToken);

        // The password may have been replaced by a recovery while this one was being checked.
        var checkedHash = user.PasswordHash;
        await using var sessions = await _lock.AcquireAsync(user.Id, UserSessions.Lock, cancellationToken);
        _users.DiscardChanges();
        var current = await _users.GetByIdAsync(user.Id, cancellationToken);
        if (current is not { IsActive: true } || current.PasswordHash != checkedHash)
            return null;

        var result = await IssueTokensAsync(current, cancellationToken);
        await sessions.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<AuthResult?> RefreshAsync(string refreshToken, CancellationToken cancellationToken = default)
    {
        var stored = await FindTokenAsync(refreshToken, cancellationToken);
        if (stored == null || !stored.IsActive(DateTime.UtcNow))
            return null;

        var user = await _users.GetByIdAsync(stored.UserId, cancellationToken);
        if (user == null || !user.IsActive)
            return null;

        // A blocked shop gets no new access token, so its open sessions end within the lifetime
        // of the one they hold. The refresh token is not spent: it works again once the shop does.
        await _entitlements.EnsureCanSignInAsync(user.TenantId, cancellationToken);

        // A recovery ends every session started before it, also this one if it finished since
        // the token was read. (Only that is checked again: two tabs that refresh at the same
        // moment must both stay signed in.)
        await using var sessions = await _lock.AcquireAsync(user.Id, UserSessions.Lock, cancellationToken);
        if (await _recoveries.CountAsync(r => r.UserId == user.Id && r.UsedAt >= stored.CreatedAt, cancellationToken) > 0)
            return null;

        // Rotation: the presented token is spent, whatever happens next.
        stored.RevokedAt = DateTime.UtcNow;
        await _refreshTokens.UpdateAsync(stored, cancellationToken);

        var result = await IssueTokensAsync(user, cancellationToken);
        await sessions.CommitAsync(cancellationToken);
        return result;
    }

    public async Task LogoutAsync(string refreshToken, CancellationToken cancellationToken = default)
    {
        var stored = await FindTokenAsync(refreshToken, cancellationToken);
        if (stored == null || stored.RevokedAt != null)
            return;

        stored.RevokedAt = DateTime.UtcNow;
        await _refreshTokens.UpdateAsync(stored, cancellationToken);
        await _refreshTokens.SaveChangesAsync(cancellationToken);
    }

    public async Task<UserDto?> GetUserAsync(Guid userId, CancellationToken cancellationToken = default)
    {
        var user = await _users.GetByIdAsync(userId, cancellationToken);
        return user is { IsActive: true } ? MapToDto(user) : null;
    }

    private async Task<AuthResult> IssueTokensAsync(User user, CancellationToken cancellationToken)
    {
        var (accessToken, expiresAt) = _accessTokens.Create(user);

        var refreshToken = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        var refreshExpiresAt = DateTime.UtcNow.Add(_accessTokens.RefreshTokenLifetime);
        await _refreshTokens.AddAsync(new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            TokenHash = SecretToken.Hash(refreshToken),
            ExpiresAt = refreshExpiresAt,
            CreatedAt = DateTime.UtcNow
        }, cancellationToken);
        await _refreshTokens.SaveChangesAsync(cancellationToken);

        var response = new AuthResponseDto
        {
            AccessToken = accessToken,
            ExpiresAt = expiresAt,
            User = MapToDto(user)
        };
        return new AuthResult(response, refreshToken, refreshExpiresAt);
    }

    private async Task<RefreshToken?> FindTokenAsync(string refreshToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(refreshToken))
            return null;

        var hash = SecretToken.Hash(refreshToken);
        var matches = await _refreshTokens.FindAsync(t => t.TokenHash == hash, cancellationToken);
        return matches.FirstOrDefault();
    }

    private static UserDto MapToDto(User user) => new()
    {
        Id = user.Id,
        Email = user.Email,
        Name = user.Name,
        TenantId = user.TenantId,
        Role = user.Role
    };
}
