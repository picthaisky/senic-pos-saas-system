using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.API.Platform;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;

namespace SenicPosSaaS.API.Controllers;

/// <summary>
/// The integration API the tenants platform calls to manage this product's tenants
/// (senic-tenants-platform/contracts/product-integration.v1.yaml). It acts across tenants and
/// is not for users: there is no sign-in here. A request only gets this far through
/// <see cref="PlatformGateMiddleware"/> — internal port, allowed address, service key.
/// </summary>
[ApiController]
[AllowAnonymous]
[PlatformOnly]
[ApiExplorerSettings(IgnoreApi = true)]
[Route("internal/platform/v1")]
public class PlatformIntegrationController : ControllerBase
{
    private readonly IPlatformTenantService _tenants;
    private readonly IPlatformAnnouncementService _announcements;
    private readonly IOwnerRecoveryService _recovery;
    private readonly ISupportAccessService _support;
    private readonly ISupportAccessSettings _supportSettings;
    private readonly ILogger<PlatformIntegrationController> _logger;

    public PlatformIntegrationController(IPlatformTenantService tenants, IPlatformAnnouncementService announcements, IOwnerRecoveryService recovery, ISupportAccessService support, ISupportAccessSettings supportSettings, ILogger<PlatformIntegrationController> logger)
    {
        _tenants = tenants;
        _announcements = announcements;
        _recovery = recovery;
        _support = support;
        _supportSettings = supportSettings;
        _logger = logger;
    }

    private string Actor => PlatformGateMiddleware.ActorOf(HttpContext);

    [HttpGet("capabilities")]
    public ActionResult<CapabilitiesDto> GetCapabilities() => Ok(new CapabilitiesDto
    {
        Product = PlatformCatalog.Product,
        ContractVersion = PlatformCatalog.ContractVersion,
        OwnerLoginField = PlatformCatalog.OwnerLoginField,
        LimitKeys = PlatformCatalog.LimitKeys.Select(k => new KeyLabelDto(k.Key, k.Label)).ToList(),
        FeatureKeys = PlatformCatalog.FeatureKeys.Select(k => new KeyLabelDto(k.Key, k.Label)).ToList(),
        // Only when switched on here and there is a public address to build the link from.
        SupportsImpersonation = _supportSettings.PageUrl != null,
        OwnerLoginScope = PlatformCatalog.OwnerLoginScope,
        SupportsAnnouncements = true,
        SupportsLegacyImport = true,
        SupportsOwnerRecovery = true
    });

    /// <summary>
    /// The plans this product sold on its own before the platform, which the platform creates
    /// once when it imports the tenants. Read-only and the same on every call.
    /// </summary>
    [HttpGet("legacy/plans")]
    public ActionResult<LegacyPlanListDto> ListLegacyPlans() => Ok(new LegacyPlanListDto
    {
        Items = LegacyCatalog.Plans.Select(plan => new LegacyPlanDto
        {
            Code = plan.Code,
            Name = plan.Name,
            MonthlyPrice = plan.MonthlyPrice,
            YearlyPrice = null,
            Limits = LegacyCatalog.Limits(),
            Features = LegacyCatalog.Features(),
            IsActive = true
        }).ToList()
    });

    [HttpGet("tenants")]
    public async Task<ActionResult<PageDto<TenantStateDto>>> ListTenants(
        [FromQuery, Range(1, int.MaxValue)] int page = 1,
        [FromQuery, Range(1, 200)] int pageSize = 50,
        CancellationToken cancellationToken = default)
    {
        return Ok(await _tenants.ListAsync(page, pageSize, cancellationToken));
    }

    [HttpGet("tenants/{tenantId:guid}")]
    public async Task<ActionResult<TenantStateDto>> GetTenant(Guid tenantId, CancellationToken cancellationToken)
    {
        var tenant = await _tenants.GetAsync(tenantId, cancellationToken);
        return tenant == null ? TenantNotFound(tenantId) : Ok(tenant);
    }

    [HttpPut("tenants/{tenantId:guid}")]
    public async Task<ActionResult<TenantStateDto>> UpsertTenant(Guid tenantId, [FromBody] TenantUpsertDto dto, CancellationToken cancellationToken)
    {
        if (tenantId == Guid.Empty)
            return this.CodedProblem(StatusCodes.Status400BadRequest, PlatformErrorCodes.InvalidRequest, "The tenant id must not be the empty GUID.");

        var (tenant, created) = await _tenants.UpsertAsync(tenantId, dto, Actor, cancellationToken);
        if (created)
            _logger.LogInformation("Tenant {TenantId} created by the platform for {Actor}", tenantId, Actor);
        return created ? StatusCode(StatusCodes.Status201Created, tenant) : Ok(tenant);
    }

    [HttpPut("tenants/{tenantId:guid}/entitlement")]
    public async Task<ActionResult<EntitlementDto>> PutEntitlement(Guid tenantId, [FromBody] EntitlementDto dto, CancellationToken cancellationToken)
    {
        var inForce = await _tenants.PutEntitlementAsync(tenantId, dto, Actor, cancellationToken);
        if (inForce == null)
            return TenantNotFound(tenantId);

        _logger.LogInformation("Entitlement of tenant {TenantId}: version {Sent} sent for {Actor}, version {InForce} in force", tenantId, dto.Version, Actor, inForce.Version);
        return Ok(inForce);
    }

    [HttpGet("tenants/{tenantId:guid}/usage")]
    public async Task<ActionResult<UsageDto>> GetUsage(Guid tenantId, CancellationToken cancellationToken)
    {
        var usage = await _tenants.GetUsageAsync(tenantId, cancellationToken);
        return usage == null ? TenantNotFound(tenantId) : Ok(usage);
    }

