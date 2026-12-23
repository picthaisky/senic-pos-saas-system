using System.Globalization;
using SenicPosSaaS.Application.DTOs.Dashboard;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Interfaces;

namespace SenicPosSaaS.Application.Services;

public class DashboardService : IDashboardService
{
    private const int TopItemCount = 5;

    private readonly ISalesReportRepository _reports;
    private readonly IInventoryItemRepository _inventory;

    public DashboardService(ISalesReportRepository reports, IInventoryItemRepository inventory)
    {
        _reports = reports;
        _inventory = inventory;
    }

    public async Task<DashboardSummaryDto> GetSummaryAsync(Guid tenantId, DateOnly from, DateOnly to, TimeZoneInfo timeZone, CancellationToken cancellationToken = default)
    {
        // The range covers whole local days: [start of `from`, start of the day after `to`).
        var fromUtc = TimeZoneInfo.ConvertTimeToUtc(from.ToDateTime(TimeOnly.MinValue), timeZone);
        var toUtc = TimeZoneInfo.ConvertTimeToUtc(to.AddDays(1).ToDateTime(TimeOnly.MinValue), timeZone);

        // Added up by the database, with the queries of the sales report: no bill is loaded.
        // (Loading them took 1.3 s for a month of 21,000 bills, and grew with every bill.)
        var totals = await _reports.TotalsAsync(tenantId, fromUtc, toUtc, cancellationToken);
        var byDay = await SalesDays.ByDayAsync(_reports, tenantId, fromUtc, toUtc, timeZone, cancellationToken);
        var byItem = await _reports.ByItemAsync(tenantId, fromUtc, toUtc, cancellationToken);
        var lowStock = await _inventory.GetLowStockItemsAsync(tenantId, cancellationToken);
        var negativeStock = await _inventory.CountAsync(i => i.TenantId == tenantId && i.Quantity < 0, cancellationToken);

        var salesByDay = new List<DailySalesDto>();
        for (var day = from; day <= to; day = day.AddDays(1))
        {
            byDay.TryGetValue(day, out var sales);
            salesByDay.Add(new DailySalesDto
            {
                Date = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                Total = sales.Net,
                OrderCount = sales.Count
            });
        }

        return new DashboardSummaryDto
        {
            TotalSales = totals.NetSales,
            OrderCount = totals.OrderCount,
            AverageOrderValue = totals.OrderCount == 0 ? 0 : OrderPricing.Round(totals.NetSales / totals.OrderCount),
            LowStockCount = lowStock.Count(),
            NegativeStockCount = negativeStock,
            SalesByDay = salesByDay,
            TopItems = byItem
                .OrderByDescending(i => i.Amount).ThenBy(i => i.Name)
                .Take(TopItemCount)
                .Select(i => new TopItemDto { InventoryItemId = i.InventoryItemId, Name = i.Name, Quantity = i.Quantity, Total = i.Amount })
                .ToList()
        };
    }
}
