using System.Net;
using System.Net.Http.Json;
using System.Text;
using FluentAssertions;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.DTOs.Shop;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Infrastructure.Reports;

namespace SenicPosSaaS.Tests.Api;

/// <summary>What is written on a receipt, checked without reading a PDF.</summary>
public class ReceiptContentTests
{
    private static readonly TimeZoneInfo Bangkok = TimeZoneInfo.FindSystemTimeZoneById("Asia/Bangkok");

    private static OrderDto Order(VatMode vat = VatMode.None, Action<OrderDto>? change = null)
    {
        var order = new OrderDto
        {
            Id = Guid.NewGuid(), OrderNumber = "ORD-20261201-0001", CustomerName = "สมศรี ใจดี", SoldByName = "สมชาย",
            TotalAmount = 1234.5m, NetAmount = 1234.5m, VatMode = vat, VatRatePercent = 7, Status = OrderStatus.Completed,
            PaymentMethod = PaymentMethod.Cash, CreatedAt = new DateTime(2026, 12, 1, 3, 5, 0, DateTimeKind.Utc),
            Items = [new OrderItemDto { ItemName = "กาแฟเย็น", Quantity = 2, UnitPrice = 617.25m, Subtotal = 1234.5m }],
        };
        change?.Invoke(order);
        return order;
    }

    [Fact]
    public void Money_HasThousandsSeparatorsAndTwoDecimals_OnEveryServer()
    {
        var before = System.Globalization.CultureInfo.CurrentCulture;
        try
        {
            System.Globalization.CultureInfo.CurrentCulture = new System.Globalization.CultureInfo("de-DE");
            ReceiptPdf.Money(1234567.5m).Should().Be("1,234,567.50");
            ReceiptPdf.Money(0).Should().Be("0.00");
        }
        finally
        {
            System.Globalization.CultureInfo.CurrentCulture = before;
        }
    }

    [Fact]
    public void TheTime_IsTheShops_WithTheBuddhistYear()
    {
        ReceiptPdf.ThaiDateTime(new DateTime(2026, 12, 1, 3, 5, 0, DateTimeKind.Utc), Bangkok).Should().Be("1 ธ.ค. 2569 10:05");
        // A sale late in the evening in Bangkok is still that day there, though the next one in UTC is hours away.
        ReceiptPdf.ThaiDateTime(new DateTime(2026, 12, 31, 17, 30, 0, DateTimeKind.Utc), Bangkok).Should().Be("1 ม.ค. 2570 00:30");
        // A time read back from the database without its kind is UTC.
        ReceiptPdf.ThaiDateTime(new DateTime(2026, 12, 1, 3, 5, 0, DateTimeKind.Unspecified), Bangkok).Should().Be("1 ธ.ค. 2569 10:05");
    }

    [Fact]
    public void AShopWithoutVat_ShowsNoTaxAtAll()
    {
        var rows = ReceiptPdf.Totals(Order());

        rows.Select(r => r.Label).Should().Equal("รวม", "ยอดสุทธิ", "ชำระโดย");
        rows.Should().NotContain(r => r.Label.Contains("ภาษี"));
        rows.Single(r => r.Label == "ยอดสุทธิ").Should().Be(("ยอดสุทธิ", "1,234.50", true));
        rows.Single(r => r.Label == "ชำระโดย").Value.Should().Be("เงินสด");
    }

    [Fact]
    public void VatAddedOnTop_ComesBeforeTheTotal_AndVatInsideThePrice_AfterIt()
    {
        var added = ReceiptPdf.Totals(Order(VatMode.Exclusive, o => { o.TaxAmount = 86.42m; o.NetAmount = 1320.92m; })).Select(r => r.Label).ToList();
        var inside = ReceiptPdf.Totals(Order(VatMode.Inclusive, o => o.TaxAmount = 80.76m));

        added.Should().Equal("รวม", "ภาษีมูลค่าเพิ่ม 7%", "ยอดสุทธิ", "ชำระโดย");
        inside.Select(r => r.Label).Should().Equal("รวม", "ยอดสุทธิ", "รวมภาษีมูลค่าเพิ่ม 7% แล้ว", "ชำระโดย");
        inside.Single(r => r.Label.StartsWith("รวมภาษี")).Value.Should().Be("80.76");
    }

    [Fact]
    public void Discounts_Points_AndWhatWasSaved_AreListedOnlyWhenThereAreAny()
    {
        var rows = ReceiptPdf.Totals(Order(change: o =>
        {
            o.Items[0].Discount = 10;
            o.DiscountAmount = 20;
            o.PointsRedeemed = 30;
            o.PointsDiscount = 3;
            o.PointsEarned = 12;
            o.PaymentMethod = PaymentMethod.QRCode;
        }));

        rows.Should().Equal(
            ("รวม", "1,234.50", false),
            ("ส่วนลดท้ายบิล", "-20.00", false),
            ("ส่วนลดจากแต้ม (30 แต้ม)", "-3.00", false),
            ("ยอดสุทธิ", "1,234.50", true),
            ("ชำระโดย", "QR Code", false),
            ("ส่วนลดรวม", "33.00", false),
            ("แต้มที่ได้", "+12", false));
    }

