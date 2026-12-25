using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Domain.Interfaces;
using SenicPosSaaS.Infrastructure.Data;

namespace SenicPosSaaS.Infrastructure.Repositories;

/// <summary>Every figure is a GROUP BY in the database; no bill is loaded into memory.</summary>
public class SalesReportRepository : ISalesReportRepository
{
    private readonly ApplicationDbContext _context;

    public SalesReportRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    private IQueryable<Order> InPeriod(Guid tenantId, DateTime fromUtc, DateTime toUtc) =>
        _context.Orders.AsNoTracking().Where(o => o.TenantId == tenantId && o.CreatedAt >= fromUtc && o.CreatedAt < toUtc);

    private IQueryable<Order> Sales(Guid tenantId, DateTime fromUtc, DateTime toUtc) =>
        InPeriod(tenantId, fromUtc, toUtc).Where(o => o.Status == OrderStatus.Completed);

    private IQueryable<OrderItem> SoldLines(Guid tenantId, DateTime fromUtc, DateTime toUtc) =>
        _context.Set<OrderItem>().AsNoTracking().Where(oi =>
            oi.Order!.TenantId == tenantId && oi.Order.CreatedAt >= fromUtc && oi.Order.CreatedAt < toUtc && oi.Order.Status == OrderStatus.Completed);

    public async Task<SalesTotals> TotalsAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var sales = await Sales(tenantId, fromUtc, toUtc)
            .GroupBy(o => 1)
            .Select(g => new
            {
                Count = g.Count(),
                Net = g.Sum(o => o.NetAmount),
                Tax = g.Sum(o => o.TaxAmount),
                Discounts = g.Sum(o => o.DiscountAmount + o.PointsDiscount)
            })
            .FirstOrDefaultAsync(cancellationToken);
        if (sales == null)
        {
            var cancelledOnly = await InPeriod(tenantId, fromUtc, toUtc).CountAsync(o => o.Status == OrderStatus.Cancelled, cancellationToken);
            return new SalesTotals(0, 0, 0, 0, cancelledOnly);
        }

