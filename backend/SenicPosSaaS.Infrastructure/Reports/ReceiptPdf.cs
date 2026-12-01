using System.Globalization;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.DTOs.Shop;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Infrastructure.Reports;

/// <summary>
/// The receipt of one bill as a PDF, laid out like the one the web app prints: an 80 mm strip as
/// long as its content. It is a receipt (ใบเสร็จรับเงิน), not a tax invoice, and says so on a
/// bill made with VAT; a shop without VAT shows no tax at all. Always in Thai, whatever language
/// the caller uses: it is the shop's document.
///
/// The font (Kanit, SIL Open Font License, Fonts/OFL.txt) is built into this assembly, so the
/// result does not depend on what fonts the server has.
/// </summary>
public class ReceiptPdf : IReceiptPdf
{
    private const string FontFamily = "Kanit";
    private const float PageWidthMm = 80;

    private static readonly string[] ThaiMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

    static ReceiptPdf()
    {
        // The Community licence: free for a company with less than 1M USD of yearly revenue (questpdf.com/license).
        QuestPDF.Settings.License = LicenseType.Community;
        // A glyph the font lacks (an emoji in an item's name) is left out instead of failing the receipt.
        QuestPDF.Settings.CheckIfAllTextGlyphsAreAvailable = false;

        var assembly = typeof(ReceiptPdf).Assembly;
        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.EndsWith(".ttf", StringComparison.OrdinalIgnoreCase)))
        {
            using var stream = assembly.GetManifestResourceStream(name)!;
            QuestPDF.Drawing.FontManager.RegisterFont(stream);
        }
    }

    /// <summary>Thousands separators and two decimals, the same on every server.</summary>
    public static string Money(decimal amount) => amount.ToString("#,##0.00", CultureInfo.InvariantCulture);

    /// <summary>The day and time as the shop reads them: its own time zone, the Buddhist year.</summary>
    public static string ThaiDateTime(DateTime utc, TimeZoneInfo timeZone)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), timeZone);
        return $"{local.Day} {ThaiMonths[local.Month - 1]} {local.Year + 543} {local:HH:mm}";
    }

    private static string PaymentName(PaymentMethod method) => method switch
    {
        PaymentMethod.Cash => "เงินสด",
        PaymentMethod.CreditCard => "บัตรเครดิต",
        PaymentMethod.DebitCard => "บัตรเดบิต",
        PaymentMethod.QRCode => "QR Code",
        PaymentMethod.BankTransfer => "โอนเงิน",
        _ => method.ToString()
    };

    private static string Rate(decimal percent) => percent.ToString("0.##", CultureInfo.InvariantCulture);

    /// <summary>
    /// Every line of the receipt as (label, value) in the order printed, for the totals block.
    /// Kept apart from the drawing so what is on a receipt can be checked without reading a PDF.
    /// </summary>
    public static List<(string Label, string Value, bool Strong)> Totals(OrderDto order)
    {
        var rows = new List<(string, string, bool)> { ("รวม", Money(order.TotalAmount), false) };
        if (order.DiscountAmount > 0) rows.Add(("ส่วนลดท้ายบิล", "-" + Money(order.DiscountAmount), false));
        if (order.PointsRedeemed > 0) rows.Add(($"ส่วนลดจากแต้ม ({order.PointsRedeemed} แต้ม)", "-" + Money(order.PointsDiscount), false));
        if (order.VatMode == VatMode.Exclusive) rows.Add(($"ภาษีมูลค่าเพิ่ม {Rate(order.VatRatePercent)}%", Money(order.TaxAmount), false));
        rows.Add(("ยอดสุทธิ", Money(order.NetAmount), true));
        if (order.VatMode == VatMode.Inclusive) rows.Add(($"รวมภาษีมูลค่าเพิ่ม {Rate(order.VatRatePercent)}% แล้ว", Money(order.TaxAmount), false));
        rows.Add(("ชำระโดย", PaymentName(order.PaymentMethod), false));
        var saved = order.Items.Sum(i => i.Discount) + order.DiscountAmount + order.PointsDiscount;
        if (saved > 0) rows.Add(("ส่วนลดรวม", Money(saved), false));
        if (order.PointsEarned > 0) rows.Add(("แต้มที่ได้", "+" + order.PointsEarned.ToString(CultureInfo.InvariantCulture), false));
        return rows;
    }

    public byte[] Build(OrderDto order, ShopSettingsDto shop, TimeZoneInfo timeZone)
    {
        var withVat = order.VatMode != VatMode.None;

        return Document.Create(document => document.Page(page =>
        {
            page.ContinuousSize(PageWidthMm, Unit.Millimetre);
            page.Margin(4, Unit.Millimetre);
            page.DefaultTextStyle(style => style.FontFamily(FontFamily).FontSize(9).LineHeight(1.25f));

            page.Content().Column(column =>
            {
                column.Spacing(2);

                if (!string.IsNullOrWhiteSpace(shop.ShopName))
                    column.Item().AlignCenter().Text(shop.ShopName).FontSize(12).SemiBold();
                if (!string.IsNullOrWhiteSpace(shop.Address)) column.Item().AlignCenter().Text(shop.Address);
                if (!string.IsNullOrWhiteSpace(shop.Phone)) column.Item().AlignCenter().Text($"โทร {shop.Phone}");
                // The taxpayer number belongs to a VAT bill; a shop without VAT need not print it.
                if (withVat && !string.IsNullOrWhiteSpace(shop.TaxId))
                    column.Item().AlignCenter().Text($"เลขประจำตัวผู้เสียภาษี {shop.TaxId}" + (string.IsNullOrWhiteSpace(shop.Branch) ? "" : $" ({shop.Branch})"));

                column.Item().PaddingTop(3).AlignCenter().Text("ใบเสร็จรับเงิน").FontSize(11).SemiBold();
                if (order.Status == OrderStatus.Cancelled) column.Item().AlignCenter().Text("*** ยกเลิกแล้ว ***").SemiBold();

                column.Item().PaddingTop(3).Element(e => Row(e, "เลขที่", order.OrderNumber));
                column.Item().Element(e => Row(e, "วันที่", ThaiDateTime(order.CreatedAt, timeZone)));
                if (!string.IsNullOrWhiteSpace(order.CustomerName)) column.Item().Element(e => Row(e, "ลูกค้า", order.CustomerName));
                if (!string.IsNullOrWhiteSpace(order.SoldByName)) column.Item().Element(e => Row(e, "พนักงานขาย", order.SoldByName!));

                column.Item().PaddingVertical(3).LineHorizontal(0.5f);
                column.Item().Element(e => Row(e, "รายการ", "จำนวนเงิน", strong: true));
                foreach (var line in order.Items)
                {
                    column.Item().PaddingTop(1).Row(row =>
                    {
                        row.RelativeItem().Column(item =>
                        {
                            item.Item().Text(line.ItemName);
                            item.Item().Text($"{line.Quantity} × {Money(line.UnitPrice)}" + (line.Discount > 0 ? $" ลด {Money(line.Discount)}" : "")).FontSize(8).FontColor(Colors.Grey.Darken2);
                        });
                        row.ConstantItem(22, Unit.Millimetre).AlignRight().Text(Money(line.Subtotal));
                    });
                }
                column.Item().PaddingVertical(3).LineHorizontal(0.5f);

                foreach (var (label, value, strong) in Totals(order))
                    column.Item().Element(e => Row(e, label, value, strong));

                if (withVat || !string.IsNullOrWhiteSpace(shop.ReceiptFooter))
                {
                    column.Item().PaddingTop(4);
                    if (withVat) column.Item().AlignCenter().Text("เอกสารนี้ไม่ใช่ใบกำกับภาษี").FontSize(8);
                    if (!string.IsNullOrWhiteSpace(shop.ReceiptFooter)) column.Item().AlignCenter().Text(shop.ReceiptFooter);
                }
            });
        })).WithMetadata(new DocumentMetadata
        {
            Title = $"ใบเสร็จรับเงิน {order.OrderNumber}",
            Author = shop.ShopName,
            // Fixed: the same bill gives the same file, whenever it is asked for.
            CreationDate = new DateTimeOffset(DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc)),
            ModifiedDate = new DateTimeOffset(DateTime.SpecifyKind(order.CompletedAt ?? order.CreatedAt, DateTimeKind.Utc)),
        }).GeneratePdf();
    }

    private static void Row(IContainer container, string label, string value, bool strong = false) =>
        container.Row(row =>
        {
            var left = row.RelativeItem().Text(label);
            var right = row.AutoItem().PaddingLeft(6).AlignRight().Text(value);
            if (strong)
            {
                left.SemiBold();
                right.SemiBold();
            }
        });
}