    [Fact]
    public void EveryPaymentMethod_HasItsThaiName()
    {
        foreach (var method in Enum.GetValues<PaymentMethod>())
            ReceiptPdf.Totals(Order(change: o => o.PaymentMethod = method)).Single(r => r.Label == "ชำระโดย").Value
                .Should().NotBe(method.ToString(), $"{method} needs a Thai name on the receipt").And.NotBeEmpty();
    }

    [Fact]
    public void ThePdf_IsOneNarrowPage_WithTheFontBuiltIn_AndTheSameEveryTime()
    {
        var shop = new ShopSettingsDto { ShopName = "ร้านกาแฟสีลม", Address = "1 ถนนสีลม กรุงเทพฯ", Phone = "02-000-0000", TaxId = "0105555012345", Branch = "00000", ReceiptFooter = "ขอบคุณที่อุดหนุน" };
        var order = Order(VatMode.Inclusive, o => o.TaxAmount = 80.76m);

        var pdf = new ReceiptPdf().Build(order, shop, Bangkok);
        var again = new ReceiptPdf().Build(order, shop, Bangkok);

        Encoding.ASCII.GetString(pdf, 0, 5).Should().Be("%PDF-");
        var text = Encoding.Latin1.GetString(pdf);
        // The font travels inside the file: it prints the same wherever it is opened.
        text.Should().Contain("Kanit");
        // 80 mm wide (226.77 pt), one page.
        System.Text.RegularExpressions.Regex.Matches(text, @"/Type\s*/Page\b").Count.Should().Be(1);
        System.Text.RegularExpressions.Regex.Match(text, @"/MediaBox\s*\[\s*0\s+0\s+(\d+(\.\d+)?)").Groups[1].Value.Should().StartWith("226");
        pdf.Length.Should().BeInRange(2_000, 400_000);
        again.Length.Should().Be(pdf.Length);
    }

    [Fact]
    public void ALongBill_IsStillOnePage_AndNamesInScriptsTheFontLacks_DoNotFailIt()
    {
        var order = Order(change: o => o.Items = Enumerable.Range(1, 120)
            .Select(i => new OrderItemDto { ItemName = i == 1 ? "Emoji ☕🍰 और 咖啡" : $"สินค้า {i}", Quantity = i, UnitPrice = 10, Subtotal = 10 * i }).ToList());

        var pdf = new ReceiptPdf().Build(order, new ShopSettingsDto { ShopName = "ร้าน" }, Bangkok);

        System.Text.RegularExpressions.Regex.Matches(Encoding.Latin1.GetString(pdf), @"/Type\s*/Page\b").Count.Should().Be(1);
    }
}

public class ReceiptApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public ReceiptApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private async Task<OrderDto> SellAsync(HttpClient seller)
    {
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, $"กาแฟ {Guid.NewGuid():N}", 55m, 100);
        var response = await seller.PostAsJsonAsync("/api/orders", new { paymentMethod = "Cash", items = new[] { new { inventoryItemId = item.Id, quantity = 2 } } });
        response.StatusCode.Should().Be(HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<OrderDto>(ApiFactory.Json))!;
    }

    [Fact]
    public async Task ABillsReceipt_IsAPdf_NamedAfterTheBill_AndNotKeptByAnyCache()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SellAsync(owner);

        var response = await owner.GetAsync($"/api/orders/{order.Id}/receipt");

        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/pdf");
        response.Content.Headers.ContentDisposition!.DispositionType.Should().Be("inline");
        response.Content.Headers.ContentDisposition.FileName.Should().Contain(order.OrderNumber).And.EndWith(".pdf");
        response.Headers.CacheControl!.NoStore.Should().BeTrue();
        var pdf = await response.Content.ReadAsByteArrayAsync();
        Encoding.ASCII.GetString(pdf, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public async Task EveryRoleThatSeesTheBill_GetsItsReceipt()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SellAsync(owner);

        foreach (var email in new[] { "cashier@a.test", "viewer@a.test" })
        {
            var user = await _factory.SignInAsync(email);
            var bill = await user.GetAsync($"/api/orders/{order.Id}");
            var receipt = await user.GetAsync($"/api/orders/{order.Id}/receipt");
            receipt.StatusCode.Should().Be(bill.StatusCode, $"{email} sees the receipt exactly when it sees the bill");
        }
    }

    [Fact]
    public async Task AnotherShopsBill_ABillThatDoesNotExist_AndNobodySignedIn_GetNothing()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SellAsync(owner);
        var other = await _factory.SignInAsync("owner@b.test");

        (await other.GetAsync($"/api/orders/{order.Id}/receipt")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await owner.GetAsync($"/api/orders/{Guid.NewGuid()}/receipt")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await (await _factory.AnonymousAsync()).GetAsync($"/api/orders/{order.Id}/receipt")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task ACancelledBill_StillHasAReceipt()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SellAsync(owner);
        var cancelled = await owner.PostAsJsonAsync($"/api/orders/{order.Id}/cancel", new { reason = "wrong item" });
        if (!cancelled.IsSuccessStatusCode) cancelled = await owner.DeleteAsync($"/api/orders/{order.Id}");
        cancelled.IsSuccessStatusCode.Should().BeTrue(await cancelled.Content.ReadAsStringAsync());

        (await owner.GetAsync($"/api/orders/{order.Id}/receipt")).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