        var lineDiscounts = await SoldLines(tenantId, fromUtc, toUtc).SumAsync(oi => oi.Discount, cancellationToken);
        var cancelled = await InPeriod(tenantId, fromUtc, toUtc).CountAsync(o => o.Status == OrderStatus.Cancelled, cancellationToken);
        return new SalesTotals(sales.Count, sales.Net, sales.Tax, sales.Discounts + lineDiscounts, cancelled);
    }

    public async Task<IReadOnlyList<DaySales>> ByDayAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, TimeSpan utcOffset, CancellationToken cancellationToken = default)
    {
        var minutes = utcOffset.TotalMinutes;
        var rows = await Sales(tenantId, fromUtc, toUtc)
            // The shop's clock: UTC moved by its offset, then cut to the day.
            .GroupBy(o => o.CreatedAt.AddMinutes(minutes).Date)
            .Select(g => new { Day = g.Key, Count = g.Count(), Net = g.Sum(o => o.NetAmount) })
            .ToListAsync(cancellationToken);
        return rows.Select(r => new DaySales(DateTime.SpecifyKind(r.Day, DateTimeKind.Unspecified), r.Count, r.Net)).ToList();
    }

    public async Task<IReadOnlyList<SaleTime>> SaleTimesAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var rows = await Sales(tenantId, fromUtc, toUtc).Select(o => new { o.CreatedAt, o.NetAmount }).ToListAsync(cancellationToken);
        return rows.Select(r => new SaleTime(r.CreatedAt, r.NetAmount)).ToList();
    }

    public async Task<IReadOnlyList<ItemSales>> ByItemAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        // Written as joins, not through oi.Order and oi.InventoryItem: a sum that reaches into the
        // bill through the navigation makes the database run a query of its own for every item
        // (measured: half a second for 5,000 items, whatever the number of bills).
        var rows = await (
            from line in _context.Set<OrderItem>().AsNoTracking()
            join bill in Sales(tenantId, fromUtc, toUtc) on line.OrderId equals bill.Id
            join item in _context.InventoryItems.AsNoTracking() on line.InventoryItemId equals item.Id
            group new { line, bill } by new { line.InventoryItemId, item.Name, item.Category } into g
            select new
            {
                g.Key.InventoryItemId,
                g.Key.Name,
                g.Key.Category,
                Quantity = g.Sum(x => x.line.Quantity),
                Amount = g.Sum(x => x.line.Subtotal),
                // A line's share of what its bill earned without VAT: (net - tax) is the bill
                // after every discount, and the lines share it by their amounts.
                // A cost of 0 is a cost nobody entered (it is what a new item starts with), not
                // goods that were free: counting it would show the whole price as profit. Such
                // lines are left out, which can only understate the profit.
                CostedRevenue = g.Sum(x => x.line.UnitCost == null || x.line.UnitCost == 0 || x.bill.TotalAmount == 0
                    ? 0
                    : x.line.Subtotal * (x.bill.NetAmount - x.bill.TaxAmount) / x.bill.TotalAmount),
                Cost = g.Sum(x => x.line.UnitCost == null ? 0 : x.line.UnitCost.Value * x.line.Quantity),
                CostedQuantity = g.Sum(x => x.line.UnitCost == null || x.line.UnitCost == 0 ? 0 : x.line.Quantity)
            }).ToListAsync(cancellationToken);
        return rows.Select(r => new ItemSales(r.InventoryItemId, r.Name, r.Category, r.Quantity, r.Amount, r.CostedRevenue, r.Cost, r.CostedQuantity)).ToList();
    }

    public async Task<IReadOnlyList<CashierSales>> ByCashierAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var rows = await Sales(tenantId, fromUtc, toUtc)
            .GroupBy(o => o.SoldByUserId)
            // The name as it was on the latest of the bills (names are text, so "latest" is the greatest).
            .Select(g => new { UserId = g.Key, Name = g.Max(o => o.SoldByName), Count = g.Count(), Net = g.Sum(o => o.NetAmount), BillDiscounts = g.Sum(o => o.DiscountAmount) })
            .ToListAsync(cancellationToken);

        // Joins for the lines, like in ByItemAsync, and only over the lines that have a discount.
        var discountedLines =
            from line in _context.Set<OrderItem>().AsNoTracking()
            join bill in Sales(tenantId, fromUtc, toUtc) on line.OrderId equals bill.Id
            where line.Discount > 0
            select new { line.OrderId, line.Discount, bill.SoldByUserId };
        var lineDiscounts = await discountedLines
            .GroupBy(l => l.SoldByUserId)
            .Select(g => new { UserId = g.Key, Amount = g.Sum(l => l.Discount) })
            .ToListAsync(cancellationToken);
        var discountedBills = await Sales(tenantId, fromUtc, toUtc)
            .Where(o => o.DiscountAmount > 0 || discountedLines.Any(l => l.OrderId == o.Id))
            .GroupBy(o => o.SoldByUserId)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken);

        // Lists, not dictionaries: the seller of an old bill is null.
        return rows.Select(r => new CashierSales(
            r.UserId, r.Name, r.Count, r.Net,
            r.BillDiscounts + (lineDiscounts.SingleOrDefault(l => l.UserId == r.UserId)?.Amount ?? 0),
            discountedBills.SingleOrDefault(d => d.UserId == r.UserId)?.Count ?? 0)).ToList();
    }

    public async Task<IReadOnlyList<LaterChange>> SentLaterAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var rows = await Sales(tenantId, fromUtc, toUtc)
            .Where(o => o.ReceivedAt != null)
            .Select(o => new { o.CreatedAt, o.ReceivedAt, o.NetAmount, o.TaxAmount })
            .ToListAsync(cancellationToken);
        return rows.Select(r => new LaterChange(r.CreatedAt, r.ReceivedAt!.Value, r.NetAmount, r.TaxAmount)).ToList();
    }

    public async Task<IReadOnlyList<LaterChange>> CancelledAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        // A bill is changed only by cancelling it, so its last change is the cancellation.
        var rows = await InPeriod(tenantId, fromUtc, toUtc)
            .Where(o => o.Status == OrderStatus.Cancelled && o.UpdatedAt != null)
            .Select(o => new { o.CreatedAt, o.UpdatedAt, o.NetAmount, o.TaxAmount })
            .ToListAsync(cancellationToken);
        return rows.Select(r => new LaterChange(r.CreatedAt, r.UpdatedAt!.Value, r.NetAmount, r.TaxAmount)).ToList();
    }

    public async Task<IReadOnlyList<PaymentSales>> ByPaymentMethodAsync(Guid tenantId, DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var rows = await Sales(tenantId, fromUtc, toUtc)
            .GroupBy(o => o.PaymentMethod)
            .Select(g => new { Method = g.Key, Count = g.Count(), Net = g.Sum(o => o.NetAmount) })
            .ToListAsync(cancellationToken);
        return rows.Select(r => new PaymentSales(r.Method, r.Count, r.Net)).ToList();
    }
}
