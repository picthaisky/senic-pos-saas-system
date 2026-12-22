using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// The accounts of the signed-in user's shop. Only managers (Admin, Owner) may use it, and only
/// an Admin may create an Admin, make a user one, or reset an Admin's password (403 otherwise).
/// </summary>
[Route("api/users")]
[Authorize(Roles = Roles.Managers)]
public class UsersController : TenantControllerBase
{
    private readonly IUserService _users;
    private readonly ILogger<UsersController> _logger;

    public UsersController(IUserService users, ILogger<UsersController> logger)
    {
        _users = users;
        _logger = logger;
    }

    private Guid ActingUserId => Guid.Parse(User.FindFirstValue(AppClaims.UserId)!);

    /// <summary>Always present: the controller only admits Admin and Owner.</summary>
    private UserRole ActingRole => Enum.Parse<UserRole>(User.FindFirstValue(AppClaims.Role)!);

    /// <summary>
    /// The shop's accounts, active first, then by name. With <paramref name="page"/> the answer is
    /// one page (<see cref="PageDto{T}"/>); without it, the whole list as an array, which is kept
    /// for clients written before paging.
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(PageDto<ManagedUserDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetUsers(
        [FromQuery] int? page = null,
        [FromQuery] int pageSize = PageRequest.DefaultPageSize,
        CancellationToken cancellationToken = default)
    {
        if (page == null)
            return Ok(await _users.GetUsersAsync(TenantId, cancellationToken));

        return Ok(await _users.GetUsersPageAsync(TenantId, page.Value, pageSize, cancellationToken));
    }

    [HttpPost]
    [ProducesResponseType(typeof(ManagedUserDto), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ManagedUserDto>> CreateUser([FromBody] CreateUserDto dto, CancellationToken cancellationToken)
    {
        var user = await _users.CreateUserAsync(TenantId, ActingRole, dto, cancellationToken);
        _logger.LogInformation("User {UserId} created with role {Role} by {ActingUserId}", user.Id, user.Role, ActingUserId);
        return StatusCode(StatusCodes.Status201Created, user);
    }

    /// <summary>Changes name, role or active state. Deactivating signs the user out everywhere.</summary>
    [HttpPut("{id:guid}")]
    [ProducesResponseType(typeof(ManagedUserDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ManagedUserDto>> UpdateUser(Guid id, [FromBody] UpdateUserDto dto, CancellationToken cancellationToken)
    {
        var user = await _users.UpdateUserAsync(ActingUserId, ActingRole, id, dto, cancellationToken);
        if (user == null)
            return NotFound();

        _logger.LogInformation("User {UserId} updated by {ActingUserId}: role {Role}, active {IsActive}", id, ActingUserId, user.Role, user.IsActive);
        return Ok(user);
    }

    /// <summary>Sets a new password for someone who forgot theirs, and signs them out everywhere.</summary>
    [HttpPost("{id:guid}/reset-password")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ResetPassword(Guid id, [FromBody] ResetPasswordDto dto, CancellationToken cancellationToken)
    {
        if (!await _users.ResetPasswordAsync(ActingRole, id, dto.NewPassword, cancellationToken))
            return NotFound();

        _logger.LogInformation("Password of user {UserId} reset by {ActingUserId}", id, ActingUserId);
        return NoContent();
    }
}
