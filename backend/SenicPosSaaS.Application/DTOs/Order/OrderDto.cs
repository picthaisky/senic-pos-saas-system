using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Order;

public class OrderDto
{
    public Guid Id { get; set; }
    public string OrderNumber { get; set; } = string.Empty;
    public Guid? CustomerId { get; set; }
    public string CustomerName { get; set; } = string.Empty;
    public decimal TotalAmount { get; set; }
    public decimal DiscountAmount { get; set; }
    public decimal TaxAmount { get; set; }
    public decimal NetAmount { get; set; }
    public VatMode VatMode { get; set; }
    public decimal VatRatePercent { get; set; }
    public int PointsEarned { get; set; }
    public int PointsRedeemed { get; set; }
    /// <summary>Baht the redeemed points took off; separate from <see cref="DiscountAmount"/>.</summary>
    public decimal PointsDiscount { get; set; }
    /// <summary>Name of the user who recorded the sale; null on older bills.</summary>
    public string? SoldByName { get; set; }
    public OrderStatus Status { get; set; }
    public PaymentMethod PaymentMethod { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    /// <summary>Why the bill was cancelled; null when it was not, or when no reason was given.</summary>
    public string? CancelReason { get; set; }

    // Only on a bill made offline and sent later; CreatedAt is then the time of the sale.
    /// <summary>When the bill reached the server; null when it was recorded as it was sold.</summary>
    public DateTime? ReceivedAt { get; set; }
    /// <summary>Who sent it, who need not be the seller.</summary>
    public string? SentByName { get; set; }
    /// <summary>The device's own time of the sale, when it cannot be right and was not used.</summary>
    public DateTime? DeviceSoldAt { get; set; }
    /// <summary>What the till showed as the amount to pay, when it is not <see cref="NetAmount"/>.</summary>
    public decimal? TillNetAmount { get; set; }
    /// <summary>The cashiers' discount limit when the bill arrived, when the bill is over it.</summary>
    public decimal? OverDiscountLimitPercent { get; set; }
    /// <summary>The bill had a customer who no longer existed when it arrived; no points were given.</summary>
    public bool CustomerMissing { get; set; }

    public List<OrderItemDto> Items { get; set; } = new();
}

public class OrderItemDto
{
    public Guid Id { get; set; }
    public Guid InventoryItemId { get; set; }
    public string ItemName { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    /// <summary>The price in the system when a bill made offline arrived, when it is not <see cref="UnitPrice"/>.</summary>
    public decimal? ListPrice { get; set; }
    public decimal Discount { get; set; }
    public decimal Subtotal { get; set; }
}
