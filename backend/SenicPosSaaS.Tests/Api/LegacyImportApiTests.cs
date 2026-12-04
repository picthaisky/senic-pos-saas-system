using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using static SenicPosSaaS.Tests.Api.PlatformCalls;

namespace SenicPosSaaS.Tests.Api;

/// <summary>Rows of the old Subscriptions table, which nothing in the API can write any more.</summary>
public static class OldSubscriptions
{
    /// <summary>The instant the tests of the legacy block set the API's clock to.</summary>
    public static readonly DateTime Today = new(2026, 12, 5, 3, 0, 0, DateTimeKind.Utc);

    /// <summary>A paid period that is still running at <see cref="Today"/>.</summary>
    public static readonly DateTime EndDate = new(2027, 6, 30, 17, 0, 0, DateTimeKind.Utc);

    /// <summary>A paid period long over at <see cref="Today"/>: nobody renewed it, and the shop works.</summary>
    public static readonly DateTime LongOver = new(2025, 1, 31, 17, 0, 0, DateTimeKind.Utc);

    public static Task AddOldSubscriptionAsync(this ApiFactory factory, Guid tenantId, SubscriptionPlan plan = SubscriptionPlan.Pro,
        SubscriptionStatus status = SubscriptionStatus.Active, DateTime? endDate = null, decimal monthlyFee = 599m) =>
        factory.WithDbAsync(async db =>
        {
            var end = endDate ?? EndDate;
            db.Subscriptions.Add(new Subscription
            {
                Id = Guid.NewGuid(), TenantId = tenantId, TenantName = "Name of the old days", Plan = plan, Status = status,
                StartDate = end.AddMonths(-12), EndDate = end, MonthlyFee = monthlyFee, CreatedAt = end.AddMonths(-12)
            });
            await db.SaveChangesAsync();
        });
}

/// <summary>
/// What the tenants platform reads to import this product's tenants as they are today
/// (listLegacyPlans, and the legacy block of TenantState): the plans the product sold on its own,
/// and each shop's row of the old Subscriptions table. Reading it changes nothing.
/// The API's clock stands at <see cref="OldSubscriptions.Today"/> unless a test moves it: what
/// the block says of an end date depends on whether the date has passed.
/// </summary>
public class LegacyImportApiTests : IClassFixture<ApiFactory>, IDisposable
{
    /// <summary>The smallest step the platform and PostgreSQL keep.</summary>
    private static readonly TimeSpan Microsecond = TimeSpan.FromTicks(10);

    private readonly ApiFactory _factory;

    public LegacyImportApiTests(ApiFactory factory)
    {
        _factory = factory;
        _factory.Clock.UtcNow = OldSubscriptions.Today;
    }

    public void Dispose()
    {
        _factory.Clock.UtcNow = null;
        GC.SuppressFinalize(this);
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        response.StatusCode.Should().Be(expected, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>(ApiFactory.Json))!;
    }

    /// <summary>A shop registered by the platform that also has a row in the old table.</summary>
    private async Task<NewTenant> ShopWithOldSubscriptionAsync(SubscriptionPlan plan = SubscriptionPlan.Pro,
        SubscriptionStatus status = SubscriptionStatus.Active, DateTime? endDate = null, decimal monthlyFee = 599m)
    {
        var tenant = await (await _factory.PlatformAsync()).CreateTenantAsync();
        await _factory.AddOldSubscriptionAsync(tenant.Id, plan, status, endDate, monthlyFee);
        return tenant;
    }

    private async Task<LegacySubscriptionDto?> LegacyOfAsync(Guid tenantId) =>
        (await ReadAsync<TenantStateDto>(await (await _factory.PlatformAsync()).GetAsync($"{V1}/tenants/{tenantId}"))).Legacy;

