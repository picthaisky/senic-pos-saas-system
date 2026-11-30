using System.Security.Cryptography;
using System.Text;

namespace SenicPosSaaS.Application.Common;

/// <summary>A random secret handed out once, of which only the SHA-256 is stored.</summary>
public static class SecretToken
{
    /// <summary>256 random bits, in characters that need no escaping in a URL.</summary>
    public static string NewForUrl() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).Replace('+', '-').Replace('/', '_').TrimEnd('=');

    public static string Hash(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
