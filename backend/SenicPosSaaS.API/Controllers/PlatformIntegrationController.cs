using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SenicPosSaaS.API.Auth;
using SenicPosSaaS.API.Platform;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Platform;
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
    private readonly ILogger<PlatformIntegrationController> _logger;

    public PlatformIntegrationController(IPlatformTenantService tenants, ILogger<PlatformIntegrationController> logger)
    {
        _tenants = tenants;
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
        SupportsImpersonation = false,
        OwnerLoginScope = PlatformCatalog.OwnerLoginScope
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

    /// <summary>
    /// Not supported (capabilities say so): a sign-in for someone who is not a user of the shop
    /// needs its own short-lived token, a way to show whose session it is, and an entry in the
    /// shop's audit log for everything done with it. None of that exists yet.
    /// </summary>
    [HttpPost("tenants/{tenantId:guid}/impersonation")]
    public ActionResult CreateImpersonation(Guid tenantId) =>
        this.CodedProblem(StatusCodes.Status501NotImplemented, PlatformErrorCodes.ImpersonationNotSupported, "This product does not support impersonation.");

    private ObjectResult TenantNotFound(Guid tenantId) =>
        this.CodedProblem(StatusCodes.Status404NotFound, PlatformErrorCodes.TenantNotFound, $"Tenant {tenantId} is not known to this product.");
}
