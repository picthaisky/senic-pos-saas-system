using System.Security.Claims;
using Microsoft.AspNetCore.Mvc.Filters;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Auth;

/// <summary>
/// On an endpoint that belongs to a feature a plan may or may not include (a key of
/// <c>PlatformCatalog.Features</c>). When the signed-in user's shop does not have the feature
/// the answer is 403 with code <c>feature_not_in_plan</c>. Allows everything while enforcement
/// is off. Runs after authorization, so only on requests the role may make.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequiresFeatureAttribute : Attribute, IAsyncResourceFilter
{
    private readonly string _featureKey;

    public RequiresFeatureAttribute(string featureKey)
    {
        _featureKey = featureKey;
    }

    public async Task OnResourceExecutionAsync(ResourceExecutingContext context, ResourceExecutionDelegate next)
    {
        var http = context.HttpContext;
        if (!Guid.TryParse(http.User.FindFirstValue(AppClaims.TenantId), out var tenantId))
            throw new InvalidOperationException("The access token has no tenant.");

        var entitlements = http.RequestServices.GetRequiredService<IEntitlementService>();
        await entitlements.EnsureFeatureAsync(tenantId, _featureKey, http.RequestAborted);
        await next();
    }
}
