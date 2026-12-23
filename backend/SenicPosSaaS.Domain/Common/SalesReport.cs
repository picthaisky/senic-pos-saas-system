using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Domain.Common;

// What the sales report queries return. Only completed bills count as sales.

/// <param name="Discounts">Line discounts, bill discounts and points used, together.</param>
/// <param name="CancelledCount">Bills of the period that were cancelled; not in the other figures.</param>
public record SalesTotals(int OrderCount, decimal NetSales, decimal TaxAmount, decimal Discounts, int CancelledCount);

/// <param name="Day">A calendar day of the shop (midnight, no time zone).</param>
public record DaySales(DateTime Day, int OrderCount, decimal NetSales);

/// <param name="Amount">The lines added up after their own discounts; bill discounts are not spread over the items.</param>
/// <param name="CostedRevenue">
/// What the shop really earned on the lines whose cost is known: without VAT, and after the
/// bill's own discounts and points, shared out over its lines by their amounts. Not rounded.
/// </param>
/// <param name="Cost">What those lines cost the shop.</param>
/// <param name="CostedQuantity">Units sold with a known cost; 0 means the cost is unknown.</param>
public record ItemSales(Guid InventoryItemId, string Name, string? Category, int Quantity, decimal Amount, decimal CostedRevenue, decimal Cost, int CostedQuantity);

/// <param name="UserId">Null for bills made before the seller was recorded.</param>
/// <param name="Discounts">Line and bill discounts given; points are not the cashier's doing.</param>
/// <param name="DiscountedOrderCount">Bills with such a discount.</param>
public record CashierSales(Guid? UserId, string? Name, int OrderCount, decimal NetSales, decimal Discounts, int DiscountedOrderCount);

public record PaymentSales(PaymentMethod Method, int OrderCount, decimal NetSales);

public record SaleTime(DateTime CreatedAtUtc, decimal NetAmount);

/// <summary>A bill to which something happened after it was sold: it was received, or cancelled.</summary>
public record LaterChange(DateTime SoldAtUtc, DateTime ChangedAtUtc, decimal NetAmount, decimal TaxAmount);
