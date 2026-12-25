using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.InventoryItem;
using SenicPosSaaS.Domain.Common;

namespace SenicPosSaaS.Application.Interfaces;

public interface IInventoryItemService
{
    /// <summary>Throws <see cref="Common.ConflictException"/> when the SKU or barcode is already used, or the plan's item limit is reached.</summary>
    Task<InventoryItemDto> CreateInventoryItemAsync(CreateInventoryItemDto dto, CancellationToken cancellationToken = default);
    Task<InventoryItemDto?> GetInventoryItemByIdAsync(Guid id, CancellationToken cancellationToken = default);
    Task<InventoryItemDto?> GetInventoryItemByBarcodeAsync(Guid tenantId, string barcode, CancellationToken cancellationToken = default);
    Task<IEnumerable<InventoryItemDto>> GetInventoryItemsByTenantIdAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<IEnumerable<InventoryItemDto>> SearchInventoryItemsAsync(Guid tenantId, string? search, string? category, bool? isActive, bool lowStockOnly, bool negativeStockOnly, CancellationToken cancellationToken = default);
    /// <summary>One page of the search; page and page size are brought into range.</summary>
    Task<PageDto<InventoryItemDto>> SearchInventoryItemsPageAsync(Guid tenantId, string? search, string? category, bool? isActive, bool lowStockOnly, bool negativeStockOnly, SortSpec? sort, int page, int pageSize, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<string>> GetCategoriesAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<InventoryItemDto?> UpdateInventoryItemAsync(Guid id, UpdateInventoryItemDto dto, CancellationToken cancellationToken = default);
    Task<bool> DeleteInventoryItemAsync(Guid id, CancellationToken cancellationToken = default);
    Task<IEnumerable<InventoryItemDto>> GetLowStockItemsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    /// <summary>One page of the low-stock items, fewest first; page and page size are brought into range.</summary>
    Task<PageDto<InventoryItemDto>> GetLowStockItemsPageAsync(Guid tenantId, int page, int pageSize, CancellationToken cancellationToken = default);
}
