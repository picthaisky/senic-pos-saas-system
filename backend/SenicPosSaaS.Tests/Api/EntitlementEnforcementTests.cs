using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>What both suites below need: tenants made through the integration API, and their users.</summary>
public abstract class EntitlementTestsBase
{
    protected readonly ApiFactory Factory;

    protected EntitlementTestsBase(ApiFactory factory)
    {
        Factory = factory;
        Factory.Push.IsConfigured = true;
    }

    protected static async Task<JsonElement> ProblemAsync(HttpResponseMessage response, HttpStatusCode expected, string code)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        problem.GetProperty("code").GetString().Should().Be(code);
        return problem;
    }

    protected Task<HttpResponseMessage> LoginAsync(HttpClient client, NewTenant tenant, string? password = null) =>
        client.PostAsJsonAsync("/api/auth/login", new { tenantId = tenant.Id, email = tenant.OwnerEmail, password = password ?? ApiFactory.Password });

    /// <summary>The tenant's owner in a browser-like client: access token set, refresh cookie kept.</summary>
    protected async Task<HttpClient> OwnerAsync(NewTenant tenant)
    {
        var client = await Factory.AnonymousAsync();
        var response = await LoginAsync(client, tenant);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        var auth = await response.Content.ReadFromJsonAsync<AuthResponseDto>(ApiFactory.Json);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth!.AccessToken);
        return client;
    }

    protected static object NewUser(string role = "Cashier") =>
        new { email = $"staff-{Guid.NewGuid():N}@shop.test", name = "Staff", role, password = ApiFactory.Password };

    protected static object NewItem() =>
        new { sku = $"E-{Guid.NewGuid():N}"[..14], name = "Limited item", price = 10, cost = 5, quantity = 1, minimumStock = 0 };

    protected static MultipartFormDataContent CsvOfItems(int count)
    {
        var csv = new StringBuilder("sku,name,price\r\n");
        for (var i = 0; i < count; i++)
            csv.Append($"IMP-{Guid.NewGuid():N}"[..16]).Append($",Imported {i},10\r\n");
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes(csv.ToString()));
        file.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
        return new MultipartFormDataContent { { file, "file", "items.csv" } };
    }

    protected static (object Body, string Endpoint) PushSubscription()
    {
        var endpoint = $"https://fcm.googleapis.com/fcm/send/{Guid.NewGuid():N}";
        return (new { endpoint, keys = new { p256dh = "BPublicKeyFromTheBrowser", auth = "authSecret" }, language = "th" }, endpoint);
    }

    /// <summary>
    /// Takes an item of the tenant across its reorder point and says whether a push about it was
    /// sent to <paramref name="endpoint"/> (waiting a moment for the background worker).
    /// </summary>
    protected async Task<bool> LowStockPushReachesAsync(NewTenant tenant, HttpClient seller, string endpoint)
    {
        var name = $"Low {Guid.NewGuid():N}"[..20];
        var item = await Factory.AddItemAsync(tenant.Id, name, 10, quantity: 6, minimumStock: 5);
        (await seller.PostAsJsonAsync("/api/orders", new { paymentMethod = "Cash", items = new[] { new { inventoryItemId = item.Id, quantity = 2 } } }))
            .EnsureSuccessStatusCode();

        var deadline = DateTime.UtcNow.AddSeconds(2);
        while (DateTime.UtcNow < deadline)
        {
            if (Factory.Push.Sent.Any(s => s.Endpoint == endpoint && s.Payload.Contains(name))) return true;
            await Task.Delay(25);
        }
        return false;
    }
}

/// <summary>
/// PlatformIntegration:EnforceEntitlements = false (the default): entitlements are stored and
/// shown, and nothing is blocked, limited or gated — the API behaves as it did before plans.
/// </summary>
public class EnforcementOffTests : EntitlementTestsBase, IClassFixture<ApiFactory>
{
    public EnforcementOffTests(ApiFactory factory) : base(factory)
    {
    }

