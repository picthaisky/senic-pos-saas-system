using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace SenicPosSaaS.Domain.Common;

/// <summary>
/// The shop code (<c>Tenant.LoginCode</c>): what people type to say which shop they are signing
/// in to. It is random, so one shop's code says nothing about another's or about how many shops
/// there are. It is not a secret: signing in still takes an email and a password.
/// </summary>
public static class LoginCode
{
    public const int Length = 8;

    /// <summary>
    /// At most one character of each pair that looks alike (0 O, 1 I L, 2 Z, 5 S, 8 B, U V), and
    /// no vowels, so a code never spells a word. The migration AddLoginCodesAndOwnerRecoveries
    /// draws from the same set.
    /// </summary>
    public const string Alphabet = "234679CDFGHJKMNPQRTVWXY";

    /// <summary>A new random code as it is stored. Whoever saves it checks that it is free.</summary>
    public static string Generate() => RandomNumberGenerator.GetString(Alphabet, Length);

    /// <summary>The code as people are shown it, e.g. "K7RM-4WXC". Null for null.</summary>
    public static string? Format(string? code) =>
        code is { Length: Length } ? $"{code[..(Length / 2)]}-{code[(Length / 2)..]}" : code;

    /// <summary>
    /// What was typed, as codes are stored: in capitals, without the spaces, dashes of any kind
    /// and invisible characters that come with copying, pasting and writing a code in groups.
    /// </summary>
    public static string Normalize(string typed)
    {
        var kept = new StringBuilder(typed.Length);
        foreach (var character in typed)
        {
            var ignored = char.IsWhiteSpace(character)
                || character == '−' // the minus sign, which Unicode does not count as a dash
                || char.GetUnicodeCategory(character) is UnicodeCategory.DashPunctuation or UnicodeCategory.Format or UnicodeCategory.Control;
            if (!ignored) kept.Append(char.ToUpperInvariant(character));
        }
        return kept.ToString();
    }
}
