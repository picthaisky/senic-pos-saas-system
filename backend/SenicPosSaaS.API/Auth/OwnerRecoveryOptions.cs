using Microsoft.Extensions.Options;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Auth;

/// <summary>
/// Bound from the "OwnerRecovery" configuration section. All of it is optional: without a valid
/// <see cref="PublicUrl"/> the API works as before and only refuses to make recovery links.
/// </summary>
public class OwnerRecoveryOptions
{
    public const string SectionName = "OwnerRecovery";

    /// <summary>Name of the rate-limiting policy applied to the public recovery endpoints.</summary>
    public const string RateLimitPolicy = "owner-recovery";

    public const int MinimumLinkMinutes = 5;
    public const int MaximumLinkMinutes = 24 * 60;

    /// <summary>
    /// The address people open the app at, e.g. https://pos.example.com. It is configured, never
    /// taken from a request, so nobody can make a link that leads to another site.
    /// </summary>
    public string? PublicUrl { get; set; }

    /// <summary>How long a link works. Kept between 5 minutes and one day.</summary>
    public int LinkMinutes { get; set; } = 30;

    /// <summary>Recovery requests (check and complete together) allowed per minute from one IP address.</summary>
    public int RequestsPerMinutePerIp { get; set; } = 10;
}

/// <summary>Gives the application layer the settings, checked.</summary>
public class OwnerRecoverySettings : IOwnerRecoverySettings
{
    /// <summary>The page of the web app (frontend/src/app/router.tsx).</summary>
    public const string PagePath = "/auth/recovery";

    /// <summary>Endings of names that never lead to a public site.</summary>
    private static readonly string[] PrivateEndings =
        ["localhost", "localdomain", "local", "internal", "intranet", "lan", "home", "corp", "private", "arpa", "test", "invalid", "example"];

    private readonly IOptionsMonitor<OwnerRecoveryOptions> _options;

    public OwnerRecoverySettings(IOptionsMonitor<OwnerRecoveryOptions> options)
    {
        _options = options;
    }

    public string? PageUrl => BuildPageUrl(_options.CurrentValue.PublicUrl);

    public TimeSpan LinkLifetime => TimeSpan.FromMinutes(
        Math.Clamp(_options.CurrentValue.LinkMinutes, OwnerRecoveryOptions.MinimumLinkMinutes, OwnerRecoveryOptions.MaximumLinkMinutes));

    /// <summary>
    /// The address of the page under <paramref name="publicUrl"/>, or null unless that is the
    /// root of an https site with a public domain name: no http, IP address, name of one part,
    /// private ending, user name, path, query or fragment.
    /// </summary>
    public static string? BuildPageUrl(string? publicUrl, string pagePath = PagePath)
    {
        if (!Uri.TryCreate(publicUrl?.Trim(), UriKind.Absolute, out var uri)) return null;
        if (uri.Scheme != Uri.UriSchemeHttps || uri.HostNameType != UriHostNameType.Dns) return null;
        if (uri.UserInfo.Length > 0 || uri.AbsolutePath != "/" || uri.Query.Length > 0 || uri.Fragment.Length > 0) return null;

        var labels = uri.IdnHost.Split('.');
        if (labels.Length < 2 || labels.Any(label => label.Length == 0) || PrivateEndings.Contains(labels[^1], StringComparer.OrdinalIgnoreCase)) return null;

        var port = uri.IsDefaultPort ? string.Empty : $":{uri.Port}";
        return $"https://{uri.IdnHost}{port}{pagePath}";
    }
}