    [Fact]
    public async Task SignInAndRefresh_Work_WithNoEntitlement_AndWithOneThatWouldBlock()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        var browser = await OwnerAsync(tenant);
        (await browser.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);

        foreach (var (version, status) in new[] { (1, "Suspended"), (2, "Cancelled"), (3, "Expired") })
        {
            await platform.PutEntitlementAsync(tenant.Id, Entitlement(version, status));
            (await LoginAsync(await Factory.AnonymousAsync(), tenant)).StatusCode.Should().Be(HttpStatusCode.OK);
            (await browser.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
        }

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(4, blockAfter: DateTime.UtcNow.AddDays(-1)));
        (await LoginAsync(await Factory.AnonymousAsync(), tenant)).StatusCode.Should().Be(HttpStatusCode.OK);

        // The shops of the test data never had an entitlement at all.
        (await (await Factory.SignInAsync("owner@a.test")).GetAsync("/api/inventory")).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Limits_AreNotApplied()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_users = 1, max_products = 0 }));
        var owner = await OwnerAsync(tenant);

        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.PostAsync("/api/inventory/import", CsvOfItems(3))).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Features_AreAllAvailable_WhateverThePlanLists()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, features: []));
        var owner = await OwnerAsync(tenant);
        var (device, endpoint) = PushSubscription();

        (await owner.GetAsync("/api/reports/sales.xlsx")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.PostAsync("/api/inventory/import?dryRun=true", CsvOfItems(1))).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.GetAsync("/api/audit-logs")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.PostAsJsonAsync("/api/push/subscriptions", device)).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await LowStockPushReachesAsync(tenant, owner, endpoint)).Should().BeTrue();
    }

    [Fact]
    public async Task TheShop_SeesItsPlanAndUsage_MarkedAsNotEnforced()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var owner = await OwnerAsync(tenant);

        (await owner.GetAsync("/api/subscriptions/current")).StatusCode.Should().Be(HttpStatusCode.NotFound, "no plan on record yet");

        var validUntil = DateTime.UtcNow.AddDays(10).AddHours(1);
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, status: "Trial", planCode: "starter", planName: "Starter",
            validUntil: validUntil, limits: new { max_users = 3 }, features: ["audit_log", "unknown_to_this_product"]));
        await Factory.AddItemAsync(tenant.Id, "Counted", 10, 1);

        var current = await owner.GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);

        current!.PlanCode.Should().Be("starter");
        current.PlanName.Should().Be("Starter");
        current.Status.Should().Be(EntitlementStatus.Trial);
        current.ValidUntil.Should().BeCloseTo(validUntil, TimeSpan.FromSeconds(1));
        current.DaysUntilExpiry.Should().Be(10);
        current.Limits.Should().BeEquivalentTo(new Dictionary<string, int> { ["max_users"] = 3, ["max_products"] = -1 }, "a limit the plan does not mention is unlimited");
        current.Features.Should().Equal("audit_log");
        current.Usage.Should().BeEquivalentTo(new Dictionary<string, int> { ["max_users"] = 1, ["max_products"] = 1 });
        current.Enforced.Should().BeFalse();

        // Every role may read it (the app hides what the plan lacks); nobody may read another shop's.
        var cashier = await Factory.AddUserAsync(tenant.Id, $"cashier-{Guid.NewGuid():N}@shop.test", UserRole.Cashier);
        (await (await Factory.SignInAsync(cashier.Email, tenant.Id)).GetAsync("/api/subscriptions/current")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await (await Factory.SignInAsync("owner@a.test")).GetAsync("/api/subscriptions/current")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await (await Factory.AnonymousAsync()).GetAsync("/api/subscriptions/current")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Theory]
    [InlineData("Trial")]
    [InlineData("Active")]
    [InlineData("PastDue")]
    [InlineData("Suspended")]
    [InlineData("Cancelled")]
    [InlineData("Expired")]
    public async Task TheShop_IsToldItMayWork_WhateverItsPlanSays(string status)
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var blockAfter = DateTime.UtcNow.AddDays(-1);
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, status, validUntil: DateTime.UtcNow.AddDays(-8), blockAfter: blockAfter));

        var current = await (await OwnerAsync(tenant)).GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);

        current!.Enforced.Should().BeFalse();
        current.MayWork.Should().BeTrue("nothing is blocked while plans are not enforced");
        current.Status.ToString().Should().Be(status, "the stored plan is shown as it is");
        current.BlockAfter.Should().BeCloseTo(blockAfter, TimeSpan.FromSeconds(1));
    }

    [Theory]
    [InlineData("Admin")]
    [InlineData("Owner")]
    public async Task TheOldSubscriptionEndpoints_AreGone(string role)
    {
        // They let a shop's Admin create and read subscriptions of any tenant, and an Owner
        // renew their own without paying. Plans now come from the platform only.
        var user = await Factory.AddUserAsync(ApiFactory.TenantA, $"{role}-{Guid.NewGuid():N}@a.test".ToLower(), Enum.Parse<UserRole>(role));
        var client = await Factory.SignInAsync(user.Email);

        var create = await client.PostAsJsonAsync("/api/subscriptions", new
        {
            tenantId = ApiFactory.TenantB, tenantName = "Someone else", plan = "Enterprise", startDate = DateTime.UtcNow, durationMonths = 12
        });
        create.StatusCode.Should().BeOneOf(HttpStatusCode.NotFound, HttpStatusCode.MethodNotAllowed);
        (await client.GetAsync("/api/subscriptions/expiring")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await client.GetAsync("/api/subscriptions/expiring?daysBeforeExpiry=3650")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await client.PostAsync("/api/subscriptions/current/renew", null)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await client.GetAsync("/api/subscriptions")).StatusCode.Should().Be(HttpStatusCode.NotFound);

        await Factory.WithDbAsync(async db => db.Subscriptions.Should().BeEmpty());
    }
}

