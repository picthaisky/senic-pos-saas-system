using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Domain.Entities;

/// <summary>
/// A link the tenants platform asked for so that one owner who cannot sign in can set a new
/// password. Only the SHA-256 of its token is stored. It works once, until
/// <see cref="ExpiresAt"/>, and only while it is the newest for that owner. Rows are kept: a
/// <see cref="RequestId"/> is never accepted twice. CreatedBy is who asked for it at the platform.
/// </summary>
public class OwnerRecovery : TenantEntity
{
    public Guid UserId { get; set; }
    public User? User { get; set; }

    /// <summary>The platform's own id of its request; unique.</summary>
    public Guid RequestId { get; set; }

    public string TokenHash { get; set; } = string.Empty;

    /// <summary>Why the link was asked for, in the words of whoever asked. The shop can read it.</summary>
    public string Reason { get; set; } = string.Empty;

    public DateTime ExpiresAt { get; set; }

    /// <summary>When the link set a new password.</summary>
    public DateTime? UsedAt { get; set; }

    /// <summary>When a newer link replaced this one.</summary>
    public DateTime? CancelledAt { get; set; }

    public bool IsUsable(DateTime utcNow) => UsedAt == null && CancelledAt == null && utcNow < ExpiresAt;
}
