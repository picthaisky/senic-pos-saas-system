using System.ComponentModel.DataAnnotations;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Shop;

/// <summary>GET /api/shop-settings/login-code.</summary>
public class LoginCodeDto
{
    /// <summary>The shop code, e.g. "K7RM-4WXC". Null when the shop has none; its users then type the tenant id.</summary>
    public string? LoginCode { get; set; }
}

/// <summary>
/// GET and PUT /api/shop-settings. PUT replaces every field, except the nullable ones that say
/// otherwise: an older app does not send them, and must not reset them without anyone knowing.
/// </summary>
public class ShopSettingsDto
{
    [StringLength(200)]
    public string ShopName { get; set; } = string.Empty;

    [StringLength(500)]
    public string? Address { get; set; }

    [StringLength(20)]
    public string? Phone { get; set; }

    /// <summary>13 digits, or empty.</summary>
    [RegularExpression(@"^(\d{13})?$", ErrorMessage = "The tax ID must be 13 digits.")]
    public string? TaxId { get; set; }

    [StringLength(100)]
    public string? Branch { get; set; }

    [EnumDataType(typeof(VatMode))]
    public VatMode VatMode { get; set; }

    [Range(0, 100)]
    public decimal VatRatePercent { get; set; }

    /// <summary>One point per this many baht paid; 0 = sales earn no points.</summary>
    [Range(0, 1_000_000)]
    public decimal BahtPerPoint { get; set; }

    /// <summary>Baht off a bill per point used; 0 = points cannot be used as a discount.</summary>
    [Range(0, 1_000_000)]
    public decimal PointValueBaht { get; set; }

    [StringLength(500)]
    public string? ReceiptFooter { get; set; }

    /// <summary>The most a cashier may take off a bill, in percent; 100 = no limit. Null in a PUT keeps the present value.</summary>
    [Range(0, 100)]
    public decimal? CashierMaxDiscountPercent { get; set; }

    /// <summary>Whether cashiers may look at their own sales of the day. Null in a PUT keeps the present value.</summary>
    public bool? CashierSeesOwnSales { get; set; }
}
