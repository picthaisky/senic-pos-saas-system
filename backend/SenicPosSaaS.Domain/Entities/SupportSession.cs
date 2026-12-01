using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// A link the tenants platform asked for so that one of the service provider's staff can look at
/// a shop without being one of its users. Only the SHA-256 of its token is stored. The link
/// starts one session, once, until <see cref="ExpiresAt"/>; that session can read and cannot
/// change anything, and ends at <see cref="SessionExpiresAt"/>. Rows are kept: they are the
/// record of who looked at the shop, when and why.
/// </summary>
public class SupportSession : TenantEntity
{
    /// <summary>What the shop is shown in place of a user's name. Who it was (<see cref="Actor"/>) is kept, and is the provider's to know.</summary>
    public const string DisplayName = "Senic support";

    /// <summary>Who asked for it at the platform (an admin's email).</summary>
    public string Actor { get; set; } = string.Empty;

    public string TokenHash { get; set; } = string.Empty;

    /// <summary>Why, in the words of whoever asked. The shop can read it.</summary>
    public string Reason { get; set; } = string.Empty;

    /// <summary>Until when the link can start the session.</summary>
    public DateTime ExpiresAt { get; set; }

    /// <summary>When the link started the session.</summary>
    public DateTime? UsedAt { get; set; }

    /// <summary>When the session it started ends.</summary>
    public DateTime? SessionExpiresAt { get; set; }

    public bool IsUsable(DateTime utcNow) => UsedAt == null && utcNow < ExpiresAt;
}
