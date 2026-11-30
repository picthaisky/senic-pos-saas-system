namespace SenicPosSaaS.Domain.Interfaces;

/// <summary>
/// Makes one kind of write of one tenant happen one at a time, across requests and API
/// instances: for "count, then add" checks such as a plan's limits, which two requests at once
/// would otherwise both pass.
/// </summary>
public interface ITenantLock
{
    /// <summary>
    /// Begins a transaction on the request's unit of work and waits for the lock named
    /// <paramref name="name"/> of <paramref name="tenantId"/>. Whatever is read and saved until
    /// <see cref="ITenantLockScope.CommitAsync"/> happens inside that transaction; another request
    /// asking for the same lock waits until then. For a lock narrower than a tenant,
    /// <paramref name="tenantId"/> is the id of what it protects (a user's sessions).
    /// </summary>
    Task<ITenantLockScope> AcquireAsync(Guid tenantId, string name, CancellationToken cancellationToken = default);
}

/// <summary>A held <see cref="ITenantLock"/>. Disposed without a commit, it rolls back and lets go.</summary>
public interface ITenantLockScope : IAsyncDisposable
{
    /// <summary>Commits what was saved under the lock, which also releases it.</summary>
    Task CommitAsync(CancellationToken cancellationToken = default);
}

/// <summary>Stands for a lock that is not needed (nothing to protect): it holds nothing.</summary>
public sealed class NoTenantLock : ITenantLockScope
{
    public static readonly NoTenantLock Instance = new();

    private NoTenantLock()
    {
    }

    public Task CommitAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}