    [Fact]
    public async Task TheLegacyPlans_AreThePlansSoldBeforeThePlatform_AtTheirOldPrices()
    {
        var platform = await _factory.PlatformAsync();

        var response = await platform.GetAsync($"{V1}/legacy/plans");

        var raw = await response.Content.ReadAsStringAsync();
        var plans = await ReadAsync<LegacyPlanListDto>(response);
        // The prices the removed SubscriptionService charged (it put them in MonthlyFee).
        plans.Items.Select(p => (p.Code, p.Name, p.MonthlyPrice)).Should().Equal(
            ("basic", "Basic", 299m),
            ("pro", "Pro", 599m),
            ("enterprise", "Enterprise", 1499m));
        plans.Items.Should().OnlyContain(p => p.YearlyPrice == null, "nothing was ever sold by the year");
        plans.Items.Should().OnlyContain(p => p.IsActive, "each was on sale until the platform took over");
        plans.Items.Should().OnlyContain(p => p.Code.Length <= 50);
        plans.Items.Select(p => p.Code).Should().OnlyContain(code => System.Text.RegularExpressions.Regex.IsMatch(code, "^[a-z0-9][a-z0-9_-]*$"));
        raw.Should().Contain("\"yearlyPrice\":null").And.Contain("\"isActive\":true");

        // Read-only and stable: the platform keys its plans by these codes.
        (await platform.GetStringAsync($"{V1}/legacy/plans")).Should().Be(raw);
    }

    [Fact]
    public async Task EveryLegacyPlan_LimitsNothingAndHasEveryFeature_AsTheProductDidBeforePlans()
    {
        // Nothing was limited or switched off before the platform. The plans say so in the
        // product's own keys, so the entitlement the platform makes from them changes nothing.
        var platform = await _factory.PlatformAsync();
        var capabilities = await ReadAsync<CapabilitiesDto>(await platform.GetAsync($"{V1}/capabilities"));

        var plans = await ReadAsync<LegacyPlanListDto>(await platform.GetAsync($"{V1}/legacy/plans"));

        capabilities.SupportsLegacyImport.Should().BeTrue();
        foreach (var plan in plans.Items)
        {
            plan.Limits.Should().BeEquivalentTo(capabilities.LimitKeys.ToDictionary(k => k.Key, _ => -1), "every limit key, unlimited");
            plan.Features.Should().BeEquivalentTo(capabilities.FeatureKeys.Select(k => k.Key));
        }
    }

    [Theory]
    [InlineData(SubscriptionStatus.Active)]
    [InlineData(SubscriptionStatus.Inactive)]
    [InlineData(SubscriptionStatus.Suspended)]
    [InlineData(SubscriptionStatus.Cancelled)]
    [InlineData(SubscriptionStatus.Expired)]
    [InlineData((SubscriptionStatus)9)] // a value written by hand
    public async Task AShopsOldSubscription_IsItsLegacyBlock_AndSaysItWorks_WhateverItsOldStatus(SubscriptionStatus old)
    {
        // Nothing ever stopped a shop on this column (sign-in looked only at the user, and only
        // Active was ever written), so every one of these shops works today. A status that does
        // not let it work would lock it out once the platform's entitlement is enforced.
        // A fee other than the list price: the block says what this shop pays.
        var tenant = await ShopWithOldSubscriptionAsync(SubscriptionPlan.Basic, old, monthlyFee: 250m);

        var legacy = await LegacyOfAsync(tenant.Id);

        legacy.Should().NotBeNull();
        legacy!.PlanCode.Should().Be("basic");
        legacy.Status.Should().Be(EntitlementStatus.Active);
        legacy.ValidUntil.Should().Be(OldSubscriptions.EndDate);
        legacy.BillingCycle.Should().Be(LegacyBillingCycle.Monthly, "the old product billed by the month and renewed a month at a time");
        legacy.Price.Should().Be(250m);
        EntitlementService.AllowsWork(new TenantEntitlement { Status = legacy.Status }, DateTime.UtcNow)
            .Should().BeTrue("the product lets every shop work today, whatever its old row says");
    }