/// <summary>PlatformIntegration:EnforceEntitlements = true.</summary>
public class EnforcementOnTests : EnforcementOnTestsBase, IClassFixture<EnforcedApiFactory>
{
    public EnforcementOnTests(EnforcedApiFactory factory) : base(factory)
    {
    }
}

public abstract class EnforcementOnTestsBase : EntitlementTestsBase
{
    protected EnforcementOnTestsBase(ApiFactory factory) : base(factory)
    {
    }

    [Theory]
    [InlineData("Trial", null, true)]
    [InlineData("Active", null, true)]
    [InlineData("PastDue", null, true)]
    [InlineData("Suspended", null, false)]
    [InlineData("Cancelled", null, false)]
    [InlineData("Expired", null, false)]
    [InlineData("PastDue", 5, true)]
    [InlineData("PastDue", -5, false)]
    [InlineData("Active", -5, false)]
    public async Task TheShop_IsToldWhetherItMayWork_AsSignInDecides(string status, int? blockInMinutes, bool mayWork)
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        // Signed in while the shop worked: a blocked one can still ask, until its token expires.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1));
        var owner = await OwnerAsync(tenant);
        var blockAfter = blockInMinutes is { } minutes ? DateTime.UtcNow.AddMinutes(minutes) : (DateTime?)null;
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, status, blockAfter: blockAfter));

        var current = await owner.GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);

        current!.Enforced.Should().BeTrue();
        current.MayWork.Should().Be(mayWork);
        (current.BlockAfter == null).Should().Be(blockAfter == null);
        (await LoginAsync(await Factory.AnonymousAsync(), tenant)).StatusCode.Should().Be(mayWork ? HttpStatusCode.OK : HttpStatusCode.Forbidden);
    }

    [Fact]
    public void AllowsWork_EndsExactlyAtBlockAfter()
    {
        var blockAfter = new DateTime(2027, 1, 31, 17, 0, 0, DateTimeKind.Utc);
        var entitlement = new TenantEntitlement { Status = EntitlementStatus.PastDue, BlockAfter = blockAfter };

        EntitlementService.AllowsWork(entitlement, blockAfter.AddTicks(-1)).Should().BeTrue();
        EntitlementService.AllowsWork(entitlement, blockAfter).Should().BeFalse();
        EntitlementService.AllowsWork(entitlement, blockAfter.AddTicks(1)).Should().BeFalse();
        entitlement.BlockAfter = null;
        EntitlementService.AllowsWork(entitlement, DateTime.MaxValue).Should().BeTrue("no date: never stopped by one");
    }

    [Fact]
    public async Task ATenantWithoutAnEntitlement_CannotSignIn_UntilOneIsPushed()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        await ProblemAsync(await LoginAsync(await Factory.AnonymousAsync(), tenant), HttpStatusCode.Forbidden, "subscription_inactive");
        // Shops that were here before the platform are no exception.
        await ProblemAsync(
            await (await Factory.AnonymousAsync()).PostAsJsonAsync("/api/auth/login", new { tenantId = ApiFactory.TenantA, email = "owner@a.test", password = ApiFactory.Password }),
            HttpStatusCode.Forbidden, "subscription_inactive");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1));

        (await LoginAsync(await Factory.AnonymousAsync(), tenant)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("Trial", true)]
    [InlineData("Active", true)]
    [InlineData("PastDue", true)]
    [InlineData("Suspended", false)]
    [InlineData("Cancelled", false)]
    [InlineData("Expired", false)]
    public async Task SignIn_FollowsTheStatus(string status, bool allowed)
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        // The paid period being over is not a reason by itself: the platform decides, by status.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, status, validUntil: DateTime.UtcNow.AddDays(-3)));

        var response = await LoginAsync(await Factory.AnonymousAsync(), tenant);

        if (allowed)
            response.StatusCode.Should().Be(HttpStatusCode.OK);
        else
            await ProblemAsync(response, HttpStatusCode.Forbidden, "subscription_inactive");
    }

    [Fact]
    public async Task SignIn_IsRefusedOnceBlockAfterHasPassed_EvenWithAWorkingStatus()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, "PastDue", validUntil: DateTime.UtcNow.AddDays(-8), blockAfter: DateTime.UtcNow.AddMinutes(5)));
        (await LoginAsync(await Factory.AnonymousAsync(), tenant)).StatusCode.Should().Be(HttpStatusCode.OK, "still within the grace period");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, "PastDue", validUntil: DateTime.UtcNow.AddDays(-8), blockAfter: DateTime.UtcNow.AddMinutes(-5)));
        await ProblemAsync(await LoginAsync(await Factory.AnonymousAsync(), tenant), HttpStatusCode.Forbidden, "subscription_inactive");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, "Active", blockAfter: DateTime.UtcNow.AddMinutes(-5)));
        await ProblemAsync(await LoginAsync(await Factory.AnonymousAsync(), tenant), HttpStatusCode.Forbidden, "subscription_inactive");
    }

    [Fact]
    public async Task ABlockedShop_IsOnlyToldSoAfterTheRightPassword()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, "Suspended"));

        var wrongPassword = await LoginAsync(await Factory.AnonymousAsync(), tenant, "not-the-password");

        await ProblemAsync(wrongPassword, HttpStatusCode.Unauthorized, "sign_in_failed");
    }

    [Fact]
    public async Task RefreshingASession_IsRefusedWhileTheShopIsBlocked_AndWorksAgainAfterwards()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1));
        var browser = await OwnerAsync(tenant);
        (await browser.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, "Suspended"));

        var refused = await browser.PostAsync("/api/auth/refresh", null);
        await ProblemAsync(refused, HttpStatusCode.Forbidden, "subscription_inactive");
        refused.Headers.Contains("Set-Cookie").Should().BeFalse("no new session is handed out, and the old one is not thrown away");
        await ProblemAsync(await browser.PostAsync("/api/auth/refresh", null), HttpStatusCode.Forbidden, "subscription_inactive");

        // Paid again: the same browser carries on without signing in.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(3));
        (await browser.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Users_CannotBeAddedOrLetBackIn_BeyondThePlansLimit()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_users = 2 }));
        var owner = await OwnerAsync(tenant);

        // The owner is one; a second fits, a third does not.
        var second = await owner.PostAsJsonAsync("/api/users", NewUser());
        second.StatusCode.Should().Be(HttpStatusCode.Created);
        var secondId = (await second.Content.ReadFromJsonAsync<ManagedUserDto>(ApiFactory.Json))!.Id;
        var refused = await ProblemAsync(await owner.PostAsJsonAsync("/api/users", NewUser()), HttpStatusCode.Conflict, "user_limit_reached");
        refused.GetProperty("params").GetProperty("limit").GetInt32().Should().Be(2);

        // Only active users count: deactivating one frees a seat ...
        (await owner.PutAsJsonAsync($"/api/users/{secondId}", new { isActive = false })).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
        // ... which the one who left cannot take back while it is occupied.
        await ProblemAsync(await owner.PutAsJsonAsync($"/api/users/{secondId}", new { isActive = true }), HttpStatusCode.Conflict, "user_limit_reached");
        // Other changes to that user are still fine.
        (await owner.PutAsJsonAsync($"/api/users/{secondId}", new { name = "Renamed" })).StatusCode.Should().Be(HttpStatusCode.OK);

        // A bigger plan, or one without the limit, lets them in.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, limits: new { max_users = 3 }));
        (await owner.PutAsJsonAsync($"/api/users/{secondId}", new { isActive = true })).StatusCode.Should().Be(HttpStatusCode.OK);
        await ProblemAsync(await owner.PostAsJsonAsync("/api/users", NewUser()), HttpStatusCode.Conflict, "user_limit_reached");
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, limits: new { max_users = -1 }));
        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(4, limits: new { }));
        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Items_CannotBeAdded_BeyondThePlansLimit_ByHandOrFromAFile()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_products = 3 }));
        var owner = await OwnerAsync(tenant);

        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);

        // One there, two fit, three do not: the whole file is refused, also when only checked.
        await ProblemAsync(await owner.PostAsync("/api/inventory/import?dryRun=true", CsvOfItems(3)), HttpStatusCode.Conflict, "product_limit_reached");
        var refused = await ProblemAsync(await owner.PostAsync("/api/inventory/import", CsvOfItems(3)), HttpStatusCode.Conflict, "product_limit_reached");
        refused.GetProperty("params").GetProperty("limit").GetInt32().Should().Be(3);
        (await owner.GetFromJsonAsync<List<JsonElement>>("/api/inventory")).Should().ContainSingle("a refused file adds nothing");

        (await owner.PostAsync("/api/inventory/import", CsvOfItems(2))).StatusCode.Should().Be(HttpStatusCode.OK);
        await ProblemAsync(await owner.PostAsJsonAsync("/api/inventory", NewItem()), HttpStatusCode.Conflict, "product_limit_reached");

        // What is there can still be changed, and sold.
        var existing = (await owner.GetFromJsonAsync<List<JsonElement>>("/api/inventory"))![0].GetProperty("id").GetGuid();
        (await owner.PutAsJsonAsync($"/api/inventory/{existing}", new { price = 12 })).StatusCode.Should().Be(HttpStatusCode.OK);

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, limits: new { max_products = -1 }));
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);
    }

    [Fact]
    public async Task TheSalesReportExport_NeedsItsFeature()
    {
        var (platform, tenant, owner) = await TenantWithFeaturesAsync();

        await ProblemAsync(await owner.GetAsync("/api/reports/sales.xlsx"), HttpStatusCode.Forbidden, "feature_not_in_plan");
        (await owner.GetAsync("/api/reports/sales")).StatusCode.Should().Be(HttpStatusCode.OK, "the report on screen is not part of the feature");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, features: ["reports_export"]));
        var file = await owner.GetAsync("/api/reports/sales.xlsx");
        file.StatusCode.Should().Be(HttpStatusCode.OK);
        file.Content.Headers.ContentType!.MediaType.Should().Be("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    [Fact]
    public async Task ImportingItems_NeedsItsFeature()
    {
        var (platform, tenant, owner) = await TenantWithFeaturesAsync();

        await ProblemAsync(await owner.PostAsync("/api/inventory/import?dryRun=true", CsvOfItems(1)), HttpStatusCode.Forbidden, "feature_not_in_plan");
        await ProblemAsync(await owner.PostAsync("/api/inventory/import", CsvOfItems(1)), HttpStatusCode.Forbidden, "feature_not_in_plan");
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created, "adding an item by hand is not part of the feature");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, features: ["item_import"]));
        (await owner.PostAsync("/api/inventory/import", CsvOfItems(1))).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ReadingTheChangeHistory_NeedsItsFeature_ButItIsAlwaysRecorded()
    {
        var (platform, tenant, owner) = await TenantWithFeaturesAsync();
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);

        await ProblemAsync(await owner.GetAsync("/api/audit-logs"), HttpStatusCode.Forbidden, "feature_not_in_plan");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, features: ["audit_log"]));
        var history = await owner.GetFromJsonAsync<JsonElement>("/api/audit-logs?entityType=InventoryItem");
        history.GetProperty("total").GetInt32().Should().Be(1, "what happened while the feature was off is there once it is on");
    }

    [Fact]
    public async Task BillsThrownAway_AreVisibleOnEveryPlan()
    {
        var (_, _, owner) = await TenantWithFeaturesAsync();

        (await owner.PostAsJsonAsync("/api/orders/discarded", new
        {
            clientOrderId = Guid.NewGuid(), paymentMethod = "Cash", total = 25, reason = "Entered by hand", items = new[] { new { name = "Tea", quantity = 1, unitPrice = 25 } }
        })).StatusCode.Should().Be(HttpStatusCode.OK);

        await ProblemAsync(await owner.GetAsync("/api/audit-logs?entityType=OfflineSale"), HttpStatusCode.Forbidden, "feature_not_in_plan");
        (await owner.GetFromJsonAsync<JsonElement>("/api/orders/discarded")).GetProperty("total").GetInt32().Should().Be(1);
    }

    [Fact]
    public async Task PushNotifications_NeedTheirFeature_ToRegisterADeviceAndToBeSent()
    {
        var (platform, tenant, owner) = await TenantWithFeaturesAsync();
        var (device, endpoint) = PushSubscription();

        await ProblemAsync(await owner.PostAsJsonAsync("/api/push/subscriptions", device), HttpStatusCode.Forbidden, "feature_not_in_plan");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, features: ["push_notifications"]));
        (await owner.PostAsJsonAsync("/api/push/subscriptions", device)).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await LowStockPushReachesAsync(tenant, owner, endpoint)).Should().BeTrue();

        // The plan loses the feature: the device stays registered but is sent nothing,
        // and it can still be removed.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, features: []));
        (await LowStockPushReachesAsync(tenant, owner, endpoint)).Should().BeFalse();
        (await owner.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/push/subscriptions") { Content = JsonContent.Create(new { endpoint }) }))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task AFeatureOfOneShop_SaysNothingAboutAnother()
    {
        var platform = await Factory.PlatformAsync();
        var with = await platform.CreateTenantAsync();
        var without = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(with.Id, Entitlement(1, features: AllFeatures));
        await platform.PutEntitlementAsync(without.Id, Entitlement(1, features: []));

        (await (await OwnerAsync(with)).GetAsync("/api/audit-logs")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await (await OwnerAsync(without)).GetAsync("/api/audit-logs")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task TheShop_SeesItsPlan_MarkedAsEnforced()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_users = 5, max_products = 100 }, features: ["item_import"]));
        var owner = await OwnerAsync(tenant);

        var current = await owner.GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);

        current!.Enforced.Should().BeTrue();
        current.Limits.Should().BeEquivalentTo(new Dictionary<string, int> { ["max_users"] = 5, ["max_products"] = 100 });
        current.Features.Should().Equal("item_import");
        current.Usage["max_users"].Should().Be(1);
    }

    /// <summary>A working tenant whose plan includes no feature at all.</summary>
    private async Task<(HttpClient Platform, NewTenant Tenant, HttpClient Owner)> TenantWithFeaturesAsync()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, features: []));
        return (platform, tenant, await OwnerAsync(tenant));
    }
}

