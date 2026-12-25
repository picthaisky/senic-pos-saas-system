using SenicPosSaaS.Application.DTOs.Reports;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Order;

/// <summary>GET /api/orders/mine: what the caller sold today, on whichever device.</summary>
public class OwnSalesDto
{
    /// <summary>Today in the shop's time zone, yyyy-MM-dd.</summary>
    public string Date { get; set; } = string.Empty;
    public int OrderCount { get; set; }
    public decimal NetSales { get; set; }
    /// <summary>Cancelled bills; in none of the amounts.</summary>
    public int CancelledCount { get; set; }
    public List<SalesByPaymentMethodDto> ByPaymentMethod { get; set; } = new();
    /// <summary>The latest bills, cancelled ones included, newest first.</summary>
    public List<OwnBillDto> Orders { get; set; } = new();
}

public class OwnBillDto
{
    public Guid Id { get; set; }
    public string OrderNumber { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    public PaymentMethod PaymentMethod { get; set; }
    public decimal NetAmount { get; set; }
    public OrderStatus Status { get; set; }
}
