using SenicPosSaaS.Domain.Entities;

namespace SenicPosSaaS.Domain.Interfaces;

public interface ITenantRepository : IRepository<Tenant>
{
    /// <summary>One page of every tenant, oldest first (a stable order for an import that pages through).</summary>
    Task<(IReadOnlyList<Tenant> Items, int Total)> ListAsync(int skip, int take, CancellationToken cancellationToken = default);
}
