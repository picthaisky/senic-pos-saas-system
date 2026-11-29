using System.Net;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using SenicPosSaaS.Application.Common;
using Serilog.Context;

namespace SenicPosSaaS.API.Platform;

/// <summary>
/// Where a request really came in: the port it arrived on and the address of the TCP peer.
/// It exists so the checks of <see cref="PlatformGateMiddleware"/> can be tested on a test
/// server, which has neither ports nor addresses; the API itself only ever uses
/// <see cref="SocketConnectionInfo"/>.
/// </summary>
public interface IPlatformConnectionInfo
{
    int LocalPort(HttpContext context);
    IPAddress? RemoteAddress(HttpContext context);
}

/// <summary>Reads the connection itself. Must be asked before forwarded headers are applied.</summary>
public class SocketConnectionInfo : IPlatformConnectionInfo
{
    public int LocalPort(HttpContext context) => context.Connection.LocalPort;
    public IPAddress? RemoteAddress(HttpContext context) => context.Connection.RemoteIpAddress;
}

/// <summary>
/// Separates the integration API (/internal/…) from everything else, as
/// senic-tenants-platform/docs/integration-security.md requires:
/// <list type="number">
/// <item>(nginx refuses /internal/ before a request gets here)</item>
/// <item>the integration API answers only on the internal port — otherwise 404;</item>
/// <item>only to an address in the allow-list, the real TCP peer — otherwise 404;</item>
/// <item>only with a valid X-Platform-Key — otherwise 401.</item>
/// </list>
/// With no key hash configured there is no integration API: 404. And the internal port serves
/// nothing but the integration API and /health: every other path gets 404 there.
///
/// It runs before the forwarded-headers middleware, which replaces the peer's address with
/// what X-Forwarded-For claims; the allow-list must never see that. A 404 from here has no body
/// of its own, so it leaves exactly like the 404 of a path that does not exist.
/// </summary>
public class PlatformGateMiddleware
{
    public const string KeyHeader = "X-Platform-Key";
    public const string ActorHeader = "X-Platform-Actor";
    public const string CorrelationHeader = "X-Correlation-Id";

    private const string PassedItem = "PlatformGate.Passed";
    private const string ActorItem = "PlatformGate.Actor";

    private static readonly PathString InternalPath = "/internal";
    private static readonly PathString HealthPath = "/health";

    private readonly RequestDelegate _next;
    private readonly PlatformAccess _access;
    private readonly IPlatformConnectionInfo _connection;
    private readonly IProblemDetailsService _problemDetails;
    private readonly ILogger<PlatformGateMiddleware> _logger;

    public PlatformGateMiddleware(RequestDelegate next, PlatformAccess access, IPlatformConnectionInfo connection, IProblemDetailsService problemDetails, ILogger<PlatformGateMiddleware> logger)
    {
        _next = next;
        _access = access;
        _connection = connection;
        _problemDetails = problemDetails;
        _logger = logger;
    }

    /// <summary>True for a request that passed every check of the gate.</summary>
    public static bool Passed(HttpContext context) => context.Items.ContainsKey(PassedItem);

    /// <summary>Who caused the call at the platform (X-Platform-Actor), or "system".</summary>
    public static string ActorOf(HttpContext context) => context.Items[ActorItem] as string ?? "system";

    public async Task InvokeAsync(HttpContext context)
    {
        var onInternalPort = _access.InternalPort > 0 && _connection.LocalPort(context) == _access.InternalPort;

        if (!context.Request.Path.StartsWithSegments(InternalPath))
        {
            if (onInternalPort && !context.Request.Path.StartsWithSegments(HealthPath))
            {
                NotFound(context);
                return;
            }
            await _next(context);
            return;
        }

        if (!_access.IsEnabled || !onInternalPort)
        {
            NotFound(context);
            return;
        }

        var remote = _connection.RemoteAddress(context);
        if (!_access.IsAllowedAddress(remote))
        {
            _logger.LogWarning("Integration API: refused a call from {RemoteAddress}, which is not in PlatformIntegration:AllowedNetworks", remote);
            NotFound(context);
            return;
        }

        if (!_access.IsValidKey(context.Request.Headers[KeyHeader]))
        {
            _logger.LogWarning("Integration API: refused a call from {RemoteAddress} with a missing or wrong {Header}", remote, KeyHeader);
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            await _problemDetails.TryWriteAsync(new ProblemDetailsContext
            {
                HttpContext = context,
                ProblemDetails = new ProblemDetails
                {
                    Status = StatusCodes.Status401Unauthorized,
                    Title = "Unauthorized",
                    Detail = $"A valid {KeyHeader} header is required.",
                    Extensions = { ["code"] = PlatformErrorCodes.InvalidKey }
                }
            });
            return;
        }

        var actor = Clip(context.Request.Headers[ActorHeader], 200) ?? "system";
        var correlationId = Clip(context.Request.Headers[CorrelationHeader], 100);
        // A call of the platform never acts as a user of a shop: a bearer token sent along
        // would otherwise narrow (or stamp) every query to that user's tenant.
        context.Request.Headers.Authorization = default;
        context.Items[PassedItem] = true;
        context.Items[ActorItem] = actor;
        if (correlationId != null)
            context.Response.Headers[CorrelationHeader] = correlationId;

        using (LogContext.PushProperty("CorrelationId", correlationId))
        {
            _logger.LogInformation("Integration API: {Method} {Path} for {Actor} (correlation {CorrelationId})", context.Request.Method, context.Request.Path, actor, correlationId);
            await _next(context);
        }
    }

    /// <summary>
    /// Answers as if nothing were routed here. Routing has already matched the request to an
    /// endpoint; left in place, it would shape the error body (a controller's 404 is written
    /// with a charset, an unknown path's is not) and so give away that the endpoint exists.
    /// </summary>
    private static void NotFound(HttpContext context)
    {
        context.SetEndpoint(null);
        context.Response.StatusCode = StatusCodes.Status404NotFound;
    }

    private static string? Clip(string? value, int max)
    {
        value = value?.Trim();
        if (string.IsNullOrEmpty(value)) return null;
        return value.Length > max ? value[..max] : value;
    }
}

/// <summary>
/// On the integration API's controller. A second lock behind <see cref="PlatformGateMiddleware"/>:
/// if the middleware were ever missing from the pipeline, the endpoints would answer 404 instead
/// of being open to anyone.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public sealed class PlatformOnlyAttribute : Attribute, IResourceFilter
{
    public void OnResourceExecuting(ResourceExecutingContext context)
    {
        if (!PlatformGateMiddleware.Passed(context.HttpContext))
            context.Result = new NotFoundResult();
    }

    public void OnResourceExecuted(ResourceExecutedContext context)
    {
    }
}