    [Theory]
    [InlineData(SubscriptionStatus.Active)]
    [InlineData(SubscriptionStatus.Inactive)]
    [InlineData(SubscriptionStatus.Suspended)]
    [InlineData(SubscriptionStatus.Cancelled)]
    [InlineData(SubscriptionStatus.Expired)]
    [InlineData((SubscriptionStatus)9)] // a value written by hand
    public async Task AShopWhoseEndDateHasPassed_IsStillActive_AndHasNoEndDate_WhateverItsOldStatus(SubscriptionStatus old)
    {
        // The old product never stopped a shop on a date, and nothing reads the date today: the
        // shop works. The platform keeps every end date it is given and imports a working shop
        // whose date has passed as lapsed, so the block says what is true of the shop: no end.
        // See PrePlatformShopsEnforcedPostgresTests for such a shop with plans enforced.
        var tenant = await ShopWithOldSubscriptionAsync(SubscriptionPlan.Pro, old, OldSubscriptions.LongOver, monthlyFee: 450m);

        var legacy = await LegacyOfAsync(tenant.Id);

        legacy.Should().BeEquivalentTo(new LegacySubscriptionDto
        {
            PlanCode = "pro", Status = EntitlementStatus.Active, ValidUntil = null, BillingCycle = LegacyBillingCycle.Monthly, Price = 450m
        });
        (await (await _factory.PlatformAsync()).GetStringAsync($"{V1}/tenants/{tenant.Id}"))
            .Should().Contain("\"status\":\"Active\",\"validUntil\":null", "the field is there, empty: no end, not an unknown one");
    }

