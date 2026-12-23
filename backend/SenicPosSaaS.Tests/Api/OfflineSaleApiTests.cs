using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClosedXML.Excel;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Customer;
using SenicPosSaaS.Application.DTOs.Dashboard;
using SenicPosSaaS.Application.DTOs.InventoryItem;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Application.DTOs.Reports;
using SenicPosSaaS.Application.DTOs.Shop;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Tests.Api;

/// <summary>A shop of its own for one test, so that its settings and figures are nobody else's.</summary>
public sealed record TestShop(Guid Id, HttpClient Owner, HttpClient Cashier, User CashierUser);

/// <summary>
/// Bills that reach the server after the customer has paid and left: they are recorded as they were
/// sold. And what goes with them: stock below zero, bills thrown away, the cashiers' discount limit
/// and their own sales of the day.
/// </summary>
public class OfflineSaleApiTests : IClassFixture<ApiFactory>
{
    private static readonly TimeZoneInfo Bangkok = TimeZoneInfo.FindSystemTimeZoneById("Asia/Bangkok");

    private readonly ApiFactory _factory;

    public OfflineSaleApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    // ---------- Helpers ----------

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        response.IsSuccessStatusCode.Should().BeTrue($"the response was {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>(ApiFactory.Json))!;
    }

    private static async Task<JsonElement> RefusedAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        response.StatusCode.Should().Be(status, await response.Content.ReadAsStringAsync());
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        problem.GetProperty("code").GetString().Should().Be(code);
        return problem.TryGetProperty("params", out var values) ? values : default;
    }

    private async Task<TestShop> NewShopAsync()
    {
        var id = Guid.NewGuid();
        var owner = await _factory.AddUserAsync(id, $"owner-{id:N}@shop.test", UserRole.Owner);
        var cashier = await _factory.AddUserAsync(id, $"cashier-{id:N}@shop.test", UserRole.Cashier);
        return new TestShop(id, await _factory.SignInAsync(owner.Email, id), await _factory.SignInAsync(cashier.Email, id), cashier);
    }

    private static async Task SetAsync(HttpClient owner, VatMode vatMode = VatMode.None, decimal rate = 7, decimal bahtPerPoint = 0, decimal pointValue = 0, decimal? maxDiscount = null, bool? ownSales = null)
    {
        var body = new Dictionary<string, object?>
        {
            ["shopName"] = "Shop", ["vatMode"] = vatMode.ToString(), ["vatRatePercent"] = rate, ["bahtPerPoint"] = bahtPerPoint, ["pointValueBaht"] = pointValue
        };
        if (maxDiscount.HasValue) body["cashierMaxDiscountPercent"] = maxDiscount;
        if (ownSales.HasValue) body["cashierSeesOwnSales"] = ownSales;
        (await owner.PutAsJsonAsync("/api/shop-settings", body)).EnsureSuccessStatusCode();
    }

    /// <summary>The settings as if they had been saved at another time.</summary>
    private Task SettingsSavedAtAsync(Guid shop, DateTime savedAt) => _factory.WithDbAsync(async db =>
    {
        var settings = await db.ShopSettings.SingleAsync(s => s.TenantId == shop);
        (settings.CreatedAt, settings.UpdatedAt) = (savedAt, null);
        await db.SaveChangesAsync();
    });

    /// <summary>The database keeps microseconds; the first answer still has the finer time.</summary>
    private static FluentAssertions.Equivalency.EquivalencyOptions<T> SameTimes<T>(FluentAssertions.Equivalency.EquivalencyOptions<T> options) =>
        options.Using<DateTime>(c => c.Subject.Should().BeCloseTo(c.Expectation, TimeSpan.FromMilliseconds(1))).WhenTypeIs<DateTime>();

    private sealed record Line(Guid Item, int Quantity, decimal? UnitPrice = null, decimal Discount = 0);

    /// <summary>A bill as the app keeps it on the device. <paramref name="offline"/> null leaves the facts out, as an older app does.</summary>
    private static Dictionary<string, object?> Bill(object? offline, decimal discount = 0, Guid? id = null, Guid? customer = null, int points = 0, decimal? expected = null, params Line[] lines)
    {
        var bill = new Dictionary<string, object?>
        {
            ["paymentMethod"] = "Cash",
            ["discountAmount"] = discount,
            ["clientOrderId"] = id ?? Guid.NewGuid(),
            ["customerId"] = customer,
            ["pointsRedeemed"] = points,
            ["items"] = lines.Select(l => new { inventoryItemId = l.Item, quantity = l.Quantity, discount = l.Discount, unitPrice = l.UnitPrice })
        };
        if (offline != null) bill["offline"] = offline;
        if (expected.HasValue) bill["expectedNetAmount"] = expected;
        return bill;
    }

    private static async Task<OrderDto> SendAsync(HttpClient client, Dictionary<string, object?> bill) =>
        await ReadAsync<OrderDto>(await client.PostAsJsonAsync("/api/orders", bill));

    private static DateTime Now => DateTime.UtcNow;
    private static DateOnly Today => DayOf(Now);
    private static DateOnly DayOf(DateTime utc) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, Bangkok));
    private static DateTime At(DateOnly day, int hour, int minute) => TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(new TimeOnly(hour, minute)), Bangkok);
    private static string Iso(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static string NumberOf(DateOnly day) => $"ORD-{day.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}-";

    private static async Task<SalesReportDto> ReportAsync(HttpClient client, DateOnly from, DateOnly to) =>
        await ReadAsync<SalesReportDto>(await client.GetAsync($"/api/reports/sales?from={Iso(from)}&to={Iso(to)}"));

    // ---------- Time ----------

    [Fact]
    public async Task ABillSoldBeforeMidnight_AndSentTheNextDayBySomeoneElse_BelongsToItsDayAndItsSeller()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Late tea", 50, 10);
        var soldAt = At(Today.AddDays(-1), 23, 50);

        var order = await SendAsync(shop.Owner, Bill(new { soldAt, soldByUserId = shop.CashierUser.Id, vatMode = "None", vatRatePercent = 7, netAmount = 100 }, lines: new Line(item.Id, 2, 50)));

        order.CreatedAt.Should().BeCloseTo(soldAt, TimeSpan.FromMilliseconds(1));
        order.CompletedAt.Should().Be(order.CreatedAt);
        order.OrderNumber.Should().StartWith(NumberOf(Today.AddDays(-1)));
        order.ReceivedAt.Should().BeCloseTo(Now, TimeSpan.FromMinutes(1));
        order.SoldByName.Should().Be(shop.CashierUser.Name);
        order.SentByName.Should().StartWith("owner-");
        (order.DeviceSoldAt, order.TillNetAmount, order.OverDiscountLimitPercent, order.CustomerMissing).Should().Be((null, null, null, false));
        order.Items.Single().ListPrice.Should().BeNull("the price has not changed");

        var yesterday = await ReportAsync(shop.Owner, Today.AddDays(-1), Today.AddDays(-1));
        yesterday.Totals.NetSales.Should().Be(100);
        yesterday.ByCashier.Should().ContainSingle().Which.UserId.Should().Be(shop.CashierUser.Id);
        (yesterday.Late.OrderCount, yesterday.Late.NetSales).Should().Be((1, 100m));
        var today = await ReportAsync(shop.Owner, Today, Today);
        today.Totals.OrderCount.Should().Be(0);
        today.Late.OrderCount.Should().Be(0);
    }

    [Fact]
    public async Task ABillOfLastMonth_IsReportedApart_WithItsVat_AndSoIsOneCancelledSince()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, VatMode.Inclusive);
        var item = await _factory.AddItemAsync(shop.Id, "Month end", 107, 10);
        var lastDay = new DateOnly(Today.Year, Today.Month, 1).AddDays(-1);
        object Facts(DateTime soldAt) => new { soldAt, vatMode = "Inclusive", vatRatePercent = 7, netAmount = 107 };

        await SendAsync(shop.Cashier, Bill(Facts(At(lastDay, 23, 50)), lines: new Line(item.Id, 1, 107)));
        var cancelled = await SendAsync(shop.Cashier, Bill(Facts(At(lastDay, 12, 0)), lines: new Line(item.Id, 1, 107)));
        (await shop.Owner.PostAsync($"/api/orders/{cancelled.Id}/cancel", null)).EnsureSuccessStatusCode();

        var report = await ReportAsync(shop.Owner, lastDay, lastDay);

        report.Totals.NetSales.Should().Be(107);
        report.Late.OrderCount.Should().Be(1);
        report.Late.AfterMonthEnd.Should().BeEquivalentTo(new LateBillsDto { OrderCount = 1, NetSales = 107, TaxAmount = 7 });
        report.Late.CancelledAfterMonthEnd.Should().BeEquivalentTo(new LateBillsDto { OrderCount = 1, NetSales = 107, TaxAmount = 7 });

        // On the first sheet of the file too, with what to do about it.
        var file = await shop.Owner.GetAsync($"/api/reports/sales.xlsx?from={Iso(lastDay)}&to={Iso(lastDay)}&lang=th");
        using var workbook = new XLWorkbook(new MemoryStream(await file.Content.ReadAsByteArrayAsync()));
        var text = string.Join("\n", workbook.Worksheets.First().CellsUsed().Select(c => c.GetString()));
        text.Should().Contain("VAT ของบิลที่ส่งหลังสิ้นเดือนที่ขาย").And.Contain("บิลที่ยกเลิกหลังสิ้นเดือนที่ขาย")
            .And.Contain("ถ้ายื่น ภ.พ.30 ของเดือนนั้นแล้ว อาจต้องยื่นเพิ่มเติม ให้ปรึกษาผู้ทำบัญชี");
    }

    [Fact]
    public async Task ASaleInTheFirstHoursOfTheDay_HasTheSameDateInItsNumberAndOnItsReceipt()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Breakfast", 20, 10);
        // 06:59 in Bangkok is still the day before in UTC.
        var soldAt = At(Today.AddDays(-1), 6, 59);

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt }, lines: new Line(item.Id, 1, 20)));

        order.OrderNumber.Should().StartWith(NumberOf(Today.AddDays(-1)));
        // The receipt prints CreatedAt on the shop's clock (ReceiptPdfTests).
        DayOf(order.CreatedAt).Should().Be(Today.AddDays(-1));
    }

    [Theory]
    [InlineData(365 * 24 * 60, true)]
    [InlineData(6, true)]
    [InlineData(4, false)]
    [InlineData(-91 * 24 * 60, true)]
    [InlineData(null, false)]
    public async Task ATimeThatCannotBeRight_IsReplacedByTheTimeOfArrival_AndKept(int? minutesFromNow, bool isKept)
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Wrong clock", 20, 10);
        DateTime? soldAt = minutesFromNow is { } minutes ? Now.AddMinutes(minutes) : null;

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt }, lines: new Line(item.Id, 1, 20)));

        order.CreatedAt.Should().BeCloseTo(Now, TimeSpan.FromMinutes(1));
        order.ReceivedAt.Should().Be(order.CreatedAt);
        if (isKept) order.DeviceSoldAt.Should().BeCloseTo(soldAt!.Value, TimeSpan.FromMilliseconds(1));
        else order.DeviceSoldAt.Should().BeNull();
    }

    // ---------- Seller, price, item, customer ----------

    [Fact]
    public async Task TheSeller_IsLookedUpInTheShop_AndIsNeverTheSenderByGuess()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Whose sale", 20, 100);
        var former = await _factory.AddUserAsync(shop.Id, $"former-{Guid.NewGuid():N}@shop.test", UserRole.Cashier, isActive: false);
        var stranger = await _factory.AddUserAsync(ApiFactory.TenantB, $"stranger-{Guid.NewGuid():N}@b.test", UserRole.Cashier);
        async Task<string?> SellerAsync(Guid? id) =>
            (await SendAsync(shop.Owner, Bill(new { soldAt = Now.AddHours(-1), soldByUserId = id }, lines: new Line(item.Id, 1, 20)))).SoldByName;

        (await SellerAsync(former.Id)).Should().Be(former.Name, "they made the sale, whether or not they still work here");
        (await SellerAsync(stranger.Id)).Should().BeNull("another shop's user is nobody here");
        (await SellerAsync(Guid.NewGuid())).Should().BeNull();
        (await SellerAsync(null)).Should().BeNull();
    }

    [Fact]
    public async Task ThePriceTheCustomerPaid_IsKept_BesideThePriceOfNow()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Went up", 25, 10);
        var same = await _factory.AddItemAsync(shop.Id, "Stayed", 10, 10);

        // A line discount above what the price of now allows would be refused at the counter.
        var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now.AddHours(-1), netAmount = 45 }, discount: 1, lines: [new Line(item.Id, 2, 20, Discount: 4), new Line(same.Id, 1, 10)]));

        order.NetAmount.Should().Be(45);
        order.TillNetAmount.Should().BeNull();
        order.Items.Select(i => (i.ItemName, i.UnitPrice, i.ListPrice)).Should().BeEquivalentTo(new[] { ("Went up", 20m, (decimal?)25m), ("Stayed", 10m, null) });
    }

    [Fact]
    public async Task AtTheCounter_TheFactsOfTheRequestAreIgnored()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Forged price", 100, 10);
        var offline = new { soldAt = Now.AddDays(-3), soldByUserId = Guid.NewGuid(), vatMode = "None", netAmount = 1 };

        // The till says it sold for 1 baht; it is not taken at its word while it can still ask.
        await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(offline, expected: 1, lines: new Line(item.Id, 1, 1))), HttpStatusCode.Conflict, ErrorCodes.SaleTotalChanged);

        var order = await SendAsync(shop.Cashier, Bill(offline, expected: 100, lines: new Line(item.Id, 1, 1)));
        order.CreatedAt.Should().BeCloseTo(Now, TimeSpan.FromMinutes(1));
        order.SoldByName.Should().Be(shop.CashierUser.Name);
        (order.ReceivedAt, order.SentByName, order.TillNetAmount).Should().Be((null, null, null));
        order.Items.Single().ListPrice.Should().BeNull();
        // Nor does a price count on a bill that does not say it was made offline.
        (await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 1, 1)))).NetAmount.Should().Be(100);
    }

    [Fact]
    public async Task AnItemClosedSince_IsRecorded_AndADeletedOneIsRefused()
    {
        var shop = await NewShopAsync();
        var closed = await _factory.AddItemAsync(shop.Id, "Closed since", 20, 10, isActive: false);
        var deleted = await _factory.AddItemAsync(shop.Id, "Deleted since", 20, 10);
        (await shop.Owner.DeleteAsync($"/api/inventory/{deleted.Id}")).EnsureSuccessStatusCode();

        (await SendAsync(shop.Cashier, Bill(new { soldAt = Now }, lines: new Line(closed.Id, 1, 20)))).NetAmount.Should().Be(20);
        await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(new { soldAt = Now }, lines: new Line(deleted.Id, 1, 20))), HttpStatusCode.NotFound, ErrorCodes.ItemNotFound);
    }

    [Fact]
    public async Task ACustomerWhoIsGone_DoesNotStopTheBill_ButGetsNoPoints()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, bahtPerPoint: 10);
        var item = await _factory.AddItemAsync(shop.Id, "For a member", 100, 100);
        var removed = await ReadAsync<CustomerDto>(await shop.Owner.PostAsJsonAsync("/api/customers", new { firstName = "Removed" }));
        (await shop.Owner.DeleteAsync($"/api/customers/{removed.Id}")).EnsureSuccessStatusCode();
        var other = await NewShopAsync();
        var foreign = await ReadAsync<CustomerDto>(await other.Owner.PostAsJsonAsync("/api/customers", new { firstName = "Foreign" }));

        foreach (var customer in new[] { removed.Id, foreign.Id, Guid.NewGuid() })
        {
            var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now }, customer: customer, lines: new Line(item.Id, 1, 100)));
            (order.CustomerMissing, order.CustomerId, order.PointsEarned).Should().Be((true, null, 0));
            (await ReadAsync<OrderDto>(await shop.Owner.GetAsync($"/api/orders/{order.Id}"))).CustomerMissing.Should().BeTrue();
        }
        (await ReadAsync<CustomerDto>(await other.Owner.GetAsync($"/api/customers/{foreign.Id}"))).LoyaltyPoints.Should().Be(0);

        // Without the facts of an offline sale it is refused, as before.
        await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, customer: Guid.NewGuid(), lines: new Line(item.Id, 1))), HttpStatusCode.NotFound, ErrorCodes.CustomerNotFound);
    }

    [Fact]
    public async Task PointsAreEarnedOnArrival_Once_AndNeverSpentOffline()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, bahtPerPoint: 25, pointValue: 1);
        var item = await _factory.AddItemAsync(shop.Id, "Earning", 335.82m, 100);
        var customer = await ReadAsync<CustomerDto>(await shop.Owner.PostAsJsonAsync("/api/customers", new { firstName = "Member" }));
        var bill = Bill(new { soldAt = Now.AddHours(-2) }, customer: customer.Id, lines: new Line(item.Id, 1, 335.82m));

        var first = await SendAsync(shop.Cashier, bill);
        first.PointsEarned.Should().Be(13);

        // Sent again, by someone else, with other facts, and after the price has changed: the same bill.
        await _factory.WithDbAsync(async db =>
        {
            (await db.InventoryItems.SingleAsync(i => i.Id == item.Id)).Price = 1;
            await db.SaveChangesAsync();
        });
        bill["offline"] = new { soldAt = Now.AddDays(-5) };
        (await SendAsync(shop.Owner, bill)).Should().BeEquivalentTo(first, SameTimes);
        (await ReadAsync<CustomerDto>(await shop.Owner.GetAsync($"/api/customers/{customer.Id}"))).LoyaltyPoints.Should().Be(13);
        (await _factory.StockOfAsync(item.Id)).Should().Be(99);

        await RefusedAsync(
            await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(new { soldAt = Now }, customer: customer.Id, points: 5, lines: new Line(item.Id, 1, 335.82m))),
            HttpStatusCode.Conflict, ErrorCodes.PointsOffline);
    }

    // ---------- VAT: what the customer paid is fixed ----------

    [Theory]
    // The settings are those of the sale: they count, whatever the till thought.
    [InlineData("Inclusive", false, "Inclusive", 100, "Inclusive", 100, 6.54)]
    [InlineData("Exclusive", false, "Exclusive", 107, "Exclusive", 107, 7)]
    // The till did not know that the shop charges VAT: it is taken out of what was paid.
    [InlineData("Inclusive", false, "None", 100, "Inclusive", 100, 6.54)]
    [InlineData("Exclusive", false, "None", 100, "Inclusive", 100, 6.54)]
    [InlineData("Exclusive", false, null, 100, "Inclusive", 100, 6.54)]
    [InlineData("Exclusive", true, null, 100, "Inclusive", 100, 6.54)]
    [InlineData("Exclusive", false, "Inclusive", 100, "Inclusive", 100, 6.54)]
    // Queued by an older app: it does not say the mode, but the customer did pay the VAT on top.
    [InlineData("Exclusive", false, null, 107, "Exclusive", 107, 7)]
    // The settings were changed after the sale: the till knew those of the sale.
    [InlineData("None", true, "Exclusive", 107, "Exclusive", 107, 7)]
    [InlineData("Inclusive", true, "Exclusive", 107, "Exclusive", 107, 7)]
    [InlineData("Inclusive", true, "None", 100, "None", 100, 0)]
    // The till added VAT, but the shop charges none: recorded without, and the difference is shown.
    [InlineData("None", false, "Exclusive", 107, "None", 100, 0)]
    public async Task TheVat_IsThatOfTheSale_AndIsNeverAddedToWhatWasPaid(string shopMode, bool savedAfterTheSale, string? tillMode, double paid, string mode, double net, double tax)
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, Enum.Parse<VatMode>(shopMode));
        var soldAt = Now.AddHours(-3);
        await SettingsSavedAtAsync(shop.Id, savedAfterTheSale ? soldAt.AddHours(1) : soldAt.AddHours(-1));
        var item = await _factory.AddItemAsync(shop.Id, "Taxed", 100, 10);

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt, vatMode = tillMode, vatRatePercent = 7, netAmount = paid }, lines: new Line(item.Id, 1, 100)));

        (order.VatMode, order.NetAmount, order.TaxAmount).Should().Be((Enum.Parse<VatMode>(mode), (decimal)net, (decimal)tax));
        order.TillNetAmount.Should().Be(paid == net ? null : (decimal)paid);
    }

    [Fact]
    public async Task TheRateOfTheSale_IsUsed_WhenItWasChangedSince()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, VatMode.Exclusive, rate: 10);
        var item = await _factory.AddItemAsync(shop.Id, "Old rate", 100, 10);

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now.AddDays(-1), vatMode = "Exclusive", vatRatePercent = 7, netAmount = 107 }, lines: new Line(item.Id, 1, 100)));

        (order.VatRatePercent, order.TaxAmount, order.NetAmount, order.TillNetAmount).Should().Be((7m, 7m, 107m, null));
    }

    [Fact]
    public async Task ASatangMoreOrLess_IsNoReasonToLoseAPaidBill()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "One satang", 100, 10);

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now, netAmount = 99.99 }, lines: new Line(item.Id, 1, 100)));

        (order.NetAmount, order.TillNetAmount).Should().Be((100m, 99.99m));
        (await ReadAsync<OrderDto>(await shop.Owner.GetAsync($"/api/orders/{order.Id}"))).TillNetAmount.Should().Be(99.99m);
    }

    [Fact]
    public async Task ABillOfNothing_IsRecorded_ByACashier_AnOwner_AndOffline()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Given away", 100, 10);

        foreach (var client in new[] { shop.Cashier, shop.Owner })
        {
            (await SendAsync(client, Bill(null, discount: 100, expected: 0, lines: new Line(item.Id, 1)))).NetAmount.Should().Be(0);
            (await SendAsync(client, Bill(new { soldAt = Now, netAmount = 0 }, discount: 100, lines: new Line(item.Id, 1, 100)))).NetAmount.Should().Be(0);
        }
    }

    // ---------- Beyond the stock ----------

    [Fact]
    public async Task GoodsSoldOffline_AreTakenBelowZero_UntilSomebodyCounts()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Sold twice", 10, 1);
        var closed = await _factory.AddItemAsync(shop.Id, "Closed and short", 10, 0, isActive: false);
        await _factory.AddItemAsync(shop.Id, "Nothing left", 10, 0);
        async Task<int> ToCountAsync() => (await ReadAsync<DashboardSummaryDto>(await shop.Owner.GetAsync("/api/dashboard/summary"))).NegativeStockCount;
        (await ToCountAsync()).Should().Be(0, "nothing left is not less than nothing");

        // An app that does not say the sale was made offline is refused, as before.
        (await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, lines: new Line(item.Id, 2))), HttpStatusCode.Conflict, ErrorCodes.InsufficientStock))
            .GetProperty("available").GetInt32().Should().Be(1);

        var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now }, lines: new Line(item.Id, 3, 10)));
        await SendAsync(shop.Cashier, Bill(new { soldAt = Now }, lines: new Line(closed.Id, 1, 10)));
        (await _factory.StockOfAsync(item.Id)).Should().Be(-2);
        (await ToCountAsync()).Should().Be(2, "a closed item has to be counted too");

        var negative = await ReadAsync<PageDto<InventoryItemDto>>(await shop.Owner.GetAsync("/api/inventory?negativeStock=true&page=1"));
        negative.Items.Select(i => i.Name).Should().BeEquivalentTo("Sold twice", "Closed and short");
        (await ReadAsync<List<InventoryItemDto>>(await shop.Owner.GetAsync("/api/inventory?negativeStock=true&isActive=true"))).Should().ContainSingle();

        // At the counter there is nothing left, not less than nothing.
        (await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, expected: 10, lines: new Line(item.Id, 1))), HttpStatusCode.Conflict, ErrorCodes.InsufficientStock))
            .GetProperty("available").GetInt32().Should().Be(0);

        // Another price leaves the stock alone; nobody can enter less than nothing.
        (await shop.Owner.PutAsJsonAsync($"/api/inventory/{item.Id}", new { price = 12 })).EnsureSuccessStatusCode();
        (await _factory.StockOfAsync(item.Id)).Should().Be(-2);
        await RefusedAsync(await shop.Owner.PutAsJsonAsync($"/api/inventory/{item.Id}", new { quantity = -1 }), HttpStatusCode.BadRequest, ErrorCodes.QuantityNegative);

        // Cancelling gives back what the bill took.
        (await shop.Owner.PostAsync($"/api/orders/{order.Id}/cancel", null)).EnsureSuccessStatusCode();
        (await _factory.StockOfAsync(item.Id)).Should().Be(1);

        // What was counted is what there is.
        (await shop.Owner.PutAsJsonAsync($"/api/inventory/{closed.Id}", new { quantity = 10 })).EnsureSuccessStatusCode();
        (await _factory.StockOfAsync(closed.Id)).Should().Be(10);
        (await ToCountAsync()).Should().Be(0);
    }

    // ---------- Bills thrown away ----------

    private static Dictionary<string, object?> Discard(Guid clientOrderId, string? reason = "Entered by hand", Guid? seller = null) => new()
    {
        ["clientOrderId"] = clientOrderId,
        ["soldAt"] = new DateTime(2026, 12, 1, 10, 30, 0, DateTimeKind.Utc),
        ["soldByUserId"] = seller,
        ["paymentMethod"] = "QRCode",
        ["discountAmount"] = 5,
        ["total"] = 70,
        ["items"] = new[] { new { name = "ชาเย็น", quantity = 3, unitPrice = 25, discount = 0 } },
        ["refusalCode"] = "item_not_found",
        ["reason"] = reason
    };

    [Fact]
    public async Task ABillThrownAway_IsKeptOnRecord_Once_WithWhoWhatAndWhy()
    {
        var shop = await NewShopAsync();
        var id = Guid.NewGuid();

        var record = await ReadAsync<DiscardedSaleDto>(await shop.Owner.PostAsJsonAsync("/api/orders/discarded", Discard(id, "  Entered by hand ", shop.CashierUser.Id)));
        // The answer was lost on the way: the app asks again. The first reason stays.
        (await ReadAsync<DiscardedSaleDto>(await shop.Owner.PostAsJsonAsync("/api/orders/discarded", Discard(id, "Again")))).Should().BeEquivalentTo(record, SameTimes);

        (record.ClientOrderId, record.Total, record.DiscountAmount, record.PaymentMethod).Should().Be((id, 70m, 5m, PaymentMethod.QRCode));
        (record.Reason, record.RefusalCode, record.SoldByName).Should().Be(("Entered by hand", "item_not_found", shop.CashierUser.Name));
        record.DiscardedByName.Should().StartWith("owner-");
        record.DiscardedAt.Should().BeCloseTo(Now, TimeSpan.FromMinutes(1));
        record.SoldAt.Should().Be(new DateTime(2026, 12, 1, 10, 30, 0, DateTimeKind.Utc));
        record.Items.Should().ContainSingle().Which.Should().BeEquivalentTo(new { Name = "ชาเย็น", Quantity = 3, UnitPrice = 25m, Discount = 0m });

        var page = await ReadAsync<PageDto<DiscardedSaleDto>>(await shop.Owner.GetAsync("/api/orders/discarded"));
        page.Total.Should().Be(1);
        page.Items.Should().ContainSingle().Which.Should().BeEquivalentTo(record, SameTimes);

        // And in the change history, like everything else a manager did.
        var history = await ReadAsync<AuditLogPageDto>(await shop.Owner.GetAsync("/api/audit-logs?entityType=OfflineSale"));
        var entry = history.Items.Should().ContainSingle().Which;
        (entry.Action, entry.EntityId, entry.EntityLabel).Should().Be((AuditAction.Deleted, id, "2026-12-01 17:30 · 70.00"));
        entry.Changes.GetProperty("total").GetProperty("old").GetDecimal().Should().Be(70);
        entry.Changes.GetProperty("total").GetProperty("new").ValueKind.Should().Be(JsonValueKind.Null);
        entry.Changes.GetProperty("paymentMethod").GetProperty("old").GetString().Should().Be("QRCode");
        entry.Changes.GetProperty("reason").GetProperty("new").GetString().Should().Be("Entered by hand");

        // A copy of it that comes back from a backup is not sold a second time...
        var item = await _factory.AddItemAsync(shop.Id, "From a backup", 25, 10);
        var values = await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(new { soldAt = Now }, id: id, lines: new Line(item.Id, 3, 25))), HttpStatusCode.Conflict, ErrorCodes.SaleDiscarded);
        values.GetProperty("name").GetString().Should().StartWith("owner-");
        values.GetProperty("time").GetDateTime().Should().BeCloseTo(Now, TimeSpan.FromMinutes(1));
        // ...nor from an app that does not know the facts of an offline sale.
        await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, id: id, lines: new Line(item.Id, 3))), HttpStatusCode.Conflict, ErrorCodes.SaleDiscarded);
        (await _factory.StockOfAsync(item.Id)).Should().Be(10);
    }

    [Fact]
    public async Task ABillThatIsASaleAlready_IsNotThrownAway()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Recorded", 25, 10);
        var id = Guid.NewGuid();
        var order = await SendAsync(shop.Cashier, Bill(new { soldAt = Now }, id: id, lines: new Line(item.Id, 1, 25)));

        var values = await RefusedAsync(await shop.Owner.PostAsJsonAsync("/api/orders/discarded", Discard(id)), HttpStatusCode.Conflict, ErrorCodes.SaleAlreadyRecorded);

        values.GetProperty("number").GetString().Should().Be(order.OrderNumber);
        (await ReadAsync<PageDto<DiscardedSaleDto>>(await shop.Owner.GetAsync("/api/orders/discarded"))).Total.Should().Be(0);
    }

    [Fact]
    public async Task OnlyManagers_ThrowBillsAway_WithAReason_InTheirOwnShop()
    {
        var shop = await NewShopAsync();
        var viewer = await _factory.AddUserAsync(shop.Id, $"viewer-{Guid.NewGuid():N}@shop.test", UserRole.Viewer);
        var id = Guid.NewGuid();
        foreach (var client in new[] { shop.Cashier, await _factory.SignInAsync(viewer.Email, shop.Id) })
        {
            (await client.PostAsJsonAsync("/api/orders/discarded", Discard(id))).StatusCode.Should().Be(HttpStatusCode.Forbidden);
            (await client.GetAsync("/api/orders/discarded")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        }
        foreach (var reason in new[] { null, "", "   ", new string('x', 201) })
            (await shop.Owner.PostAsJsonAsync("/api/orders/discarded", Discard(id, reason))).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var noItems = Discard(id);
        noItems["items"] = Array.Empty<object>();
        (await shop.Owner.PostAsJsonAsync("/api/orders/discarded", noItems)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var noId = Discard(id);
        noId.Remove("clientOrderId");
        (await shop.Owner.PostAsJsonAsync("/api/orders/discarded", noId)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await ReadAsync<PageDto<DiscardedSaleDto>>(await shop.Owner.GetAsync("/api/orders/discarded"))).Total.Should().Be(0);

        // What one shop throws away is nobody else's: neither to see, nor in the way of the same id.
        (await shop.Owner.PostAsJsonAsync("/api/orders/discarded", Discard(id))).EnsureSuccessStatusCode();
        var other = await NewShopAsync();
        (await ReadAsync<PageDto<DiscardedSaleDto>>(await other.Owner.GetAsync("/api/orders/discarded"))).Items.Should().BeEmpty();
        var item = await _factory.AddItemAsync(other.Id, "Another shop", 25, 10);
        (await SendAsync(other.Cashier, Bill(new { soldAt = Now }, id: id, lines: new Line(item.Id, 1, 25)))).NetAmount.Should().Be(25);
    }

    // ---------- The cashiers' discount limit ----------

    [Fact]
    public async Task ACashier_StaysWithinTheLimit_AndAManagerNeedNot()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, maxDiscount: 10);
        var item = await _factory.AddItemAsync(shop.Id, "Discounted", 500, 100);

        (await SendAsync(shop.Cashier, Bill(null, discount: 40, expected: 900, lines: new Line(item.Id, 2, Discount: 60)))).NetAmount.Should().Be(900, "100.00 on 1,000 is 10 percent");

        foreach (var expected in new decimal?[] { 899, null })
        {
            // Also an app from before the limit: a newer one would not have let them.
            var values = await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, discount: 41, expected: expected, lines: new Line(item.Id, 2, Discount: 60))), HttpStatusCode.Conflict, ErrorCodes.DiscountOverLimit);
            (values.GetProperty("discount").GetDecimal(), values.GetProperty("percent").GetDecimal(), values.GetProperty("max").GetDecimal()).Should().Be((101m, 10m, 100m));
        }
        (await _factory.StockOfAsync(item.Id)).Should().Be(98);

        (await SendAsync(shop.Owner, Bill(null, discount: 500, expected: 500, lines: new Line(item.Id, 2)))).NetAmount.Should().Be(500);

        // 0 = no discounts at all, and a sale without one goes on.
        await SetAsync(shop.Owner, maxDiscount: 0);
        await RefusedAsync(await shop.Cashier.PostAsJsonAsync("/api/orders", Bill(null, discount: 0.01m, lines: new Line(item.Id, 1))), HttpStatusCode.Conflict, ErrorCodes.DiscountOverLimit);
        (await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 1)))).NetAmount.Should().Be(500);
    }

    [Fact]
    public async Task PointsAreNotADiscountOfTheCashier()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, bahtPerPoint: 10, pointValue: 1, maxDiscount: 10);
        var item = await _factory.AddItemAsync(shop.Id, "With points", 100, 10);
        var customer = await ReadAsync<CustomerDto>(await shop.Owner.PostAsJsonAsync("/api/customers", new { firstName = "Member" }));
        (await shop.Owner.PostAsJsonAsync($"/api/customers/{customer.Id}/loyalty/earn", new { points = 50, description = "start" })).EnsureSuccessStatusCode();

        (await SendAsync(shop.Cashier, Bill(null, discount: 10, customer: customer.Id, points: 50, expected: 40, lines: new Line(item.Id, 1)))).NetAmount.Should().Be(40);
    }

    [Fact]
    public async Task ABillOverTheLimit_MadeOffline_IsRecordedAndFlagged()
    {
        var shop = await NewShopAsync();
        await SetAsync(shop.Owner, maxDiscount: 10);
        var owner = (await ReadAsync<List<UserListEntry>>(await shop.Owner.GetAsync("/api/users"))).Single(u => u.Role == "Owner");
        var item = await _factory.AddItemAsync(shop.Id, "Too generous", 100, 100);
        async Task<decimal?> FlagAsync(Guid? seller, decimal discount) =>
            (await SendAsync(shop.Owner, Bill(new { soldAt = Now, soldByUserId = seller }, discount: discount, lines: new Line(item.Id, 1, 100)))).OverDiscountLimitPercent;

        (await FlagAsync(shop.CashierUser.Id, 20)).Should().Be(10);
        (await FlagAsync(null, 20)).Should().Be(10, "nobody knows that it was a manager");
        (await FlagAsync(owner.Id, 20)).Should().BeNull();
        (await FlagAsync(shop.CashierUser.Id, 10)).Should().BeNull();
    }

    private sealed record UserListEntry(Guid Id, string Role);

    [Fact]
    public async Task TheNewSettings_StartOpen_AndAreKept_WhenAnOlderAppSavesTheRest()
    {
        var shop = await NewShopAsync();
        async Task<(decimal?, bool?)> NowAsync()
        {
            var settings = await ReadAsync<ShopSettingsDto>(await shop.Cashier.GetAsync("/api/shop-settings"));
            return (settings.CashierMaxDiscountPercent, settings.CashierSeesOwnSales);
        }

        (await NowAsync()).Should().Be((100m, true), "a shop that has saved nothing");
        await SetAsync(shop.Owner);
        (await NowAsync()).Should().Be((100m, true), "a shop that has never heard of them");
        await SetAsync(shop.Owner, maxDiscount: 12.5m, ownSales: false);
        await SetAsync(shop.Owner, VatMode.Inclusive);
        (await NowAsync()).Should().Be((12.5m, false));

        // 0 and "no" are answers, also in the first save of a shop.
        var fresh = await NewShopAsync();
        await SetAsync(fresh.Owner, maxDiscount: 0, ownSales: false);
        var first = await ReadAsync<ShopSettingsDto>(await fresh.Owner.GetAsync("/api/shop-settings"));
        (first.CashierMaxDiscountPercent, first.CashierSeesOwnSales).Should().Be((0m, false));

        foreach (var wrong in new[] { -1, 101 })
            (await shop.Owner.PutAsJsonAsync("/api/shop-settings", new { shopName = "S", vatMode = "None", vatRatePercent = 7, cashierMaxDiscountPercent = wrong })).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task TheReport_SaysHowMuchEachEmployeeTookOff()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Reduced", 100, 100);
        await SendAsync(shop.Cashier, Bill(null, discount: 5, lines: [new Line(item.Id, 1, Discount: 10), new Line(item.Id, 1, Discount: 2)]));
        await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 1, Discount: 3)));
        await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 1)));
        await SendAsync(shop.Owner, Bill(null, discount: 50, lines: new Line(item.Id, 1)));
        await SendAsync(shop.Owner, Bill(new { soldAt = Now.AddMinutes(-1) }, discount: 7, lines: new Line(item.Id, 1, 100)));
        var cancelled = await SendAsync(shop.Cashier, Bill(null, discount: 90, lines: new Line(item.Id, 1)));
        (await shop.Owner.PostAsync($"/api/orders/{cancelled.Id}/cancel", null)).EnsureSuccessStatusCode();
        var from = Today.AddDays(-1); // the minute above may be before midnight

        var report = await ReportAsync(shop.Owner, from, Today);

        report.ByCashier.Select(c => (c.Name, c.Discounts, c.DiscountedOrderCount)).Should().BeEquivalentTo(new[]
        {
            (shop.CashierUser.Name, 20m, 2),
            (shop.CashierUser.Name.Replace("cashier-", "owner-"), 50m, 1),
            ((string?)null, 7m, 1)
        });
        report.ByCashier.Sum(c => c.Discounts).Should().Be(report.Totals.Discounts);

        var file = await shop.Owner.GetAsync($"/api/reports/sales.xlsx?from={Iso(from)}&to={Iso(Today)}&lang=th");
        using var workbook = new XLWorkbook(new MemoryStream(await file.Content.ReadAsByteArrayAsync()));
        var sheet = workbook.Worksheet("ตามพนักงาน");
        sheet.Row(1).CellsUsed().Select(c => c.GetString()).Should().Equal("พนักงาน", "จำนวนบิล", "ยอดขายสุทธิ", "ส่วนลดที่ให้ (ไม่รวมแต้ม)", "จำนวนบิลที่ให้ส่วนลด");
        var row = sheet.RowsUsed().Single(r => r.Cell(1).GetString() == shop.CashierUser.Name);
        (row.Cell(4).GetValue<decimal>(), row.Cell(5).GetValue<int>()).Should().Be((20m, 2));
    }

    // ---------- A cashier's own sales of the day ----------

    [Fact]
    public async Task EachSeller_SeesTheirOwnDay()
    {
        var shop = await NewShopAsync();
        var item = await _factory.AddItemAsync(shop.Id, "Sold today", 10, 1000);
        var second = await _factory.AddUserAsync(shop.Id, $"second-{Guid.NewGuid():N}@shop.test", UserRole.Cashier);
        var secondClient = await _factory.SignInAsync(second.Email, shop.Id);
        await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 1)));
        var qr = Bill(null, lines: new Line(item.Id, 4));
        qr["paymentMethod"] = "QRCode";
        await SendAsync(shop.Cashier, qr);
        await SendAsync(secondClient, Bill(null, lines: new Line(item.Id, 7)));
        // Sent by a colleague, sold by this one; and one of yesterday that arrives today.
        var soldAt = At(Today, 0, 0);
        await SendAsync(secondClient, Bill(new { soldAt, soldByUserId = shop.CashierUser.Id }, lines: new Line(item.Id, 2, 10)));
        await SendAsync(shop.Cashier, Bill(new { soldAt = soldAt.AddMinutes(-1), soldByUserId = shop.CashierUser.Id }, lines: new Line(item.Id, 100, 10)));
        var cancelled = await SendAsync(shop.Cashier, Bill(null, lines: new Line(item.Id, 50)));
        (await shop.Owner.PostAsync($"/api/orders/{cancelled.Id}/cancel", null)).EnsureSuccessStatusCode();

        var response = await shop.Cashier.GetAsync("/api/orders/mine");
        var body = await response.Content.ReadAsStringAsync();
        var mine = await ReadAsync<OwnSalesDto>(response);

        mine.Date.Should().Be(Iso(Today));
        (mine.OrderCount, mine.NetSales, mine.CancelledCount).Should().Be((3, 70m, 1));
        mine.ByPaymentMethod.Select(p => (p.PaymentMethod, p.OrderCount, p.NetSales)).Should().Equal((PaymentMethod.QRCode, 1, 40m), (PaymentMethod.Cash, 2, 30m));
        mine.ByPaymentMethod.Sum(p => p.NetSales).Should().Be(mine.NetSales);
        mine.Orders.Should().HaveCount(4).And.BeInDescendingOrder(o => o.CreatedAt);
        mine.Orders.Single(o => o.Status == OrderStatus.Cancelled).NetAmount.Should().Be(500);
        body.Should().NotContain("ost\"", "costs are not a cashier's to see").And.NotContain("customer");

        var other = await ReadAsync<OwnSalesDto>(await secondClient.GetAsync("/api/orders/mine"));
        (other.OrderCount, other.NetSales).Should().Be((1, 70m));
        (await ReadAsync<OwnSalesDto>(await shop.Owner.GetAsync("/api/orders/mine"))).OrderCount.Should().Be(0);
    }

    [Fact]
    public async Task TheLatestHundredBills_AreListed_AndAllOfThemCounted()
    {
        var shop = await NewShopAsync();
        var start = At(Today, 0, 0);
        await _factory.WithDbAsync(async db =>
        {
            for (var i = 0; i < 103; i++)
                db.Orders.Add(new Order
                {
                    Id = Guid.NewGuid(), TenantId = shop.Id, OrderNumber = $"MANY-{Guid.NewGuid():N}", SoldByUserId = shop.CashierUser.Id,
                    NetAmount = 1, Status = OrderStatus.Completed, CreatedAt = start.AddSeconds(i)
                });
            await db.SaveChangesAsync();
        });

        var mine = await ReadAsync<OwnSalesDto>(await shop.Cashier.GetAsync("/api/orders/mine"));

        (mine.OrderCount, mine.NetSales, mine.Orders.Count).Should().Be((103, 103m, 100));
        mine.Orders[0].CreatedAt.Should().Be(start.AddSeconds(102));
    }

    [Fact]
    public async Task OwnSales_CanBeSwitchedOffForCashiers_AndAreNotForViewers()
    {
        var shop = await NewShopAsync();
        var viewer = await _factory.AddUserAsync(shop.Id, $"viewer-{Guid.NewGuid():N}@shop.test", UserRole.Viewer);
        (await (await _factory.SignInAsync(viewer.Email, shop.Id)).GetAsync("/api/orders/mine")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await shop.Cashier.GetAsync("/api/orders/mine")).StatusCode.Should().Be(HttpStatusCode.OK);

        await SetAsync(shop.Owner, ownSales: false);

        await RefusedAsync(await shop.Cashier.GetAsync("/api/orders/mine"), HttpStatusCode.Forbidden, ErrorCodes.OwnSalesHidden);
        (await shop.Owner.GetAsync("/api/orders/mine")).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}

/// <summary>The same on real PostgreSQL: the columns of the migration, their defaults, and the SQL of the reports.</summary>
[Trait("Category", "Postgres")]
public class OfflineSalePostgresTests : OfflineSaleApiTests, IClassFixture<PostgresApiFactory>
{
    public OfflineSalePostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}
