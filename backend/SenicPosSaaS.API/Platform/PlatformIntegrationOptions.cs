using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using SenicPosSaaS.Application.Interfaces;

namespace SenicPosSaaS.API.Platform;

/// <summary>
/// Bound from the "PlatformIntegration" configuration section: how the tenants platform reaches
/// this API (senic-tenants-platform/docs/integration-security.md) and whether plans are enforced.
/// </summary>
public class PlatformIntegrationOptions
{
    public const string SectionName = "PlatformIntegration";

    /// <summary>
    /// The port the integration API answers on, and nothing else but /health does. Never
    /// published to the host and never proxied. 0 or less: no internal port, integration off.
    /// </summary>
    public int InternalPort { get; set; } = 8081;

    /// <summary>
    /// CIDR ranges or single addresses a call may come from, matched against the TCP peer (never
    /// X-Forwarded-For). Empty: nobody is allowed.
    /// </summary>
    public List<string> AllowedNetworks { get; set; } = [];

    /// <summary>
    /// SHA-256 of each accepted service key, as 64 hex characters. The key itself is never
    /// configured here. Several are accepted so a key can be rotated. Empty: integration off.
    /// </summary>
    public List<string> KeyHashes { get; set; } = [];

    /// <summary>
    /// The switch for enforcement: blocked sign-ins, limits and feature gates. Keep it false
    /// until every existing tenant has received an entitlement from the platform.
    /// </summary>
    public bool EnforceEntitlements { get; set; }
}

/// <summary>Lets the application layer read the switch without knowing about configuration.</summary>
public class EntitlementSettings : IEntitlementSettings
{
    private readonly IOptionsMonitor<PlatformIntegrationOptions> _options;

    public EntitlementSettings(IOptionsMonitor<PlatformIntegrationOptions> options)
    {
        _options = options;
    }

    public bool EnforceEntitlements => _options.CurrentValue.EnforceEntitlements;
}

/// <summary>
/// The allow-list and the key hashes of <see cref="PlatformIntegrationOptions"/>, parsed once.
/// Blank entries are skipped (an unset variable of the stack arrives as an empty string); an
/// entry that cannot be read is an error that stops the API from starting.
/// </summary>
public class PlatformAccess
{
    private readonly IPNetwork[] _networks;
    private readonly byte[][] _keyHashes;

    public PlatformAccess(IOptions<PlatformIntegrationOptions> options)
        : this(options.Value)
    {
    }

    public PlatformAccess(PlatformIntegrationOptions options)
    {
        InternalPort = options.InternalPort;
        _networks = options.AllowedNetworks.Where(n => !string.IsNullOrWhiteSpace(n)).Select(ParseNetwork).ToArray();
        _keyHashes = options.KeyHashes.Where(h => !string.IsNullOrWhiteSpace(h)).Select(ParseHash).ToArray();
    }

    public int InternalPort { get; }

    /// <summary>With no key hash (or no internal port) the integration API does not exist: every request gets 404.</summary>
    public bool IsEnabled => _keyHashes.Length > 0 && InternalPort > 0;

    public int NetworkCount => _networks.Length;
    public int KeyCount => _keyHashes.Length;

    public bool IsAllowedAddress(IPAddress? address)
    {
        if (address == null) return false;
        // A dual-stack socket reports an IPv4 peer as ::ffff:a.b.c.d.
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();

        foreach (var network in _networks)
        {
            if (network.BaseAddress.AddressFamily == address.AddressFamily && network.Contains(address))
                return true;
        }
        return false;
    }

    /// <summary>Compares in constant time, and against every hash, so timing says nothing about a key.</summary>
    public bool IsValidKey(string? key)
    {
        if (string.IsNullOrEmpty(key)) return false;

        var presented = SHA256.HashData(Encoding.UTF8.GetBytes(key));
        var matched = false;
        foreach (var hash in _keyHashes)
            matched |= CryptographicOperations.FixedTimeEquals(presented, hash);
        return matched;
    }

    /// <summary>What <see cref="PlatformIntegrationOptions.KeyHashes"/> holds for a key: lowercase hex of its SHA-256.</summary>
    public static string HashKey(string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();

    /// <summary>Null when the options can be used; otherwise what is wrong with them.</summary>
    public static string? Validate(PlatformIntegrationOptions options)
    {
        try
        {
            _ = new PlatformAccess(options);
            return null;
        }
        catch (FormatException exception)
        {
            return exception.Message;
        }
    }

    private static IPNetwork ParseNetwork(string text)
    {
        text = text.Trim();
        try
        {
            if (text.Contains('/'))
                return IPNetwork.Parse(text);

            var address = IPAddress.Parse(text);
            return new IPNetwork(address, address.AddressFamily == AddressFamily.InterNetwork ? 32 : 128);
        }
        catch (Exception exception) when (exception is FormatException or ArgumentException)
        {
            throw new FormatException($"PlatformIntegration:AllowedNetworks: \"{text}\" is not an address or a CIDR range (e.g. 172.30.0.10/32).", exception);
        }
    }

    private static byte[] ParseHash(string text)
    {
        text = text.Trim();
        try
        {
            var hash = Convert.FromHexString(text);
            if (hash.Length == SHA256.HashSizeInBytes) return hash;
        }
        catch (FormatException)
        {
        }
        // The value is not echoed: someone may have pasted the key itself here by mistake.
        throw new FormatException("PlatformIntegration:KeyHashes: every entry must be the SHA-256 of a key as 64 hex characters, not the key itself.");
    }
}

/// <summary>Adds the internal port to the addresses the API listens on.</summary>
public static class PlatformListener
{
    /// <summary>
    /// The configured addresses (ASPNETCORE_URLS, --urls, or ASPNETCORE_HTTP_PORTS) plus one
    /// for <paramref name="internalPort"/> on the same host as the first of them, unless that
    /// port is already listed or is 0 or less.
    /// </summary>
    public static string[] Urls(IConfiguration configuration, int internalPort)
    {
        static string[] Split(string? value) =>
            (value ?? string.Empty).Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        var urls = Split(configuration[WebHostDefaults.ServerUrlsKey]);
        if (urls.Length == 0)
            urls = Split(configuration["http_ports"]).Select(port => $"http://*:{port}").ToArray();
        if (urls.Length == 0)
            urls = ["http://localhost:5000"];

        if (internalPort <= 0 || urls.Any(url => BindingAddress.Parse(url).Port == internalPort))
            return urls;

        return [.. urls, $"http://{BindingAddress.Parse(urls[0]).Host}:{internalPort}"];
    }
}
