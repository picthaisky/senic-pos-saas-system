using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.Interfaces;

public interface IOrderService
{
    /// <summary>
    /// Records a paid sale and deducts stock. Throws <see cref="Common.NotFoundException"/> for an
    /// unknown customer or item and <see cref="Common.ConflictException"/> when stock is short.
    /// A bill made offline (<see cref="CreateOrderDto.Offline"/>) is recorded as it was sold instead:
    /// at its own time and prices, beyond the stock, and without a customer who is gone.
    /// </summary>
    Task<OrderDto> CreateOrderAsync(CreateOrderDto dto, CancellationToken cancellationToken = default);
    Task<OrderDto?> GetOrderByIdAsync(Guid id, CancellationToken cancellationToken = default);
    /// <summary>
    /// What the user sold today. Throws <see cref="Common.ForbiddenException"/> for a cashier whose
    /// shop has switched this off.
    /// </summary>
    Task<OwnSalesDto> GetOwnSalesAsync(Guid tenantId, Guid userId, CancellationToken cancellationToken = default);
    Task<IEnumerable<OrderDto>> GetOrdersByTenantIdAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<IEnumerable<OrderDto>> SearchOrdersAsync(Guid tenantId, DateTime? fromUtc, DateTime? toUtc, OrderStatus? status, CancellationToken cancellationToken = default);
    /// <summary>One page of the search; page and page size are brought into range.</summary>
    Task<OrderPageDto> SearchOrdersPageAsync(Guid tenantId, DateTime? fromUtc, DateTime? toUtc, OrderStatus? status, SortSpec? sort, int page, int pageSize, CancellationToken cancellationToken = default);
    /// <summary>
    /// Cancels a bill and gives back its stock and points. False when there is no such bill. A bill
    /// already cancelled stays as it is, with the reason of the first time. A blank
    /// <paramref name="reason"/> is kept as null.
    /// </summary>
    Task<bool> CancelOrderAsync(Guid id, string? reason, CancellationToken cancellationToken = default);
}
