using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using SenicPosSaaS.Domain.Interfaces;
using SenicPosSaaS.Infrastructure.Data;

namespace SenicPosSaaS.Infrastructure.Repositories;

/// <summary>
/// <see cref="ITenantLock"/> on PostgreSQL: a transaction-level advisory lock, which the database
/// releases when the transaction ends, however it ends (commit, rollback, lost connection).
/// </summary>
public class TenantLock : ITenantLock
{
    private readonly ApplicationDbContext _context;

    public TenantLock(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<ITenantLockScope> AcquireAsync(Guid tenantId, string name, CancellationToken cancellationToken = default)
    {
        // The in-memory database of the fast tests has no transactions and no locks.
        if (!_context.Database.IsNpgsql())
            return NoTenantLock.Instance;

        // Inside a transaction already: the lock joins it and lasts until its owner ends it.
        if (_context.Database.CurrentTransaction != null)
        {
            await LockAsync(tenantId, name, cancellationToken);
            return NoTenantLock.Instance;
        }

        var transaction = await _context.Database.BeginTransactionAsync(cancellationToken);
        try
        {
            await LockAsync(tenantId, name, cancellationToken);
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
        return new Scope(transaction);
    }

    /// <summary>The lock's number: the same in every process and instance (unlike string.GetHashCode).</summary>
    public static long Key(Guid tenantId, string name) =>
        BitConverter.ToInt64(SHA256.HashData(Encoding.UTF8.GetBytes($"{name}:{tenantId:N}")), 0);

    // Waits as long as another transaction holds it (bounded by the command timeout).
    private Task LockAsync(Guid tenantId, string name, CancellationToken cancellationToken) =>
        _context.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({Key(tenantId, name)})", cancellationToken);

    private sealed class Scope : ITenantLockScope
    {
        private readonly IDbContextTransaction _transaction;

        public Scope(IDbContextTransaction transaction)
        {
            _transaction = transaction;
        }

        public Task CommitAsync(CancellationToken cancellationToken = default) => _transaction.CommitAsync(cancellationToken);

        // Without a commit this rolls back, which also releases the lock.
        public ValueTask DisposeAsync() => _transaction.DisposeAsync();
    }
}
