using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Auth;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.DTOs.Shop;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Enums;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The operations of the integration API (product-integration.v1.yaml), called the way the
/// tenants platform calls them. Enforcement is off here: these are about what is stored.
/// </summary>
public class PlatformApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public PlatformApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>(ApiFactory.Json))!;
    }

    private static async Task<string> CodeOfAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    private static Task<HttpResponseMessage> LoginAsync(HttpClient client, Guid tenantId, string email, string password = ApiFactory.Password) =>
        client.PostAsJsonAsync("/api/auth/login", new { tenantId, email, password });

    [Fact]
    public async Task Capabilities_SayWhatThisProductIs_AndThatOwnersSignInWithTheTenantId()
    {
        var platform = await _factory.PlatformAsync();

        var capabilities = await ReadAsync<JsonElement>(await platform.GetAsync($"{V1}/capabilities"));

        capabilities.GetProperty("product").GetString().Should().Be("pos");
        capabilities.GetProperty("contractVersion").GetString().Should().Be("1.0");
        capabilities.GetProperty("ownerLoginField").GetString().Should().Be("email");
        // Absent, the platform would take "global" and not show the owner the tenant id, without
        // which nobody can sign in here (an email is unique only within its tenant).
        capabilities.GetProperty("ownerLoginScope").GetString().Should().Be("tenant");
        capabilities.GetProperty("supportsImpersonation").GetBoolean().Should().BeFalse();
        capabilities.GetProperty("supportsAnnouncements").GetBoolean().Should().BeTrue();
        capabilities.GetProperty("supportsLegacyImport").GetBoolean().Should().BeTrue();
        capabilities.GetProperty("limitKeys").EnumerateArray().Select(k => k.GetProperty("key").GetString())
            .Should().Equal("max_users", "max_products");
        capabilities.GetProperty("featureKeys").EnumerateArray().Select(k => k.GetProperty("key").GetString())
            .Should().Equal(AllFeatures);
        capabilities.GetProperty("featureKeys").EnumerateArray().Should().OnlyContain(k => k.GetProperty("label").GetString()!.Length > 0);
    }

    [Fact]
    public async Task ANewTenant_GetsItsProfileSettingsAndOwner_WhoCanSignInAtOnce()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();

        var response = await platform.PutAsJsonAsync($"{V1}/tenants/{id}", TenantBody("ร้านใหม่", " Boss@NewShop.Test "));

        var state = await ReadAsync<TenantStateDto>(response, HttpStatusCode.Created);
        state.TenantId.Should().Be(id);
        state.Name.Should().Be("ร้านใหม่");
        state.TaxId.Should().Be("0105556000011");
        state.Email.Should().Be("contact@shop.test");
        state.Phone.Should().Be("02-000-0000");
        state.Address.Should().Be("1 Test Road");
        state.CreatedAt.Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(1));
        (state.CreatedAt.Ticks % 10).Should().Be(0, "the answer must carry what the database will read back, to the microsecond");
        state.Entitlement.Should().BeNull("a new tenant has no entitlement until one is pushed");
        state.Legacy.Should().BeNull("it never had a subscription of the old days");
        (await response.Content.ReadAsStringAsync()).Should().NotContain("password", "nothing about the owner comes back");

        // Emails are stored in lower case, as sign-in looks them up.
        var signedIn = await ReadAsync<AuthResponseDto>(await LoginAsync(await _factory.AnonymousAsync(), id, "boss@newshop.test"));
        signedIn.User.Role.Should().Be(UserRole.Owner);
        signedIn.User.Name.Should().Be("First Owner");
        signedIn.User.TenantId.Should().Be(id);

        // The shop starts with the registered profile on its receipts.
        var owner = await _factory.SignInAsync("boss@newshop.test", id);
        var settings = await owner.GetFromJsonAsync<ShopSettingsDto>("/api/shop-settings", ApiFactory.Json);
        settings!.ShopName.Should().Be("ร้านใหม่");
        settings.TaxId.Should().Be("0105556000011");
        settings.Address.Should().Be("1 Test Road");
        (await owner.GetFromJsonAsync<List<ManagedUserDto>>("/api/users", ApiFactory.Json)).Should().ContainSingle();
    }

    [Fact]
    public async Task SendingTheSameTenantAgain_ChangesNothing_AndAnswersTheSame()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        var body = TenantBody("Twice", "owner@twice.test");

        var first = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body), HttpStatusCode.Created);
        var second = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body));
        var third = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body));

        second.Should().BeEquivalentTo(first, o => o.Using<DateTime>(c => c.Subject.Should().BeCloseTo(c.Expectation, TimeSpan.FromMilliseconds(1))).WhenTypeIs<DateTime>());
        third.Should().BeEquivalentTo(second);
        await _factory.WithDbAsync(async db =>
        {
            (await db.Users.CountAsync(u => u.TenantId == id)).Should().Be(1);
            (await db.ShopSettings.CountAsync(s => s.TenantId == id)).Should().Be(1);
            (await db.Tenants.CountAsync(t => t.Id == id)).Should().Be(1);
            (await db.AuditLogs.CountAsync(a => a.TenantId == id)).Should().Be(1, "a repeat that changes nothing records nothing");
        });
    }

    [Fact]
    public async Task UpdatingATenant_ChangesItsProfile_AndNeverItsUsersOrItsOwnSettings()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync("Before");
        var owner = await _factory.SignInAsync(tenant.OwnerEmail, tenant.Id);
        (await owner.PutAsJsonAsync("/api/shop-settings", new { shopName = "What the shop calls itself", vatMode = "None", vatRatePercent = 7 })).EnsureSuccessStatusCode();

        // "owner" is ignored on an existing tenant, whoever it names and whatever the password.
        var updated = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{tenant.Id}", new
        {
            name = "After",
            phone = "",
            owner = new { email = "intruder@evil.test", displayName = "Intruder", password = "Another-Pass-9" }
        }));

        updated.Name.Should().Be("After");
        updated.Phone.Should().BeNull();
        updated.TaxId.Should().BeNull("the body replaces the profile; what it leaves out is cleared");
        (await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}"))).Should().BeEquivalentTo(updated);

        (await LoginAsync(await _factory.AnonymousAsync(), tenant.Id, "intruder@evil.test", "Another-Pass-9")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await LoginAsync(await _factory.AnonymousAsync(), tenant.Id, tenant.OwnerEmail, "Another-Pass-9")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await LoginAsync(await _factory.AnonymousAsync(), tenant.Id, tenant.OwnerEmail)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.GetFromJsonAsync<List<ManagedUserDto>>("/api/users", ApiFactory.Json)).Should().ContainSingle();
        (await owner.GetFromJsonAsync<ShopSettingsDto>("/api/shop-settings", ApiFactory.Json))!.ShopName.Should().Be("What the shop calls itself");
    }

    [Fact]
    public async Task ANewTenant_NeedsAnOwnerWithAnEmail_AndAValidBody()
    {
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        Task<HttpResponseMessage> Put(object body) => platform.PutAsJsonAsync($"{V1}/tenants/{id}", body);

        (await CodeOfAsync(await Put(new { name = "No owner" }), HttpStatusCode.BadRequest)).Should().Be("owner_required");
        (await CodeOfAsync(await Put(new { name = "No email", owner = new { username = "boss", displayName = "Boss", password = ApiFactory.Password } }), HttpStatusCode.BadRequest))
            .Should().Be("owner_required", "this product signs users in by email (ownerLoginField)");
        (await CodeOfAsync(await Put(new { name = "Bad email", owner = new { email = "not-an-email", displayName = "Boss", password = ApiFactory.Password } }), HttpStatusCode.BadRequest))
            .Should().Be("owner_required");

        (await CodeOfAsync(await Put(new { owner = new { email = "a@b.test", displayName = "Boss", password = ApiFactory.Password } }), HttpStatusCode.BadRequest))
            .Should().Be("invalid_request", "name is required");
        (await CodeOfAsync(await Put(new { name = "Short password", owner = new { email = "a@b.test", displayName = "Boss", password = "short" } }), HttpStatusCode.BadRequest))
            .Should().Be("invalid_request");
        (await CodeOfAsync(await Put(new { name = new string('x', 201), owner = new { email = "a@b.test", displayName = "Boss", password = ApiFactory.Password } }), HttpStatusCode.BadRequest))
            .Should().Be("invalid_request");
        (await CodeOfAsync(await platform.PutAsJsonAsync($"{V1}/tenants/{Guid.Empty}", TenantBody("Empty id", "a@b.test")), HttpStatusCode.BadRequest))
            .Should().Be("invalid_request");

        // Nothing of the refused attempts stayed behind.
        (await CodeOfAsync(await platform.GetAsync($"{V1}/tenants/{id}"), HttpStatusCode.NotFound)).Should().Be("tenant_not_found");
        await _factory.WithDbAsync(async db => (await db.Users.AnyAsync(u => u.TenantId == id)).Should().BeFalse());
    }

    [Fact]
    public async Task TheSameOwnerEmail_InTwoTenants_AreTwoPeople()
    {
        // Emails are unique within a tenant, and sign-in names the tenant: owner_login_taken
        // of the contract cannot happen here.
        var platform = await _factory.PlatformAsync();
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();

        (await platform.PutAsJsonAsync($"{V1}/tenants/{first}", TenantBody("One", "same@owner.test"))).StatusCode.Should().Be(HttpStatusCode.Created);
        (await platform.PutAsJsonAsync($"{V1}/tenants/{second}", TenantBody("Two", "same@owner.test", "Second-Pass-22"))).StatusCode.Should().Be(HttpStatusCode.Created);

        (await LoginAsync(await _factory.AnonymousAsync(), first, "same@owner.test")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await LoginAsync(await _factory.AnonymousAsync(), second, "same@owner.test", "Second-Pass-22")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await LoginAsync(await _factory.AnonymousAsync(), second, "same@owner.test")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task AShopThatWasHereBeforeTheRegistry_IsRegisteredWithoutTouchingItsUsers()
    {
        // Tenant A of the test data has users but was never registered.
        var platform = await _factory.PlatformAsync();
        var usersBefore = 0;
        await _factory.WithDbAsync(async db => usersBefore = await db.Users.CountAsync(u => u.TenantId == ApiFactory.TenantA));

        var response = await platform.PutAsJsonAsync($"{V1}/tenants/{ApiFactory.TenantA}", new { name = "Tenant A" });

        response.IsSuccessStatusCode.Should().BeTrue(await response.Content.ReadAsStringAsync());
        await _factory.WithDbAsync(async db => (await db.Users.CountAsync(u => u.TenantId == ApiFactory.TenantA)).Should().Be(usersBefore));
        (await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{ApiFactory.TenantA}"))).Name.Should().Be("Tenant A");
    }

    [Fact]
    public async Task Tenants_AreListedInPages_WithTheirEntitlement()
    {
        var platform = await _factory.PlatformAsync();
        var withPlan = await platform.CreateTenantAsync("Listed with plan");
        var withoutPlan = await platform.CreateTenantAsync("Listed without plan");
        await platform.PutEntitlementAsync(withPlan.Id, Entitlement(1, planCode: "basic", planName: "Basic"));

        var all = await ReadAsync<PageDto<TenantStateDto>>(await platform.GetAsync($"{V1}/tenants?pageSize=200"));
        all.Page.Should().Be(1);
        all.PageSize.Should().Be(200);
        all.Total.Should().BeGreaterThanOrEqualTo(2).And.Be(all.Items.Count);
        all.Items.Single(t => t.TenantId == withPlan.Id).Entitlement!.PlanCode.Should().Be("basic");
        all.Items.Single(t => t.TenantId == withoutPlan.Id).Entitlement.Should().BeNull();

        // Paging through one at a time finds every tenant exactly once.
        var seen = new List<Guid>();
        for (var page = 1; ; page++)
        {
            var one = await ReadAsync<PageDto<TenantStateDto>>(await platform.GetAsync($"{V1}/tenants?page={page}&pageSize=1"));
            if (one.Items.Count == 0) break;
            one.Items.Should().ContainSingle();
            seen.Add(one.Items[0].TenantId);
            if (page > all.Total + 5) break; // other tests add tenants meanwhile; do not loop for ever
        }
        seen.Should().OnlyHaveUniqueItems().And.Contain(new[] { withPlan.Id, withoutPlan.Id });

        var defaults = await ReadAsync<PageDto<TenantStateDto>>(await platform.GetAsync($"{V1}/tenants"));
        defaults.PageSize.Should().Be(50);
        (await CodeOfAsync(await platform.GetAsync($"{V1}/tenants?pageSize=201"), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await CodeOfAsync(await platform.GetAsync($"{V1}/tenants?page=0"), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
    }

    [Fact]
    public async Task AnEntitlement_IsStoredAndReported_AsItWasSent()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var validUntil = new DateTime(2031, 3, 1, 17, 0, 0, DateTimeKind.Utc);
        var blockAfter = validUntil.AddDays(7);

        var response = await platform.SendEntitlementAsync(tenant.Id, new
        {
            version = 1,
            status = "PastDue",
            planCode = "pro",
            planName = "Pro รายปี",
            validUntil = "2031-03-02T00:00:00+07:00", // with an offset: stored as the same instant in UTC
            blockAfter,
            limits = new { max_users = 5, max_products = -1, something_new = 3 },
            features = new[] { "reports_export", "a_feature_from_the_future" },
            issuedAt = "2031-02-01T00:00:00Z"
        });

        var raw = await response.Content.ReadAsStringAsync();
        var stored = await ReadAsync<EntitlementDto>(response);
        stored.Version.Should().Be(1);
        stored.Status.Should().Be(EntitlementStatus.PastDue);
        stored.PlanCode.Should().Be("pro");
        stored.PlanName.Should().Be("Pro รายปี");
        stored.ValidUntil.Should().Be(validUntil);
        stored.BlockAfter.Should().BeCloseTo(blockAfter, TimeSpan.FromMilliseconds(1));
        stored.Limits.Should().BeEquivalentTo(new Dictionary<string, int> { ["max_users"] = 5, ["max_products"] = -1, ["something_new"] = 3 });
        stored.Features.Should().BeEquivalentTo("reports_export", "a_feature_from_the_future");
        stored.IssuedAt.Should().Be(new DateTime(2031, 2, 1, 0, 0, 0, DateTimeKind.Utc));
        raw.Should().Contain("\"status\":\"PastDue\"", "enums are strings").And.Contain("\"validUntil\":\"2031-03-01T17:00:00Z\"", "times are UTC");

        var state = await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}"));
        state.Entitlement.Should().BeEquivalentTo(stored);
    }

    [Fact]
    public async Task TheHighestVersion_IsTheOneInForce_WhateverArrivesLater()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        (await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, planCode: "three"))).PlanCode.Should().Be("three");

        // The same version with another body, and lower versions: 200, and nothing changes.
        (await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, planCode: "three-again", status: "Suspended"))).Should().Match<EntitlementDto>(
            e => e.Version == 3 && e.PlanCode == "three" && e.Status == EntitlementStatus.Active);
        (await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, planCode: "two"))).Should().Match<EntitlementDto>(e => e.Version == 3 && e.PlanCode == "three");
        (await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, planCode: "one"))).PlanCode.Should().Be("three");

        // A higher one replaces it, also when it skips numbers.
        (await platform.PutEntitlementAsync(tenant.Id, Entitlement(7, planCode: "seven", status: "Cancelled"))).Should().Match<EntitlementDto>(
            e => e.Version == 7 && e.PlanCode == "seven" && e.Status == EntitlementStatus.Cancelled);
        (await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}"))).Entitlement!.Version.Should().Be(7);

        await _factory.WithDbAsync(async db =>
        {
            (await db.TenantEntitlements.CountAsync(e => e.TenantId == tenant.Id)).Should().Be(1, "one row per tenant");
            (await db.AuditLogs.CountAsync(a => a.TenantId == tenant.Id && a.EntityType == "TenantEntitlement")).Should().Be(2, "only the two that changed something");
        });
    }

    [Fact]
    public async Task AnEntitlementMadeFromAnOldSubscription_IsReplacedByThePlatformsFirst()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        // What the migration writes for a shop that had a subscription: version 0.
        await _factory.WithDbAsync(async db =>
        {
            db.TenantEntitlements.Add(new Domain.Entities.TenantEntitlement
            {
                Id = Guid.NewGuid(), TenantId = tenant.Id, Version = 0, Status = EntitlementStatus.Active,
                PlanCode = "basic", PlanName = "Basic", IssuedAt = DateTime.UtcNow, ReceivedAt = DateTime.UtcNow, CreatedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
        });
        (await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}"))).Entitlement!.Version.Should().Be(0);

        var inForce = await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, planCode: "pro"));

        inForce.Version.Should().Be(1);
        inForce.PlanCode.Should().Be("pro");
    }

    [Fact]
    public async Task AnEntitlement_IsRefused_ForAnUnknownTenantOrWithABodyOutsideTheContract()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        (await CodeOfAsync(await platform.SendEntitlementAsync(Guid.NewGuid(), Entitlement(1)), HttpStatusCode.NotFound)).Should().Be("tenant_not_found");

        (await CodeOfAsync(await platform.SendEntitlementAsync(tenant.Id, Entitlement(0)), HttpStatusCode.BadRequest)).Should().Be("invalid_request", "versions start at 1");
        (await CodeOfAsync(await platform.SendEntitlementAsync(tenant.Id, Entitlement(1, status: "Paused")), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await CodeOfAsync(await platform.SendEntitlementAsync(tenant.Id, Entitlement(1, planCode: new string('p', 51))), HttpStatusCode.BadRequest)).Should().Be("invalid_request");
        (await CodeOfAsync(await platform.SendEntitlementAsync(tenant.Id, new { version = 1, status = "Active", planCode = "pro", planName = "Pro" }), HttpStatusCode.BadRequest))
            .Should().Be("invalid_request", "limits, features and issuedAt are required");

        (await ReadAsync<TenantStateDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}"))).Entitlement.Should().BeNull();
    }

    [Fact]
    public async Task Usage_CountsActiveUsersAndItems_OfThatTenantOnly()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var other = await platform.CreateTenantAsync();
        await _factory.AddUserAsync(tenant.Id, "cashier@usage.test", UserRole.Cashier);
        await _factory.AddUserAsync(tenant.Id, "left@usage.test", UserRole.Cashier, isActive: false);
        await _factory.AddItemAsync(tenant.Id, "One", 10, 1);
        await _factory.AddItemAsync(tenant.Id, "Two, hidden from the till", 10, 1, isActive: false);
        await _factory.AddItemAsync(other.Id, "Someone else's", 10, 1);

        var usage = await ReadAsync<UsageDto>(await platform.GetAsync($"{V1}/tenants/{tenant.Id}/usage"));

        usage.AsOf.Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(1));
        usage.Metrics.Should().BeEquivalentTo(new Dictionary<string, int> { ["max_users"] = 2, ["max_products"] = 2 });
        (await CodeOfAsync(await platform.GetAsync($"{V1}/tenants/{Guid.NewGuid()}/usage"), HttpStatusCode.NotFound)).Should().Be("tenant_not_found");
    }

    [Fact]
    public async Task WhatThePlatformChanges_IsInTheAuditLog_WithWhoCausedIt()
    {
        var platform = await _factory.PlatformAsync(actor: "somying@platform.test");
        var tenant = await platform.CreateTenantAsync("Audited shop");
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, planCode: "basic", planName: "Basic"));
        var automatic = await _factory.PlatformAsync(actor: null);
        await automatic.PutEntitlementAsync(tenant.Id, Entitlement(2, status: "Suspended", planCode: "basic", planName: "Basic"));
        (await platform.PutAsJsonAsync($"{V1}/tenants/{tenant.Id}", new { name = "Audited shop, renamed" })).EnsureSuccessStatusCode();

        await _factory.WithDbAsync(async db =>
        {
            var logs = await db.AuditLogs.Where(a => a.TenantId == tenant.Id).OrderBy(a => a.CreatedAt).ToListAsync();
            logs.Select(a => (a.EntityType, a.Action, a.Actor)).Should().Equal(
                ("Tenant", AuditAction.Created, "somying@platform.test"),
                ("TenantEntitlement", AuditAction.Created, "somying@platform.test"),
                ("TenantEntitlement", AuditAction.Updated, "system"),
                ("Tenant", AuditAction.Updated, "somying@platform.test"));
            logs.Should().OnlyContain(a => a.UserId == Guid.Empty);
            logs[0].Changes.Should().Contain("ownerEmail").And.NotContain(ApiFactory.Password);

            var suspended = JsonDocument.Parse(logs[2].Changes).RootElement;
            suspended.GetProperty("status").GetProperty("old").GetString().Should().Be("Active");
            suspended.GetProperty("status").GetProperty("new").GetString().Should().Be("Suspended");
            suspended.GetProperty("version").GetProperty("new").GetInt64().Should().Be(2);
            suspended.TryGetProperty("planCode", out _).Should().BeFalse("it did not change");
        });

        // The shop sees that the platform did it, but not who there.
        var owner = await _factory.SignInAsync(tenant.OwnerEmail, tenant.Id);
        var page = await ReadAsync<AuditLogPageDto>(await owner.GetAsync("/api/audit-logs?entityType=TenantEntitlement"));
        page.Items.Should().HaveCount(2).And.OnlyContain(a => a.ByPlatform && a.UserName == null);
        (await owner.GetStringAsync("/api/audit-logs")).Should().NotContain("somying@platform.test");
    }

    [Fact]
    public async Task Impersonation_IsNotSupported()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        var response = await platform.PostAsJsonAsync($"{V1}/tenants/{tenant.Id}/impersonation", new { actor = "admin@platform.test", reason = "support" });

        (await CodeOfAsync(response, HttpStatusCode.NotImplemented)).Should().Be("impersonation_not_supported");
    }
}

[Trait("Category", "Postgres")]
public class PlatformPostgresTests : PlatformApiTests, IClassFixture<PostgresApiFactory>
{
    public PlatformPostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}
