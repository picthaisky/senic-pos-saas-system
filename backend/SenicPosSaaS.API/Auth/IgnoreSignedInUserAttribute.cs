using System.Security.Claims;
using Microsoft.AspNetCore.Mvc.Filters;

namespace SenicPosSaaS.API.Auth;

/// <summary>
/// For the endpoints that look for an account in any shop (sign-in, owner recovery). A browser
/// that is signed in sends its access token here as well, and every query would then see only
/// the shop of that token. These endpoints act for nobody until they have found the account.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class IgnoreSignedInUserAttribute : Attribute, IResourceFilter
{
    public void OnResourceExecuting(ResourceExecutingContext context) =>
        context.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity());

    public void OnResourceExecuted(ResourceExecutedContext context)
    {
    }
}
