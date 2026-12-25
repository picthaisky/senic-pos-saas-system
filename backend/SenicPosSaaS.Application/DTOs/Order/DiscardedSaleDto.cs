using System.ComponentModel.DataAnnotations;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Application.DTOs.Order;

/// <summary>A line of a bill as the device had it. The item may be gone, so it is kept by name.</summary>
public class DiscardedItemDto
{
    [StringLength(200)]
    public string Name { get; set; } = string.Empty;

    [Range(1, int.MaxValue)]
    public int Quantity { get; set; }

    [Range(0, 1e10)]
    public decimal UnitPrice { get; set; }

    [Range(0, 1e12)]
    public decimal Discount { get; set; }
}

/// <summary>POST /api/orders/discarded: a bill made offline that is thrown away instead of sent.</summary>
public class DiscardSaleDto
{
    public const int ReasonMaxLength = 200;

    private string _reason = string.Empty;

    /// <summary>Nullable so that leaving it out is refused, not taken for an id of zeros.</summary>
    [Required]
    public Guid? ClientOrderId { get; set; }

    public DateTimeOffset? SoldAt { get; set; }
    public Guid? SoldByUserId { get; set; }

    [EnumDataType(typeof(PaymentMethod))]
    public PaymentMethod PaymentMethod { get; set; }

    [Range(0, 1e12)]
    public decimal DiscountAmount { get; set; }

    [Range(0, 1e12)]
    public decimal Total { get; set; }

    [MinLength(1), MaxLength(500)]
    public List<DiscardedItemDto> Items { get; set; } = new();

    /// <summary>The error code the server refused the bill with.</summary>
    [StringLength(100)]
    public string? RefusalCode { get; set; }

    /// <summary>Why it is thrown away. Spaces around it do not count.</summary>
    [Required, StringLength(ReasonMaxLength, MinimumLength = 1)]
    public string Reason
    {
        get => _reason;
        set => _reason = value?.Trim() ?? string.Empty;
    }
}

/// <summary>A bill that was thrown away. Every amount is what the device said, not a checked figure.</summary>
public class DiscardedSaleDto
{
    public Guid ClientOrderId { get; set; }
    public DateTime DiscardedAt { get; set; }
    /// <summary>The user's current name; null if the account no longer exists.</summary>
    public string? DiscardedByName { get; set; }
    public DateTime? SoldAt { get; set; }
    public string? SoldByName { get; set; }
    public PaymentMethod PaymentMethod { get; set; }
    public decimal DiscountAmount { get; set; }
    public decimal Total { get; set; }
    public List<DiscardedItemDto> Items { get; set; } = new();
    public string? RefusalCode { get; set; }
    public string Reason { get; set; } = string.Empty;
}