[Trait("Category", "Postgres")]
public class EnforcementOnPostgresTests : EnforcementOnTestsBase, IClassFixture<EnforcedPostgresApiFactory>
{
    public EnforcementOnPostgresTests(EnforcedPostgresApiFactory factory) : base(factory)
    {
    }

    // Requests that arrive together are let through one at a time: one request's count and
    // insert are never interleaved with another's, so a limit holds however many race for it.
    // Only a real database shows this; the in-memory one has no concurrency to speak of.

    [Fact]
    public async Task UsersAddedAllAtOnce_TakeTheLastSeatOnlyOnce()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_users = 2 }));
        var owner = await OwnerAsync(tenant);

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => owner.PostAsJsonAsync("/api/users", NewUser())));

        responses.Select(r => r.StatusCode).Should().ContainSingle(s => s == HttpStatusCode.Created)
            .And.OnlyContain(s => s == HttpStatusCode.Created || s == HttpStatusCode.Conflict);
        (await owner.GetFromJsonAsync<List<ManagedUserDto>>("/api/users", ApiFactory.Json)).Should().HaveCount(2);
    }

    [Fact]
    public async Task UsersLetBackInAllAtOnce_TakeTheLastSeatOnlyOnce()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_users = 2 }));
        var owner = await OwnerAsync(tenant);
        var former = new List<Guid>();
        for (var i = 0; i < 6; i++)
            former.Add((await Factory.AddUserAsync(tenant.Id, $"former-{Guid.NewGuid():N}@shop.test", UserRole.Cashier, isActive: false)).Id);

        var responses = await Task.WhenAll(former.Select(id => owner.PutAsJsonAsync($"/api/users/{id}", new { isActive = true })));

        responses.Select(r => r.StatusCode).Should().ContainSingle(s => s == HttpStatusCode.OK)
            .And.OnlyContain(s => s == HttpStatusCode.OK || s == HttpStatusCode.Conflict);
        (await owner.GetFromJsonAsync<List<ManagedUserDto>>("/api/users", ApiFactory.Json))!.Count(u => u.IsActive).Should().Be(2);
    }

    [Fact]
    public async Task ItemsAddedAllAtOnce_ByHandAndFromFiles_StayWithinTheLimit()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, limits: new { max_products = 10 }));
        var owner = await OwnerAsync(tenant);

        // Each file fits on its own (8 of 10) and so does each item; all together they do not.
        var files = Enumerable.Range(0, 5).Select(_ => owner.PostAsync("/api/inventory/import", CsvOfItems(8)));
        var byHand = Enumerable.Range(0, 5).Select(_ => owner.PostAsJsonAsync("/api/inventory", NewItem()));
        var responses = await Task.WhenAll(files.Concat(byHand));

        responses.Select(r => r.StatusCode).Should().OnlyContain(s => s == HttpStatusCode.OK || s == HttpStatusCode.Created || s == HttpStatusCode.Conflict);
        var items = await owner.GetFromJsonAsync<List<JsonElement>>("/api/inventory");
        items!.Count.Should().BeInRange(1, 10);
    }
}