    [Theory]
    // how long after the end date the platform asks -> is the date still reported
    [InlineData(-10, true)]  // a microsecond before it
    [InlineData(0, false)]   // at the instant itself: the platform takes until <= now as lapsed
    [InlineData(10, false)]  // a microsecond after it
    public async Task TheEndDateIsReported_UntilTheInstantItIsReached_InTheTenantAndInTheList(long ticksAfterTheEnd, bool reported)
    {
        var tenant = await ShopWithOldSubscriptionAsync();
        var platform = await _factory.PlatformAsync();
        _factory.Clock.UtcNow = OldSubscriptions.EndDate.AddTicks(ticksAfterTheEnd);

        var one = await LegacyOfAsync(tenant.Id);
        var listed = (await ReadAsync<PageDto<TenantStateDto>>(await platform.GetAsync($"{V1}/tenants?pageSize=200")))
            .Items.Single(t => t.TenantId == tenant.Id).Legacy;
        var upserted = (await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{tenant.Id}", new { name = "Platform Shop" }))).Legacy;

        foreach (var legacy in new[] { one, listed, upserted })
        {
            legacy!.Status.Should().Be(EntitlementStatus.Active, "the shop works before and after its date");
            legacy.ValidUntil.Should().Be(reported ? OldSubscriptions.EndDate : null);
        }
    }

    [Fact]
    public async Task TheSameShop_LosesItsEndDateAsTheClockPassesIt_AndNothingIsWritten()
    {
        var ends = OldSubscriptions.Today.AddHours(1);
        var tenant = await ShopWithOldSubscriptionAsync(endDate: ends);

        (await LegacyOfAsync(tenant.Id))!.ValidUntil.Should().Be(ends);
        _factory.Clock.UtcNow = ends - Microsecond;
        (await LegacyOfAsync(tenant.Id))!.ValidUntil.Should().Be(ends);
        _factory.Clock.UtcNow = ends;
        (await LegacyOfAsync(tenant.Id))!.ValidUntil.Should().BeNull();
        _factory.Clock.UtcNow = ends.AddYears(3);
        (await LegacyOfAsync(tenant.Id))!.ValidUntil.Should().BeNull();

        // The row is only read: the date it holds is the one it held.
        await _factory.WithDbAsync(async db =>
        {
            var row = await db.Subscriptions.AsNoTracking().SingleAsync(s => s.TenantId == tenant.Id);
            (row.EndDate, row.UpdatedAt).Should().Be((ends, (DateTime?)null));
        });
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TheBlockIsDecidedByTheOldRowAndTheClockOnly_WhateverEntitlementThePlatformSends(bool dateHasPassed)
    {
        // The block is what the shop had before the platform. An entitlement the platform pushes
        // (another end date, a block date, a status that stops the shop) never shows in it: not
        // its dates, and not its status either.
        var platform = await _factory.PlatformAsync();
        var endDate = dateHasPassed ? OldSubscriptions.LongOver : OldSubscriptions.EndDate;
        var tenant = await ShopWithOldSubscriptionAsync(SubscriptionPlan.Basic, SubscriptionStatus.Active, endDate, monthlyFee: 299m);
        var expected = new LegacySubscriptionDto
        {
            PlanCode = "basic", Status = EntitlementStatus.Active, ValidUntil = dateHasPassed ? null : endDate, BillingCycle = LegacyBillingCycle.Monthly, Price = 299m
        };
        (await LegacyOfAsync(tenant.Id)).Should().BeEquivalentTo(expected, "before the platform sent anything");

        var pushedEnd = OldSubscriptions.Today.AddDays(45);
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, validUntil: pushedEnd, blockAfter: pushedEnd.AddDays(7)));
        (await LegacyOfAsync(tenant.Id)).Should().BeEquivalentTo(expected, "a running entitlement with dates of its own");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, status: "Expired", validUntil: OldSubscriptions.Today.AddDays(-40), blockAfter: OldSubscriptions.Today.AddDays(-33)));
        (await LegacyOfAsync(tenant.Id)).Should().BeEquivalentTo(expected, "an entitlement that stops the shop");

        await platform.PutEntitlementAsync(tenant.Id, Entitlement(3, status: "Suspended", validUntil: pushedEnd));
        (await LegacyOfAsync(tenant.Id)).Should().BeEquivalentTo(expected, "a suspension by the platform");
    }

    [Theory]
    [InlineData(SubscriptionPlan.Basic, "basic")]
    [InlineData(SubscriptionPlan.Pro, "pro")]
    [InlineData(SubscriptionPlan.Enterprise, "enterprise")]
    [InlineData((SubscriptionPlan)7, "enterprise")] // a value written by hand: read as the migration read it
    public async Task ThePlanCodeOfEveryOldSubscription_IsOneOfTheLegacyPlans(SubscriptionPlan plan, string code)
    {
        var platform = await _factory.PlatformAsync();
        var codes = (await ReadAsync<LegacyPlanListDto>(await platform.GetAsync($"{V1}/legacy/plans"))).Items.Select(p => p.Code);
        var tenant = await ShopWithOldSubscriptionAsync(plan);

        var legacy = await LegacyOfAsync(tenant.Id);

        legacy!.PlanCode.Should().Be(code).And.BeOneOf(codes);
    }

    [Fact]
    public async Task AShopWithoutAnOldSubscription_HasNoLegacyBlock()
    {
        var platform = await _factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();

        var response = await platform.GetAsync($"{V1}/tenants/{tenant.Id}");

        (await ReadAsync<TenantStateDto>(response)).Legacy.Should().BeNull();
        (await response.Content.ReadAsStringAsync()).Should().Contain("\"legacy\":null", "the field is there, empty");
    }

    [Fact]
    public async Task TheLegacyBlock_IsInTheListTheTenantAndTheUpsertAnswer_WithOrWithoutAnEntitlement()
    {
        var platform = await _factory.PlatformAsync();
        var with = await ShopWithOldSubscriptionAsync(SubscriptionPlan.Enterprise, SubscriptionStatus.Suspended, monthlyFee: 1499m);
        var without = await platform.CreateTenantAsync();

        var list = await ReadAsync<PageDto<TenantStateDto>>(await platform.GetAsync($"{V1}/tenants?pageSize=200"));
        var listed = list.Items.Single(t => t.TenantId == with.Id).Legacy;
        listed.Should().BeEquivalentTo(new LegacySubscriptionDto
        {
            PlanCode = "enterprise", Status = EntitlementStatus.Active, ValidUntil = OldSubscriptions.EndDate, BillingCycle = LegacyBillingCycle.Monthly, Price = 1499m
        });
        list.Items.Single(t => t.TenantId == without.Id).Legacy.Should().BeNull();

        var raw = await platform.GetStringAsync($"{V1}/tenants/{with.Id}");
        raw.Should().Contain("\"legacy\":{").And.Contain("\"status\":\"Active\"").And.Contain("\"billingCycle\":\"Monthly\"")
            .And.Contain("\"validUntil\":\"2027-06-30T17:00:00Z\"", "enums are strings, times are UTC");

        var updated = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{with.Id}", new { name = "Renamed" }));
        updated.Legacy.Should().BeEquivalentTo(listed);

        // An entitlement from the platform leaves the block as it is: it is what the shop had before.
        await platform.PutEntitlementAsync(with.Id, Entitlement(1, planCode: "enterprise", planName: "Enterprise"));
        (await LegacyOfAsync(with.Id)).Should().BeEquivalentTo(listed);
    }

    [Fact]
    public async Task AShopFromBeforeTheRegistry_IsCreatedWithItsLegacyBlock_AndARepeatAnswersTheSame()
    {
        // A shop with an old subscription that is not registered yet (the migration registered
        // every one; this one was missed, say).
        var platform = await _factory.PlatformAsync();
        var id = Guid.NewGuid();
        await _factory.AddOldSubscriptionAsync(id, SubscriptionPlan.Pro, SubscriptionStatus.Cancelled);
        var body = TenantBody("Came back", $"owner-{id:N}@shop.test");

        var created = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body), HttpStatusCode.Created);
        var again = await ReadAsync<TenantStateDto>(await platform.PutAsJsonAsync($"{V1}/tenants/{id}", body));

        created.Legacy!.Status.Should().Be(EntitlementStatus.Active, "the shop works today, cancelled row or not");
        created.Legacy.PlanCode.Should().Be("pro");
        again.Should().BeEquivalentTo(created, o => o.Using<DateTime>(c => c.Subject.Should().BeCloseTo(c.Expectation, TimeSpan.FromMilliseconds(1))).WhenTypeIs<DateTime>());
    }

    [Fact]
    public async Task ReadingForTheImport_ChangesNothing()
    {
        var tenant = await ShopWithOldSubscriptionAsync(SubscriptionPlan.Pro, SubscriptionStatus.Expired);
        var platform = await _factory.PlatformAsync();
        var logsBefore = 0;
        await _factory.WithDbAsync(async db => logsBefore = await db.AuditLogs.CountAsync(a => a.TenantId == tenant.Id));

        (await platform.GetAsync($"{V1}/legacy/plans")).EnsureSuccessStatusCode();
        (await platform.GetAsync($"{V1}/tenants/{tenant.Id}")).EnsureSuccessStatusCode();
        (await platform.GetAsync($"{V1}/tenants?pageSize=200")).EnsureSuccessStatusCode();

        await _factory.WithDbAsync(async db =>
        {
            var row = await db.Subscriptions.AsNoTracking().SingleAsync(s => s.TenantId == tenant.Id);
            row.Status.Should().Be(SubscriptionStatus.Expired);
            row.UpdatedAt.Should().BeNull();
            (await db.TenantEntitlements.AnyAsync(e => e.TenantId == tenant.Id)).Should().BeFalse("the import reads; only the platform's push makes an entitlement");
            (await db.AuditLogs.CountAsync(a => a.TenantId == tenant.Id)).Should().Be(logsBefore);
        });
    }
}

