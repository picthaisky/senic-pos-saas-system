using System.ComponentModel.DataAnnotations;

namespace SenicPosSaaS.Application.DTOs.Order;

public class CancelOrderDto
{
    private string? _reason;

    /// <summary>Why the bill is cancelled. Spaces around it do not count towards the limit.</summary>
    [StringLength(Domain.Entities.Order.CancelReasonMaxLength)]
    public string? Reason
    {
        get => _reason;
        set => _reason = value?.Trim();
    }
}
