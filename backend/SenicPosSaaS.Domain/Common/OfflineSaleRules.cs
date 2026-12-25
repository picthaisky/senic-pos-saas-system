using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Domain.Common;

/// <summary>What a bill made without a connection says about the moment it was sold. Null = the till did not know.</summary>
/// <param name="NetAmount">What the till showed as the amount to pay.</param>
public readonly record struct OfflineVat(VatMode? VatMode, decimal? VatRatePercent, decimal? NetAmount);

/// <summary>
/// The rules for a bill that reaches the server after the customer has paid and left. It is
/// recorded with the facts of the sale, never refused because something has changed since.
/// </summary>
public static class OfflineSaleRules
{
    /// <summary>A till's clock may run this much ahead without anyone calling it wrong.</summary>
    public static readonly TimeSpan ClockTolerance = TimeSpan.FromMinutes(5);

    /// <summary>A sale older than this is a wrong clock, or a file somebody kept.</summary>
    public static readonly TimeSpan OldestSale = TimeSpan.FromDays(90);

    /// <summary>
    /// When the bill counts as sold. A time that cannot be right is replaced by the time of
    /// arrival, and <c>DeviceSoldAt</c> then keeps what the device said.
    /// </summary>
    public static (DateTime SoldAt, DateTime? DeviceSoldAt) TimeOf(DateTime? soldAtUtc, DateTime nowUtc)
    {
        if (soldAtUtc is not { } soldAt) return (nowUtc, null);
        if (soldAt > nowUtc + ClockTolerance || soldAt < nowUtc - OldestSale) return (nowUtc, soldAt);
        return (soldAt > nowUtc ? nowUtc : soldAt, null);
    }

    /// <summary>
    /// How the VAT of the bill is worked out. What the customer paid is fixed, so VAT is never
    /// added on top of an amount that did not have it: it is taken out of that amount instead.
    /// </summary>
    /// <param name="shopMode">The shop's setting now.</param>
    /// <param name="shopSettingsAreNewer">The settings were saved after the sale, so they may not be those of the sale.</param>
    /// <param name="itemsTotal">The lines after their own discounts.</param>
    public static (VatMode Mode, decimal RatePercent) VatOf(
        OfflineVat till, VatMode shopMode, decimal shopRatePercent, bool shopSettingsAreNewer, decimal itemsTotal, decimal billDiscount)
    {
        var (mode, rate) = shopSettingsAreNewer && till.VatMode is { } tillMode
            ? (tillMode, till.VatRatePercent ?? shopRatePercent)
            : (shopMode, shopRatePercent);

        if (mode == VatMode.Exclusive && till.VatMode != VatMode.Exclusive)
        {
            // Bills queued by an older app do not say the mode, but their amount may show that
            // the VAT was already added when the customer paid.
            var wasAdded = till.VatMode == null && till.NetAmount is { } paid
                && OrderPricing.Round(paid) == OrderPricing.Calculate(itemsTotal, billDiscount, mode, rate).NetAmount;
            if (!wasAdded) mode = VatMode.Inclusive;
        }
        return (mode, rate);
    }
}