[Trait("Category", "Postgres")]
public class LegacyImportPostgresTests : LegacyImportApiTests, IClassFixture<PostgresApiFactory>
{
    public LegacyImportPostgresTests(PostgresApiFactory factory) : base(factory)
    {
    }
}

/// <summary>
/// The point of the import: a shop that works today, given the entitlement the platform makes
/// from its legacy block and plan, works exactly as before once plans are enforced.
/// </summary>
public class LegacyImportEnforcedTests : EntitlementTestsBase, IClassFixture<EnforcedApiFactory>
{
    public LegacyImportEnforcedTests(EnforcedApiFactory factory) : base(factory)
    {
    }

    [Theory]
    [InlineData(SubscriptionStatus.Active)]
    [InlineData(SubscriptionStatus.Inactive)]
    [InlineData(SubscriptionStatus.Suspended)]
    [InlineData(SubscriptionStatus.Cancelled)]
    [InlineData(SubscriptionStatus.Expired)]
    public async Task AShopImportedFromItsLegacyBlock_KeepsEverything_OncePlansAreEnforced(SubscriptionStatus old)
    {
        // Every one of these shops works today, whatever its old row says.
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        await Factory.AddOldSubscriptionAsync(tenant.Id, SubscriptionPlan.Basic, old, DateTime.UtcNow.AddDays(20));

        // What the platform does: its plan from /legacy/plans, the subscription from the block.
        var legacy = (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{tenant.Id}", ApiFactory.Json))!.Legacy!;
        var plan = (await platform.GetFromJsonAsync<LegacyPlanListDto>($"{V1}/legacy/plans", ApiFactory.Json))!.Items.Single(p => p.Code == legacy.PlanCode);
        await platform.PutEntitlementAsync(tenant.Id, new
        {
            version = 1,
            status = legacy.Status.ToString(),
            planCode = plan.Code,
            planName = plan.Name,
            validUntil = legacy.ValidUntil,
            blockAfter = legacy.ValidUntil!.Value.AddDays(7),
            limits = plan.Limits,
            features = plan.Features,
            issuedAt = DateTime.UtcNow
        });

        var owner = await OwnerAsync(tenant);
        (await owner.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
        for (var i = 0; i < 3; i++)
            (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.PostAsync("/api/inventory/import", CsvOfItems(5))).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.GetAsync("/api/reports/sales.xlsx")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.GetAsync("/api/audit-logs")).StatusCode.Should().Be(HttpStatusCode.OK);
        var (device, endpoint) = PushSubscription();
        (await owner.PostAsJsonAsync("/api/push/subscriptions", device)).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await LowStockPushReachesAsync(tenant, owner, endpoint)).Should().BeTrue();

        var current = await owner.GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);
        current!.Enforced.Should().BeTrue();
        current.Status.Should().Be(EntitlementStatus.Active);
        current.PlanCode.Should().Be("basic");
        current.Limits.Values.Should().OnlyContain(limit => limit == -1);
        current.Features.Should().BeEquivalentTo(AllFeatures);
    }

    [Theory]
    [InlineData(-3)]   // within the platform's grace days: it would have been PastDue, then Expired
    [InlineData(-700)] // long over: it would have been Expired at once
    public async Task AShopWhoseOldEndDateHasPassed_IsImportedWithoutAnEnd_AndWorks_OncePlansAreEnforced(int endedDaysAgo)
    {
        // The real clock here: the owner signs in. The shop works today, so its block has no end
        // date, and the platform lets such a shop run until the date its operator chooses. Had
        // the block carried the old date, the platform would have kept it and sent the shop a
        // lapsed entitlement: the second half shows what that one does to it.
        var platform = await Factory.PlatformAsync();
        var tenant = await platform.CreateTenantAsync();
        var ended = DateTime.UtcNow.AddDays(endedDaysAgo);
        await Factory.AddOldSubscriptionAsync(tenant.Id, SubscriptionPlan.Pro, SubscriptionStatus.Active, ended);

        var legacy = (await platform.GetFromJsonAsync<TenantStateDto>($"{V1}/tenants/{tenant.Id}", ApiFactory.Json))!.Legacy!;
        legacy.Status.Should().Be(EntitlementStatus.Active);
        legacy.ValidUntil.Should().BeNull("the date has passed and the shop works");

        var openEnd = DateTime.UtcNow.AddDays(40);
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(1, legacy.Status.ToString(), validUntil: legacy.ValidUntil ?? openEnd, blockAfter: openEnd.AddDays(7)));
        var owner = await OwnerAsync(tenant);
        (await owner.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);

        // What the old date would have become at the platform: Expired, with that date as its end.
        await platform.PutEntitlementAsync(tenant.Id, Entitlement(2, "Expired", validUntil: ended, blockAfter: ended));
        (await owner.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }
}
