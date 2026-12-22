using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.Interfaces;

/// <summary>
/// Management of the accounts of one tenant. Methods throw <see cref="Common.ConflictException"/>
/// when a rule would be broken (duplicate email, locking yourself out, removing the last owner,
/// the plan's user limit) and <see cref="Common.ForbiddenException"/> when someone who is not an
/// Admin tries to create an Admin, make a user one, or reset an Admin's password.
/// </summary>
public interface IUserService
{
    Task<IEnumerable<ManagedUserDto>> GetUsersAsync(Guid tenantId, CancellationToken cancellationToken = default);

    /// <summary>One page of <see cref="GetUsersAsync"/>, in the same order; page and page size are brought into range.</summary>
    Task<PageDto<ManagedUserDto>> GetUsersPageAsync(Guid tenantId, int page, int pageSize, CancellationToken cancellationToken = default);

    /// <param name="actingRole">The role of whoever is making the change.</param>
    Task<ManagedUserDto> CreateUserAsync(Guid tenantId, UserRole actingRole, CreateUserDto dto, CancellationToken cancellationToken = default);

    /// <summary>Null when the user does not exist in the tenant.</summary>
    /// <param name="actingUserId">Who is making the change; they cannot demote or deactivate themselves.</param>
    Task<ManagedUserDto?> UpdateUserAsync(Guid actingUserId, UserRole actingRole, Guid userId, UpdateUserDto dto, CancellationToken cancellationToken = default);

    /// <summary>Sets a new password and signs the user out everywhere. False when the user does not exist.</summary>
    Task<bool> ResetPasswordAsync(UserRole actingRole, Guid userId, string newPassword, CancellationToken cancellationToken = default);

    /// <summary>
    /// Changes the caller's own password after checking the current one, and signs out their other
    /// devices. False when the current password is wrong.
    /// </summary>
    /// <param name="currentRefreshToken">The session making the change, which stays signed in.</param>
    Task<bool> ChangeOwnPasswordAsync(Guid userId, string currentPassword, string newPassword, string? currentRefreshToken, CancellationToken cancellationToken = default);

    /// <summary>Deletes refresh tokens that can never be used again. Returns how many were removed.</summary>
    Task<int> PurgeDeadRefreshTokensAsync(CancellationToken cancellationToken = default);
}
