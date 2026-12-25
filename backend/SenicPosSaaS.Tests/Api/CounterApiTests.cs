using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Customer;
using SenicPosSaaS.Application.DTOs.InventoryItem;
using SenicPosSaaS.Application.DTOs.Order;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// What protects the people at the counter: a sale is not recorded at an amount the customer was
/// not told, a cancelled bill says why, the shop's costs stay with those who may see them, and a
/// member is found by a phone number however it was typed.
/// </summary>
public class CounterApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public CounterApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        response.IsSuccessStatusCode.Should().BeTrue($"the response was {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>(ApiFactory.Json))!;
    }

    private static async Task<JsonElement> ConflictAsync(HttpResponseMessage response, string code)
    {
        response.StatusCode.Should().Be(HttpStatusCode.Conflict, await response.Content.ReadAsStringAsync());
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        problem.GetProperty("code").GetString().Should().Be(code);
        return problem.GetProperty("params");
    }

    /// <summary>A sale as the app sends it; a null amount leaves the field out, as an older app does.</summary>
    private static Dictionary<string, object?> Sale(Guid itemId, int quantity, decimal? expected, Guid? clientOrderId = null, Guid? customerId = null, int points = 0, decimal discount = 0)
    {
        var sale = new Dictionary<string, object?>
        {
            ["paymentMethod"] = "Cash",
            ["discountAmount"] = discount,
            ["clientOrderId"] = clientOrderId,
            ["customerId"] = customerId,
            ["pointsRedeemed"] = points,
            ["items"] = new[] { new { inventoryItemId = itemId, quantity, discount = 0 } }
        };
        if (expected.HasValue) sale["expectedNetAmount"] = expected;
        return sale;
    }

    private Task ChangeItemAsync(Guid id, Action<InventoryItem> change) => _factory.WithDbAsync(async db =>
    {
        change(await db.InventoryItems.SingleAsync(i => i.Id == id));
        await db.SaveChangesAsync();
    });

    private async Task<int> BillsWithAsync(Guid itemId)
    {
        var count = 0;
        await _factory.WithDbAsync(async db => count = await db.OrderItems.CountAsync(i => i.InventoryItemId == itemId));
        return count;
    }

    // ---------- The amount the cashier saw ----------

    [Fact]
    public async Task ASaleAtTheAmountTheCashierSaw_IsRecorded()
    {
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, "As shown", 19.99m, 10);
        var cashier = await _factory.SignInAsync("cashier@a.test");

        var order = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 3, 59.97m)));

        order.NetAmount.Should().Be(59.97m);
        (await _factory.StockOfAsync(item.Id)).Should().Be(7);
        // A browser adds up in binary: what it sends can be off by far less than a satang.
        var body = "{\"paymentMethod\":\"Cash\",\"expectedNetAmount\":59.970000000000006,\"items\":[{\"inventoryItemId\":\"" + item.Id + "\",\"quantity\":3}]}";
        (await cashier.PostAsync("/api/orders", new StringContent(body, Encoding.UTF8, "application/json"))).StatusCode.Should().Be(HttpStatusCode.Created);
    }

    [Fact]
    public async Task APriceThatChanged_SavesNothing_AndAnswersWithTheNewAmounts()
    {
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, "Went up", 20, 10);
        var cashier = await _factory.SignInAsync("cashier@a.test");
        var clientOrderId = Guid.NewGuid();
        await ChangeItemAsync(item.Id, i => i.Price = 25);

        var values = await ConflictAsync(
            await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, 35, clientOrderId, discount: 5)), ErrorCodes.SaleTotalChanged);

        values.GetProperty("expected").GetDecimal().Should().Be(35);
        values.GetProperty("netAmount").GetDecimal().Should().Be(45);
        values.GetProperty("totalAmount").GetDecimal().Should().Be(50);
        values.GetProperty("discountAmount").GetDecimal().Should().Be(5);
        values.GetProperty("pointsDiscount").GetDecimal().Should().Be(0);
        values.GetProperty("taxAmount").GetDecimal().Should().Be(0);
        (await _factory.StockOfAsync(item.Id)).Should().Be(10);
        (await BillsWithAsync(item.Id)).Should().Be(0);

        // Confirmed at the new amount, the same sale goes through once.
        var order = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, 45, clientOrderId, discount: 5)));
        order.NetAmount.Should().Be(45);
        (await _factory.StockOfAsync(item.Id)).Should().Be(8);
    }

    [Fact]
    public async Task ARefusedAmount_LeavesTheCustomersPointsAlone()
    {
        var owner = await _factory.SignInAsync("owner@b.test");
        (await owner.PutAsJsonAsync("/api/shop-settings", new { shopName = "B", vatMode = "None", vatRatePercent = 7, bahtPerPoint = 10, pointValueBaht = 1 })).EnsureSuccessStatusCode();
        var item = await _factory.AddItemAsync(ApiFactory.TenantB, "With points", 100, 10);
        var customer = await ReadAsync<CustomerDto>(await owner.PostAsJsonAsync("/api/customers", new { firstName = "Points" }));
        await ReadAsync<CustomerDto>(await owner.PostAsJsonAsync($"/api/customers/{customer.Id}/loyalty/earn", new { points = 50, description = "start" }));

        var values = await ConflictAsync(
            await owner.PostAsJsonAsync("/api/orders", Sale(item.Id, 1, 99, customerId: customer.Id, points: 30)), ErrorCodes.SaleTotalChanged);

        values.GetProperty("netAmount").GetDecimal().Should().Be(70);
        values.GetProperty("pointsDiscount").GetDecimal().Should().Be(30);
        (await ReadAsync<CustomerDto>(await owner.GetAsync($"/api/customers/{customer.Id}"))).LoyaltyPoints.Should().Be(50);
        (await ReadAsync<List<LoyaltyTransactionDto>>(await owner.GetAsync($"/api/customers/{customer.Id}/loyalty"))).Should().ContainSingle();
    }

    [Fact]
    public async Task AnItemClosedForSale_IsRefusedAtTheCounter_AndNothingIsSaved()
    {
        var open = await _factory.AddItemAsync(ApiFactory.TenantA, "Still sold", 10, 10);
        var closed = await _factory.AddItemAsync(ApiFactory.TenantA, "No longer sold", 10, 10, isActive: false);
        var cashier = await _factory.SignInAsync("cashier@a.test");

        var values = await ConflictAsync(await cashier.PostAsJsonAsync("/api/orders", new
        {
            paymentMethod = "Cash",
            expectedNetAmount = 20,
            items = new[] { new { inventoryItemId = open.Id, quantity = 1 }, new { inventoryItemId = closed.Id, quantity = 1 } }
        }), ErrorCodes.ItemNotForSale);

        values.GetProperty("name").GetString().Should().Be("No longer sold");
        (await _factory.StockOfAsync(open.Id)).Should().Be(10);
        (await _factory.StockOfAsync(closed.Id)).Should().Be(10);
    }

    [Fact]
    public async Task ABillSentWithoutTheAmount_IsRecordedAsBefore_EvenAtAnotherPriceOrOfAClosedItem()
    {
        // Made offline: the customer paid and left, so there is nobody to ask again.
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, "Sold offline", 20, 10);
        var cashier = await _factory.SignInAsync("cashier@a.test");
        await ChangeItemAsync(item.Id, i => { i.Price = 25; i.IsActive = false; });

        var order = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, null, Guid.NewGuid())));

        order.NetAmount.Should().Be(50);
        (await _factory.StockOfAsync(item.Id)).Should().Be(8);
    }

    [Fact]
    public async Task ABillAlreadyRecorded_IsReturned_WhateverHasChangedSince()
    {
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, "Answer was lost", 20, 10);
        var cashier = await _factory.SignInAsync("cashier@a.test");
        var clientOrderId = Guid.NewGuid();
        var first = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, 40, clientOrderId)));
        await ChangeItemAsync(item.Id, i => { i.Price = 25; i.IsActive = false; });

        var again = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, 40, clientOrderId)));
        var fromTheQueue = await ReadAsync<OrderDto>(await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 2, null, clientOrderId)));

        again.Should().BeEquivalentTo(first, o => o.Using<DateTime>(c => c.Subject.Should().BeCloseTo(c.Expectation, TimeSpan.FromMilliseconds(1))).WhenTypeIs<DateTime>());
        fromTheQueue.Id.Should().Be(first.Id);
        (await _factory.StockOfAsync(item.Id)).Should().Be(8);
    }

    [Fact]
    public async Task AnotherShopsItem_IsNotFound_NotDescribed()
    {
        // The checks must not tell one shop the name, price or state of another shop's item.
        var theirs = await _factory.AddItemAsync(ApiFactory.TenantB, "Secret of B", 77, 10, isActive: false);
        var cashier = await _factory.SignInAsync("cashier@a.test");

        var response = await cashier.PostAsJsonAsync("/api/orders", Sale(theirs.Id, 1, 1));

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await response.Content.ReadAsStringAsync()).Should().NotContain("Secret of B").And.NotContain("77.00");
        (await _factory.StockOfAsync(theirs.Id)).Should().Be(10);
    }

    // ---------- Why a bill was cancelled ----------

    private async Task<OrderDto> SoldAsync(HttpClient seller, string name)
    {
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, name, 10, 10);
        return await ReadAsync<OrderDto>(await seller.PostAsJsonAsync("/api/orders", Sale(item.Id, 1, null)));
    }

    private static async Task<OrderDto> BillAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<OrderDto>($"/api/orders/{id}", ApiFactory.Json))!;

    [Fact]
    public async Task TheReasonForCancelling_IsKeptWithTheBill_InTheListAndInTheHistory()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SoldAsync(owner, "Wrong bill");
        order.CancelReason.Should().BeNull();

        (await owner.PostAsJsonAsync($"/api/orders/{order.Id}/cancel", new { reason = "  คิดเงินผิด \n" })).StatusCode.Should().Be(HttpStatusCode.OK);

        var bill = await BillAsync(owner, order.Id);
        bill.Status.Should().Be(OrderStatus.Cancelled);
        bill.CancelReason.Should().Be("คิดเงินผิด");
        (await ReadAsync<OrderPageDto>(await owner.GetAsync("/api/orders?page=1&pageSize=200"))).Items.Single(o => o.Id == order.Id).CancelReason.Should().Be("คิดเงินผิด");
        var history = await owner.GetFromJsonAsync<JsonElement>($"/api/audit-logs?entityType=Order&entityId={order.Id}");
        history.GetProperty("items")[0].GetProperty("changes").GetProperty("cancelReason").GetProperty("new").GetString().Should().Be("คิดเงินผิด");

        // Cancelling again changes nothing, the reason included.
        (await owner.PostAsJsonAsync($"/api/orders/{order.Id}/cancel", new { reason = "another" })).StatusCode.Should().Be(HttpStatusCode.OK);
        (await BillAsync(owner, order.Id)).CancelReason.Should().Be("คิดเงินผิด");
    }

    [Fact]
    public async Task AnAppThatSendsNoReason_StillCancels_AndTheReasonIsNull()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        HttpContent?[] bodies =
        [
            null, // what the app sent before
            new StringContent("", Encoding.UTF8, "application/json"),
            new StringContent("{}", Encoding.UTF8, "application/json"),
            new StringContent("{\"reason\":null}", Encoding.UTF8, "application/json"),
            new StringContent("{\"reason\":\"   \"}", Encoding.UTF8, "application/json"),
        ];
        foreach (var body in bodies)
        {
            var order = await SoldAsync(owner, "No reason");
            var response = await owner.PostAsync($"/api/orders/{order.Id}/cancel", body);
            response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
            var bill = await BillAsync(owner, order.Id);
            bill.Status.Should().Be(OrderStatus.Cancelled);
            bill.CancelReason.Should().BeNull();
        }
    }

    [Fact]
    public async Task AReasonThatIsTooLong_IsRefused_AndTheBillStays()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SoldAsync(owner, "Long reason");

        (await owner.PostAsJsonAsync($"/api/orders/{order.Id}/cancel", new { reason = new string('ก', 201) })).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await BillAsync(owner, order.Id)).Status.Should().Be(OrderStatus.Completed);

        // Spaces around it do not count.
        (await owner.PostAsJsonAsync($"/api/orders/{order.Id}/cancel", new { reason = $"  {new string('ก', 200)}  " })).StatusCode.Should().Be(HttpStatusCode.OK);
        (await BillAsync(owner, order.Id)).CancelReason.Should().HaveLength(200);
    }

    [Fact]
    public async Task ABill_IsCancelledWithAReason_OnlyByAManagerOfItsShop()
    {
        var owner = await _factory.SignInAsync("owner@a.test");
        var order = await SoldAsync(owner, "Guarded bill");
        var body = new { reason = "not mine" };

        (await (await _factory.SignInAsync("owner@b.test")).PostAsJsonAsync($"/api/orders/{order.Id}/cancel", body)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await (await _factory.SignInAsync("cashier@a.test")).PostAsJsonAsync($"/api/orders/{order.Id}/cancel", body)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await (await _factory.SignInAsync("viewer@a.test")).PostAsJsonAsync($"/api/orders/{order.Id}/cancel", body)).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        var bill = await BillAsync(owner, order.Id);
        (bill.Status, bill.CancelReason).Should().Be((OrderStatus.Completed, null));
    }

    // ---------- Who sees what an item costs ----------

    [Theory]
    [InlineData(UserRole.Admin, true)]
    [InlineData(UserRole.Owner, true)]
    [InlineData(UserRole.Viewer, true)]
    [InlineData(UserRole.Cashier, false)]
    public async Task TheCostOfAnItem_IsSentToTheRolesThatMaySeeIt_AndToNoOther(UserRole role, bool seesIt)
    {
        var email = $"{role}-cost-{Guid.NewGuid():N}@a.test".ToLowerInvariant();
        await _factory.AddUserAsync(ApiFactory.TenantA, email, role);
        var barcode = $"C{Guid.NewGuid():N}"[..13];
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, $"Priced {barcode}", 15.54m, 10, barcode: barcode);
        var client = await _factory.SignInAsync(email);

        async Task<JsonElement> GetAsync(string path) => await client.GetFromJsonAsync<JsonElement>(path);
        JsonElement[] answers =
        [
            await GetAsync($"/api/inventory/{item.Id}"),
            await GetAsync($"/api/inventory/barcode/{barcode}"),
            (await GetAsync($"/api/inventory?search={barcode}"))[0],
            // How the till fills the copy it works from offline.
            (await GetAsync($"/api/inventory?search={barcode}&page=1&pageSize=200")).GetProperty("items")[0],
        ];

        foreach (var answer in answers)
        {
            answer.GetProperty("price").GetDecimal().Should().Be(15.54m);
            answer.TryGetProperty("cost", out var cost).Should().Be(seesIt, "left out, not sent as zero or null");
            if (seesIt) cost.GetDecimal().Should().Be(7.77m);
        }
    }

    [Fact]
    public async Task NoEndpointACashierCanRead_MentionsACost()
    {
        // Every GET of the API, also those added later, asked as a cashier about an item whose
        // cost is a number that appears nowhere else.
        var item = await _factory.AddItemAsync(ApiFactory.TenantA, "Swept", 24691.36m, 1000, minimumStock: 2000, barcode: $"S{Guid.NewGuid():N}"[..13]);
        const string cost = "12345.68";
        var cashier = await _factory.SignInAsync("cashier@a.test");
        var customer = await ReadAsync<CustomerDto>(await cashier.PostAsJsonAsync("/api/customers", new { firstName = "Swept" }));
        var sold = await cashier.PostAsJsonAsync("/api/orders", Sale(item.Id, 1, null, customerId: customer.Id));
        (await sold.Content.ReadAsStringAsync()).Should().NotContain(cost).And.NotContainEquivalentOf("\"cost\"");
        var order = await ReadAsync<OrderDto>(sold);

        var routes = _factory.Services.GetServices<EndpointDataSource>().SelectMany(s => s.Endpoints).OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods.Contains("GET") == true)
            .Select(e => e.RoutePattern.RawText!.TrimStart('/'))
            .Where(route => route.StartsWith("api/"))
            .Distinct().ToList();
        var answered = new List<string>();
        foreach (var route in routes)
        {
            var id = route.StartsWith("api/orders", StringComparison.OrdinalIgnoreCase) ? order.Id
                : route.StartsWith("api/customers", StringComparison.OrdinalIgnoreCase) ? customer.Id
                : item.Id;
            var path = route.Replace("{id:guid}", id.ToString()).Replace("{barcode}", item.Barcode)
                .Replace("{tenantId:guid}", ApiFactory.TenantA.ToString()).Replace("{name}", "x.jpg");
            path.Should().NotContain("{", "the test must know how to fill in every route");
            foreach (var query in new[] { "", "?page=1&pageSize=200" })
            {
                var response = await cashier.GetAsync($"/{path}{query}");
                var body = await response.Content.ReadAsStringAsync();
                body.Should().NotContain(cost, route).And.NotContainEquivalentOf("\"cost", route).And.NotContainEquivalentOf("profit", route);
                if (response.IsSuccessStatusCode) answered.Add(route.ToLowerInvariant());
            }
        }

        answered.Should().Contain(["api/inventory", "api/inventory/{id:guid}", "api/inventory/barcode/{barcode}", "api/orders/{id:guid}", "api/orders/{id:guid}/receipt"]);
        // The same sweep as the owner finds it, so it is looking for the right thing.
        (await (await (await _factory.SignInAsync("owner@a.test")).GetAsync($"/api/inventory/{item.Id}")).Content.ReadAsStringAsync()).Should().Contain(cost);
    }

    [Fact]
    public async Task ReportsWithCosts_AreClosedToACashier()
    {
        var cashier = await _factory.SignInAsync("cashier@a.test");

        foreach (var path in new[] { "/api/reports/sales", "/api/reports/sales.xlsx", "/api/dashboard/summary", "/api/audit-logs", "/api/inventory/low-stock", "/api/orders" })
            (await cashier.GetAsync(path)).StatusCode.Should().Be(HttpStatusCode.Forbidden, path);
    }

    // ---------- Finding a member by phone ----------

    [Theory]
    [InlineData("081-234-5678")]
    [InlineData("0812345678")]
    [InlineData("081 234 5678")]
    public async Task APhoneNumber_IsFound_HoweverItWasTyped(string kept)
    {
        // Another number for each case: the tests of a class share the shop.
        var last = Random.Shared.Next(1000, 9999).ToString();
        var stored = kept[..^4] + last;
        var cashier = await _factory.SignInAsync("cashier@a.test");
        var customer = await ReadAsync<CustomerDto>(await cashier.PostAsJsonAsync("/api/customers", new { firstName = $"Phone {last}", phone = stored }));
        customer.Phone.Should().Be(stored, "a number is kept as it was typed");

        foreach (var typed in new[] { $"081234{last}", $"081-234-{last}", $"081 234 {last}", $"234-{last}", $"4{last}", $" 081-234 {last} " })
        {
            var found = await ReadAsync<List<CustomerDto>>(await cashier.GetAsync($"/api/customers?search={Uri.EscapeDataString(typed)}"));
            found.Select(c => c.Id).Should().Contain(customer.Id, $"\"{typed}\" is part of {stored}");
            var page = await cashier.GetFromJsonAsync<JsonElement>($"/api/customers?search={Uri.EscapeDataString(typed)}&page=1");
            page.GetProperty("items").EnumerateArray().Select(c => c.GetProperty("id").GetGuid()).Should().Contain(customer.Id);
        }

        // Another shop does not find the number, and a hyphen alone does not match everybody.
        var other = await _factory.SignInAsync("owner@b.test");
        (await ReadAsync<List<CustomerDto>>(await other.GetAsync($"/api/customers?search=081234{last}"))).Should().BeEmpty();
        (await ReadAsync<List<CustomerDto>>(await cashier.GetAsync("/api/customers?search=-"))).Select(c => c.Id).Should().OnlyContain(id => id != customer.Id || stored.Contains('-'));
    }

    [Fact]
    public async Task ANameWithASpaceOrAHyphen_IsStillFoundAsWritten()
    {
        var cashier = await _factory.SignInAsync("cashier@a.test");
        var customer = await ReadAsync<CustomerDto>(await cashier.PostAsJsonAsync("/api/customers", new { firstName = "Anne-Marie Van", lastName = "Berg" }));

        foreach (var typed in new[] { "anne-marie", "marie van", "Berg" })
            (await ReadAsync<List<CustomerDto>>(await cashier.GetAsync($"/api/customers?search={Uri.EscapeDataString(typed)}"))).Select(c => c.Id).Should().Contain(customer.Id);
        (await ReadAsync<List<CustomerDto>>(await cashier.GetAsync("/api/customers?search=annemarie"))).Select(c => c.Id).Should().NotContain(customer.Id);
    }
}

/// <summary>The same on real PostgreSQL: the column of the migration, and the SQL of the searches.</summary>
[Trait("Category", "Postgres")]
public class CounterPostgresTests : CounterApiTests, IClassFixture<PostgresApiFactory>
{
    public CounterPostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}