/// <summary>Plans enforced, with everything the API logs kept for the test to read.</summary>
public class LoggedEnforcedApiFactory : EnforcedApiFactory
{
    public System.Collections.Concurrent.ConcurrentQueue<(Microsoft.Extensions.Logging.LogLevel Level, string Text)> Lines { get; } = new();

    // The API logs through Serilog, which does not hand its lines to other providers: the one
    // logger whose lines are read here is put in its place.
    protected override void ConfigureTestServices(Microsoft.Extensions.DependencyInjection.IServiceCollection services) =>
        Microsoft.Extensions.DependencyInjection.ServiceCollectionServiceExtensions.AddSingleton<Microsoft.Extensions.Logging.ILogger<SenicPosSaaS.Application.Services.EntitlementService>>(services, new Logger(Lines));

    private sealed class Logger(System.Collections.Concurrent.ConcurrentQueue<(Microsoft.Extensions.Logging.LogLevel, string)> lines) : Microsoft.Extensions.Logging.ILogger<SenicPosSaaS.Application.Services.EntitlementService>
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel level) => true;
        public void Log<TState>(Microsoft.Extensions.Logging.LogLevel level, Microsoft.Extensions.Logging.EventId id, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            lines.Enqueue((level, formatter(state, exception)));
    }
}