    /// <summary>The active owners, for staff to choose whose account to recover. Never chosen here.</summary>
    [HttpGet("tenants/{tenantId:guid}/owners")]
    public async Task<ActionResult<RecoverableOwnerListDto>> ListOwners(Guid tenantId, CancellationToken cancellationToken) =>
        Ok(new RecoverableOwnerListDto { Items = await _recovery.ListOwnersAsync(tenantId, cancellationToken) });

    /// <summary>
    /// Makes a single-use link with which one owner sets a new password. Not idempotent like the
    /// other writes: the link is in this answer only, so repeating a request id answers 409.
    /// </summary>
    [HttpPost("tenants/{tenantId:guid}/owner-recovery")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<ActionResult<OwnerRecoveryLinkDto>> CreateOwnerRecovery(Guid tenantId, [FromBody] OwnerRecoveryRequestDto dto, CancellationToken cancellationToken)
    {
        var link = await _recovery.CreateLinkAsync(tenantId, dto, Actor, cancellationToken);
        // Never the link itself: it lets whoever reads it set the owner's password.
        _logger.LogWarning("Recovery link made for owner {OwnerId} of tenant {TenantId} for {Actor}, request {RequestId}", dto.OwnerId, tenantId, Actor, dto.RequestId);
        return StatusCode(StatusCodes.Status201Created, link);
    }

    /// <summary>Every announcement the platform has put here (only those: the platform's own list, for reconciliation).</summary>
    [HttpGet("announcements")]
    public async Task<ActionResult<AnnouncementListDto>> ListAnnouncements(CancellationToken cancellationToken) =>
        Ok(new AnnouncementListDto { Items = await _announcements.ListAsync(cancellationToken) });

    /// <summary>
    /// Creates or replaces an announcement. The highest version is kept; a lower or equal one
    /// changes nothing, and the answer is always the announcement now held.
    /// </summary>
    [HttpPut("announcements/{announcementId:guid}")]
    public async Task<ActionResult<AnnouncementDto>> PutAnnouncement(Guid announcementId, [FromBody] AnnouncementDto dto, CancellationToken cancellationToken)
    {
        if (announcementId == Guid.Empty)
            return this.CodedProblem(StatusCodes.Status400BadRequest, PlatformErrorCodes.InvalidRequest, "The announcement id must not be the empty GUID.");
        if (dto.Id != announcementId)
            return this.CodedProblem(StatusCodes.Status400BadRequest, PlatformErrorCodes.InvalidRequest, "The id in the body must be the id in the path.");

        var held = await _announcements.PutAsync(announcementId, dto, Actor, cancellationToken);
        _logger.LogInformation("Announcement {AnnouncementId}: version {Sent} sent for {Actor}, version {Held} held", announcementId, dto.Version, Actor, held.Version);
        return Ok(held);
    }

    /// <summary>Withdraws an announcement. Idempotent: an id that is not held also answers 204.</summary>
    [HttpDelete("announcements/{announcementId:guid}")]
    public async Task<IActionResult> DeleteAnnouncement(Guid announcementId, CancellationToken cancellationToken)
    {
        await _announcements.DeleteAsync(announcementId, Actor, cancellationToken);
        return NoContent();
    }

    /// <summary>
    /// Makes a single-use link with which the admin named in the body looks at the shop: one
    /// short session that reads what an owner reads and changes nothing (SupportAccess). While
    /// that is switched off the answer is 501 whatever the body, and capabilities say so.
    /// </summary>
    [HttpPost("tenants/{tenantId:guid}/impersonation")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<ActionResult> CreateImpersonation(Guid tenantId, CancellationToken cancellationToken)
    {
        if (_supportSettings.PageUrl == null)
            return ImpersonationNotSupported();

        // Read here and not by the framework, so that the answer above does not depend on the body.
        ImpersonationRequestDto? dto;
        try
        {
            dto = await JsonSerializer.DeserializeAsync<ImpersonationRequestDto>(Request.Body, ImpersonationJson, cancellationToken);
        }
        catch (JsonException)
        {
            dto = null;
        }
        var actor = dto?.Actor?.Trim();
        var reason = dto?.Reason?.Trim();
        if (string.IsNullOrEmpty(actor) || actor.Length > 200 || string.IsNullOrEmpty(reason) || reason.Length > 500)
            return this.CodedProblem(StatusCodes.Status400BadRequest, PlatformErrorCodes.InvalidRequest, "actor (at most 200 characters) and reason (at most 500) are required.");

        var link = await _support.CreateLinkAsync(tenantId, actor, reason, cancellationToken);
        if (link == null)
            return ImpersonationNotSupported();

        // Never the link itself: it lets whoever reads it look at the shop.
        _logger.LogWarning("Support link made for tenant {TenantId} for {Actor}", tenantId, actor);
        return Ok(link);
    }

    private static readonly JsonSerializerOptions ImpersonationJson = new(JsonSerializerDefaults.Web);

    private ObjectResult ImpersonationNotSupported() =>
        this.CodedProblem(StatusCodes.Status501NotImplemented, PlatformErrorCodes.ImpersonationNotSupported, "This product does not support impersonation.");

    private ObjectResult TenantNotFound(Guid tenantId) =>
        this.CodedProblem(StatusCodes.Status404NotFound, PlatformErrorCodes.TenantNotFound, $"Tenant {tenantId} is not known to this product.");
}