/// <summary>The log line that names a shop the entitlement stopped, for whoever switches enforcement on.</summary>
public class BlockedTenantLogTests : EntitlementTestsBase, IClassFixture<LoggedEnforcedApiFactory>
{
    private readonly LoggedEnforcedApiFactory _logged;

    public BlockedTenantLogTests(LoggedEnforcedApiFactory factory) : base(factory)
    {
        _logged = factory;
    }

    private List<string> BlockedLines(Guid tenantId) =>
        _logged.Lines.Where(l => l.Level == Microsoft.Extensions.Logging.LogLevel.Warning && l.Text.StartsWith($"Blocked tenant {tenantId}:")).Select(l => l.Text).ToList();

    [Fact]
    public async Task AShopThatIsStopped_IsNamedInTheLog_WithTheReason_OnceForManyTries()
    {
        var platform = await Factory.PlatformAsync();
        var (none, suspended, late, working) = (await platform.CreateTenantAsync(), await platform.CreateTenantAsync(), await platform.CreateTenantAsync(), await platform.CreateTenantAsync());
        await platform.PutEntitlementAsync(suspended.Id, Entitlement(1, status: "Suspended"));
        await platform.PutEntitlementAsync(late.Id, Entitlement(1, status: "PastDue", blockAfter: DateTime.UtcNow.AddMinutes(-5)));
        await platform.PutEntitlementAsync(working.Id, Entitlement(1));
        var client = await Factory.AnonymousAsync();

        foreach (var tenant in new[] { none, suspended, late, working })
            for (var i = 0; i < 3; i++)
                await LoginAsync(client, tenant);

        BlockedLines(none.Id).Should().ContainSingle().Which.Should().Contain("no_entitlement");
        BlockedLines(suspended.Id).Should().ContainSingle().Which.Should().Contain("status").And.Contain("Suspended");
        BlockedLines(late.Id).Should().ContainSingle().Which.Should().Contain("past_block_date");
        BlockedLines(working.Id).Should().BeEmpty();
        // Nothing about who tried, and no secret.
        _logged.Lines.Where(l => l.Text.StartsWith("Blocked tenant")).Should().NotContain(l => l.Text.Contains("@") || l.Text.Contains(ApiFactory.Password));
    }

    [Fact]
    public async Task AWrongPassword_ForABlockedShop_NamesNothing()
    {
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        await LoginAsync(await Factory.AnonymousAsync(), tenant, "not-the-password");

        // Only someone who belongs to the shop learns that it is blocked, and only then is it logged.
        BlockedLines(tenant.Id).Should().BeEmpty();
    }
}
