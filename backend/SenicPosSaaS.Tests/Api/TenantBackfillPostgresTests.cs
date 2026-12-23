using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.DTOs;
using SenicPosSaaS.Application.DTOs.Platform;
using SenicPosSaaS.Application.DTOs.Subscription;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Infrastructure.Data;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The migrations that introduce the tenant registry, run over a database that already holds
/// shops: every shop must be registered, every shop someone can sign in to must get an
/// entitlement that changes nothing for it (also once plans are enforced), and the old table
/// must still be there.
/// </summary>
[Trait("Category", "Postgres")]
public class TenantBackfillPostgresTests : IAsyncLifetime
{
    /// <summary>The last migration before the tenant registry: a database of shops from before the platform.</summary>
    public const string MigrationBefore = "AddOrderItemCost";

    private readonly TestPostgres _postgres = new();

    public Task InitializeAsync() => _postgres.StartAsync();

    public Task DisposeAsync() => _postgres.DisposeAsync().AsTask();

    private ApplicationDbContext NewContext() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>().UseNpgsql(_postgres.ConnectionString).Options);

    [Fact]
    public async Task ExistingShops_AreRegistered_AndTheirSubscriptionsBecomeVersionZeroEntitlements()
    {
        var subscribed = Guid.NewGuid();   // has a subscription and settings: named by the subscription
        var settingsOnly = Guid.NewGuid(); // no subscription: named by what it prints on receipts
        var usersOnly = Guid.NewGuid();    // a freshly bootstrapped shop: only a user
        var itemsOnly = Guid.NewGuid();    // demo data without users
        var cancelled = Guid.NewGuid();
        var firstSeen = new DateTime(2025, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        var endDate = new DateTime(2027, 6, 30, 0, 0, 0, DateTimeKind.Utc);

        await using (var before = NewContext())
        {
            await before.GetService<IMigrator>().MigrateAsync(MigrationBefore);

            User UserOf(Guid tenant, DateTime created) => new()
            {
                Id = Guid.NewGuid(), TenantId = tenant, Email = $"owner-{Guid.NewGuid():N}@shop.test", Name = "Owner", PasswordHash = "x", Role = UserRole.Owner, CreatedAt = created
            };
            before.Users.AddRange(UserOf(subscribed, firstSeen.AddDays(5)), UserOf(subscribed, firstSeen), UserOf(settingsOnly, firstSeen), UserOf(usersOnly, firstSeen), UserOf(cancelled, firstSeen));
            before.Subscriptions.AddRange(
                new Subscription
                {
                    Id = Guid.NewGuid(), TenantId = subscribed, TenantName = "ร้านสมาชิก", Plan = SubscriptionPlan.Pro, Status = SubscriptionStatus.Active,
                    StartDate = firstSeen, EndDate = endDate, MonthlyFee = 599, CreatedAt = firstSeen.AddDays(1)
                },
                new Subscription
                {
                    Id = Guid.NewGuid(), TenantId = cancelled, TenantName = "  ", Plan = SubscriptionPlan.Enterprise, Status = SubscriptionStatus.Cancelled,
                    StartDate = firstSeen, EndDate = endDate, MonthlyFee = 1499, CreatedAt = firstSeen
                });
            before.InventoryItems.Add(new InventoryItem { Id = Guid.NewGuid(), TenantId = itemsOnly, Sku = "A", Name = "Item", CreatedAt = firstSeen });
            await before.SaveChangesAsync();
            // Written by hand: the entity has columns by now that this old database does not.
            foreach (var (tenant, name, taxId, phone, address) in new (Guid, string, string?, string?, string?)[]
            {
                (subscribed, "Name on receipts", "0105556000011", "021234567", "1 Road"),
                (settingsOnly, "Corner Shop", null, null, null)
            })
                await before.Database.ExecuteSqlAsync(
                    $"""
                    INSERT INTO "ShopSettings" ("Id", "TenantId", "ShopName", "TaxId", "Phone", "Address", "VatMode", "VatRatePercent", "BahtPerPoint", "PointValueBaht", "CreatedAt")
                    VALUES ({Guid.NewGuid()}, {tenant}, {name}, {taxId}, {phone}, {address}, 0, 7, 0, 0, {firstSeen})
                    """);
        }

        await using var db = NewContext();
        await db.Database.MigrateAsync();

        // Shops that saved their settings before these existed: nothing is limited, nothing hidden.
        (await db.ShopSettings.Select(s => new { s.CashierMaxDiscountPercent, s.CashierSeesOwnSales }).ToListAsync())
            .Should().HaveCount(2).And.OnlyContain(s => s.CashierMaxDiscountPercent == 100 && s.CashierSeesOwnSales);

        var tenants = await db.Tenants.ToDictionaryAsync(t => t.Id);
        tenants.Keys.Should().BeEquivalentTo(new[] { subscribed, settingsOnly, usersOnly, itemsOnly, cancelled });
        tenants[subscribed].Name.Should().Be("ร้านสมาชิก");
        tenants[subscribed].TaxId.Should().Be("0105556000011");
        tenants[subscribed].Phone.Should().Be("021234567");
        tenants[subscribed].Address.Should().Be("1 Road");
        tenants[subscribed].CreatedAt.Should().Be(firstSeen, "the earliest trace of the shop");
        tenants[settingsOnly].Name.Should().Be("Corner Shop");
        tenants[usersOnly].Name.Should().Be($"Tenant {usersOnly.ToString()[..8]}");
        tenants[itemsOnly].Name.Should().Be($"Tenant {itemsOnly.ToString()[..8]}");
        tenants[cancelled].Name.Should().Be($"Tenant {cancelled.ToString()[..8]}", "a blank name is no name");

        // Every shop someone can sign in to works today, so each gets a default that keeps it
        // working once plans are enforced: from its subscription, or on no plan without one.
        var entitlements = await db.TenantEntitlements.ToDictionaryAsync(e => e.TenantId);
        entitlements.Keys.Should().BeEquivalentTo(new[] { subscribed, cancelled, settingsOnly, usersOnly }, "every shop with users, none for data nobody can sign in to");
        var active = entitlements[subscribed];
        active.Version.Should().Be(0, "so that the platform's version 1 always wins");
        active.Status.Should().Be(EntitlementStatus.Active);
        active.PlanCode.Should().Be("pro");
        active.PlanName.Should().Be("Pro");
        active.ValidUntil.Should().Be(endDate);
        active.BlockAfter.Should().BeNull("nothing stopped a shop on a date before");
        EntitlementService.ReadLimits(active.Limits).Should().BeEmpty("no limit means unlimited");
        EntitlementService.ReadFeatures(active.Features).Should().BeEquivalentTo(PlatformCalls.AllFeatures);
        entitlements[cancelled].Status.Should().Be(EntitlementStatus.Active, "nothing ever stopped a shop on its old status");
        entitlements[cancelled].PlanCode.Should().Be("enterprise");
        foreach (var withoutSubscription in new[] { settingsOnly, usersOnly })
        {
            var entitlement = entitlements[withoutSubscription];
            (entitlement.Version, entitlement.Status, entitlement.PlanCode, entitlement.PlanName).Should().Be((0L, EntitlementStatus.Active, "no-plan", "No plan (no limits)"));
            entitlement.ValidUntil.Should().BeNull();
            entitlement.BlockAfter.Should().BeNull();
            EntitlementService.ReadLimits(entitlement.Limits).Should().BeEmpty();
            EntitlementService.ReadFeatures(entitlement.Features).Should().BeEquivalentTo(PlatformCalls.AllFeatures);
        }
        entitlements.Values.Should().OnlyContain(e => EntitlementService.AllowsWork(e, DateTime.UtcNow));

        // The old data is untouched.
        (await db.Subscriptions.CountAsync()).Should().Be(2);
        (await db.Subscriptions.SingleAsync(s => s.TenantId == subscribed)).MonthlyFee.Should().Be(599);
        (await db.Users.CountAsync()).Should().Be(5);
    }

    [Fact]
    public async Task TheVersionZeroEntitlement_AndTheLegacyBlockOfTheImport_ReadEveryOldSubscriptionAlike()
    {
        // The platform imports a shop from its legacy block (LegacyCatalog); the shop already holds
        // the version-0 entitlement the migration made from the same row. They must agree.
        // Paid periods still running and long over: neither ever stopped a shop.
        var endDates = new[] { new DateTime(2027, 6, 30, 0, 0, 0, DateTimeKind.Utc), new DateTime(2025, 1, 31, 0, 0, 0, DateTimeKind.Utc) };
        var plans = Enum.GetValues<SubscriptionPlan>().Append((SubscriptionPlan)7);
        var statuses = Enum.GetValues<SubscriptionStatus>().Append((SubscriptionStatus)9);
        var rows = plans.SelectMany(plan => statuses.SelectMany(status => endDates.Select(endDate => new Subscription
        {
            Id = Guid.NewGuid(), TenantId = Guid.NewGuid(), TenantName = $"{plan} {status}", Plan = plan, Status = status,
            StartDate = endDate.AddYears(-1), EndDate = endDate, MonthlyFee = 100, CreatedAt = endDate.AddYears(-1)
        }))).ToList();

        await using (var before = NewContext())
        {
            await before.GetService<IMigrator>().MigrateAsync(MigrationBefore);
            before.Subscriptions.AddRange(rows);
            await before.SaveChangesAsync();
        }

        await using var db = NewContext();
        await db.Database.MigrateAsync();

        var entitlements = await db.TenantEntitlements.ToDictionaryAsync(e => e.TenantId);
        entitlements.Should().HaveCount(rows.Count);
        foreach (var row in rows)
        {
            var entitlement = entitlements[row.TenantId];
            var plan = LegacyCatalog.PlanOf(row.Plan);
            (entitlement.PlanCode, entitlement.PlanName, entitlement.Status).Should().Be(
                (plan.Code, plan.Name, LegacyCatalog.StatusOf(row.Status)), $"plan {(int)row.Plan}, status {(int)row.Status}");
            entitlement.ValidUntil.Should().Be(row.EndDate);
            entitlement.BlockAfter.Should().BeNull();
            EntitlementService.ReadFeatures(entitlement.Features).Should().BeEquivalentTo(LegacyCatalog.Features());
            EntitlementService.ReadLimits(entitlement.Limits).Should().BeEmpty("the same as every limit at -1: unlimited");
            EntitlementService.AllowsWork(entitlement, DateTime.UtcNow).Should().BeTrue("every one of these shops works today");
        }
        LegacyCatalog.Plans.Select(p => p.Code).Should().Contain(entitlements.Values.Select(e => e.PlanCode).Distinct());
    }

    [Fact]
    public async Task OnADatabaseTheRegistryAlreadyCameTo_OnlyShopsFromBeforeThePlatform_GetAWorkingDefault_AndDownUndoesIt()
    {
        // KeepPrePlatformShopsWorking where AddTenantsAndEntitlements had already run, and the
        // platform had registered and pushed since.
        var bootstrapped = Guid.NewGuid(); // the bootstrap registered it (CreatedBy null): a user, no entitlement
        var registered = Guid.NewGuid();   // registered by the platform, its push still to come
        var nobody = Guid.NewGuid();       // from before, but nobody can sign in to it
        var oldDefault = Guid.NewGuid();   // version 0 from a cancelled subscription
        var pushed = Guid.NewGuid();       // the platform's own version 1, Suspended
        var created = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
        var endDate = new DateTime(2027, 6, 30, 0, 0, 0, DateTimeKind.Utc);
        const string LastBefore = "AddPlatformAnnouncements";

        await using (var before = NewContext())
        {
            await before.GetService<IMigrator>().MigrateAsync(LastBefore);
            // In SQL: the model already has columns that this older database does not.
            Task AddTenantAsync(Guid id, string? createdBy = null) => before.Database.ExecuteSqlAsync(
                $"""INSERT INTO "Tenants" ("Id", "Name", "CreatedAt", "CreatedBy") VALUES ({id}, 'Shop', {created}, {createdBy})""");
            User OwnerOf(Guid tenant) => new()
            {
                Id = Guid.NewGuid(), TenantId = tenant, Email = $"owner-{tenant:N}@shop.test", Name = "Owner", PasswordHash = "x", Role = UserRole.Owner, CreatedAt = created
            };
            TenantEntitlement EntitlementOf(Guid tenant, long version, EntitlementStatus status) => new()
            {
                Id = Guid.NewGuid(), TenantId = tenant, Version = version, Status = status, PlanCode = "pro", PlanName = "Pro", ValidUntil = endDate,
                Features = """["audit_log"]""", IssuedAt = created, ReceivedAt = created, CreatedAt = created
            };
            await AddTenantAsync(bootstrapped);
            await AddTenantAsync(registered, "admin@platform.test");
            await AddTenantAsync(nobody);
            await AddTenantAsync(oldDefault);
            await AddTenantAsync(pushed, "admin@platform.test");
            before.Users.AddRange(OwnerOf(bootstrapped), OwnerOf(registered), OwnerOf(oldDefault), OwnerOf(pushed));
            before.Subscriptions.Add(new Subscription
            {
                Id = Guid.NewGuid(), TenantId = oldDefault, TenantName = "Shop", Plan = SubscriptionPlan.Pro, Status = SubscriptionStatus.Cancelled,
                StartDate = created, EndDate = endDate, MonthlyFee = 599, CreatedAt = created
            });
            before.TenantEntitlements.AddRange(EntitlementOf(oldDefault, 0, EntitlementStatus.Cancelled), EntitlementOf(pushed, 1, EntitlementStatus.Suspended));
            await before.SaveChangesAsync();
        }

        await using (var db = NewContext())
        {
            await db.Database.MigrateAsync();

            var entitlements = await db.TenantEntitlements.AsNoTracking().ToDictionaryAsync(e => e.TenantId);
            entitlements.Keys.Should().BeEquivalentTo(new[] { bootstrapped, oldDefault, pushed }, "a shop the platform registered waits for its push");
            var fresh = entitlements[bootstrapped];
            (fresh.Version, fresh.Status, fresh.PlanCode, fresh.ValidUntil, fresh.BlockAfter).Should().Be((0L, EntitlementStatus.Active, "no-plan", (DateTime?)null, (DateTime?)null));
            EntitlementService.ReadFeatures(fresh.Features).Should().BeEquivalentTo(PlatformCalls.AllFeatures);
            var corrected = entitlements[oldDefault];
            (corrected.Status, corrected.PlanCode, corrected.ValidUntil).Should().Be((EntitlementStatus.Active, "pro", endDate), "only the status changes");
            EntitlementService.ReadFeatures(corrected.Features).Should().BeEquivalentTo(new[] { "audit_log" });
            (entitlements[pushed].Version, entitlements[pushed].Status).Should().Be((1L, EntitlementStatus.Suspended), "what the platform pushed is its decision");
        }

        await using (var db = NewContext())
        {
            await db.GetService<IMigrator>().MigrateAsync(LastBefore);

            var entitlements = await db.TenantEntitlements.AsNoTracking().ToDictionaryAsync(e => e.TenantId);
            entitlements.Keys.Should().BeEquivalentTo(new[] { oldDefault, pushed });
            entitlements[oldDefault].Status.Should().Be(EntitlementStatus.Cancelled);
            entitlements[pushed].Status.Should().Be(EntitlementStatus.Suspended);
        }
    }

    [Fact]
    public async Task EveryTenantAlreadyHere_GetsItsOwnShopCode_NothingElseChanges_AndTheOldVersionStillWorks()
    {
        const string LastBefore = "KeepPrePlatformShopsWorking";
        var created = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
        var ids = Enumerable.Range(0, 1500).Select(_ => Guid.NewGuid()).ToArray();
        const string Everything = """SELECT string_agg((to_jsonb(t) - 'LoginCode')::text, ',' ORDER BY t."Id") AS "Value" FROM "Tenants" t""";
        string before;

        await using (var db = NewContext())
        {
            await db.GetService<IMigrator>().MigrateAsync(LastBefore);
            await db.Database.ExecuteSqlAsync(
                $"""INSERT INTO "Tenants" ("Id", "Name", "Email", "CreatedAt", "CreatedBy") SELECT id, 'ร้าน ' || id, 'a@b.test', {created}, 'admin' FROM unnest({ids}) AS id""");
            before = await db.Database.SqlQueryRaw<string>(Everything).SingleAsync();
        }

        await using (var db = NewContext())
        {
            await db.Database.MigrateAsync();

            var codes = await db.Tenants.Select(t => t.LoginCode).ToListAsync();
            codes.Should().HaveCount(ids.Length).And.NotContainNulls().And.OnlyHaveUniqueItems();
            codes.Should().OnlyContain(code => code!.Length == LoginCode.Length && code.All(character => LoginCode.Alphabet.Contains(character)));
            for (var position = 0; position < LoginCode.Length; position++)
                codes.Select(code => code![position]).Distinct().Should().HaveCount(LoginCode.Alphabet.Length, "every character is drawn in every position");
            (await db.Database.SqlQueryRaw<string>(Everything).SingleAsync()).Should().Be(before);
            (await db.OwnerRecoveries.AnyAsync()).Should().BeFalse();

            // What an older version of the API writes, if it has to be put back on this database.
            foreach (var id in new[] { Guid.NewGuid(), Guid.NewGuid() })
                await db.Database.ExecuteSqlAsync($"""INSERT INTO "Tenants" ("Id", "Name", "CreatedAt") VALUES ({id}, 'Older version', {created})""");
            // This version gives those a code when it starts again.
            (await DbInitializer.AssignMissingLoginCodesAsync(db)).Should().Be(2);
            (await db.Tenants.Select(t => t.LoginCode).ToListAsync()).Should().NotContainNulls().And.OnlyHaveUniqueItems();
        }

        await using (var db = NewContext())
        {
            await db.GetService<IMigrator>().MigrateAsync(LastBefore);
            await db.Database.MigrateAsync();
            (await db.Tenants.CountAsync(t => t.LoginCode != null)).Should().Be(ids.Length + 2, "it can be undone and applied again");
        }
    }
}

/// <summary>
/// The API with plans enforced, on a database that held shops before the tenant registry
/// existed: their rows are written at <see cref="TenantBackfillPostgresTests.MigrationBefore"/>,
/// then every migration runs, as on the day this version is deployed over them.
/// </summary>
public class PrePlatformShopsFactory : EnforcedPostgresApiFactory
{
    public static readonly DateTime LongOver = new(2025, 1, 31, 17, 0, 0, DateTimeKind.Utc);
    public static readonly DateTime StillRunning = new(2027, 6, 30, 17, 0, 0, DateTimeKind.Utc);

    /// <summary>What the old bootstrap made: an Owner and nothing else, no subscription.</summary>
    public PlatformCalls.NewTenant Bootstrapped { get; } = NewShop();

    /// <summary>Active, its paid period long over: nobody ever renewed it, and it works.</summary>
    public PlatformCalls.NewTenant Lapsed { get; } = NewShop();

    /// <summary>A shop for each old status, its paid period still running.</summary>
    public IReadOnlyDictionary<SubscriptionStatus, PlatformCalls.NewTenant> ByStatus { get; } =
        Enum.GetValues<SubscriptionStatus>().ToDictionary(status => status, _ => NewShop());

    private static PlatformCalls.NewTenant NewShop()
    {
        var id = Guid.NewGuid();
        return new PlatformCalls.NewTenant(id, $"owner-{id:N}@old.test");
    }

    protected override async Task PrepareDatabaseAsync(ApplicationDbContext db)
    {
        await db.GetService<IMigrator>().MigrateAsync(TenantBackfillPostgresTests.MigrationBefore);

        using var scope = Services.CreateScope();
        var hash = scope.ServiceProvider.GetRequiredService<IPasswordHasher>().Hash(Password);
        var since = new DateTime(2024, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        foreach (var shop in ByStatus.Values.Append(Bootstrapped).Append(Lapsed))
        {
            db.Users.Add(new User
            {
                Id = Guid.NewGuid(), TenantId = shop.Id, Email = shop.OwnerEmail, Name = "Owner", PasswordHash = hash, Role = UserRole.Owner, IsActive = true, CreatedAt = since
            });
        }

        Subscription Old(PlatformCalls.NewTenant shop, SubscriptionStatus status, DateTime endDate) => new()
        {
            Id = Guid.NewGuid(), TenantId = shop.Id, TenantName = "Old shop", Plan = SubscriptionPlan.Pro, Status = status,
            StartDate = since, EndDate = endDate, MonthlyFee = 599, CreatedAt = since
        };
        db.Subscriptions.Add(Old(Lapsed, SubscriptionStatus.Active, LongOver));
        foreach (var (status, shop) in ByStatus)
            db.Subscriptions.Add(Old(shop, status, StillRunning));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        await db.Database.MigrateAsync();
    }
}

/// <summary>
/// The day plans are switched on, before the platform has pushed anything: every shop that was
/// here before the platform still works as it did, whatever its old subscription says, with its
/// paid period long over, and with no subscription at all.
/// </summary>
[Trait("Category", "Postgres")]
public class PrePlatformShopsEnforcedPostgresTests : EntitlementTestsBase, IClassFixture<PrePlatformShopsFactory>
{
    private readonly PrePlatformShopsFactory _shops;

    public PrePlatformShopsEnforcedPostgresTests(PrePlatformShopsFactory factory) : base(factory)
    {
        _shops = factory;
    }

    public static IEnumerable<object[]> Shops() =>
        new[] { "bootstrapped", "lapsed" }.Concat(Enum.GetNames<SubscriptionStatus>()).Select(name => new object[] { name });

    private PlatformCalls.NewTenant ShopNamed(string name) => name switch
    {
        "bootstrapped" => _shops.Bootstrapped,
        "lapsed" => _shops.Lapsed,
        _ => _shops.ByStatus[Enum.Parse<SubscriptionStatus>(name)]
    };

    [Theory]
    [MemberData(nameof(Shops))]
    public async Task AShopFromBeforeThePlatform_SignsInAndAddsUsersAndItems_OncePlansAreEnforced(string shop)
    {
        var owner = await OwnerAsync(ShopNamed(shop));

        (await owner.PostAsync("/api/auth/refresh", null)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await owner.PostAsJsonAsync("/api/users", NewUser())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.PostAsJsonAsync("/api/inventory", NewItem())).StatusCode.Should().Be(HttpStatusCode.Created);
        (await owner.GetAsync("/api/audit-logs")).StatusCode.Should().Be(HttpStatusCode.OK);
        var current = await owner.GetFromJsonAsync<CurrentSubscriptionDto>("/api/subscriptions/current", ApiFactory.Json);
        current!.Enforced.Should().BeTrue();
        current.Status.Should().Be(EntitlementStatus.Active);
        current.Limits.Values.Should().OnlyContain(limit => limit == -1);
        current.Features.Should().BeEquivalentTo(PlatformCalls.AllFeatures);
    }

    [Fact]
    public async Task WhatThePlatformReadsForTheImport_IsWhereEachShopIsToday()
    {
        var platform = await Factory.PlatformAsync();
        // What the block says of an end date depends on the day it is asked: between the two dates.
        Factory.Clock.UtcNow = OldSubscriptions.Today;
        Dictionary<Guid, TenantStateDto> tenants;
        try
        {
            tenants = (await platform.GetFromJsonAsync<PageDto<TenantStateDto>>($"{PlatformCalls.V1}/tenants?pageSize=200", ApiFactory.Json))!
                .Items.ToDictionary(t => t.TenantId);
        }
        finally
        {
            Factory.Clock.UtcNow = null;
        }

        var bootstrapped = tenants[_shops.Bootstrapped.Id];
        bootstrapped.Legacy.Should().BeNull("it never had a subscription");
        bootstrapped.Entitlement!.Version.Should().Be(0, "a default the product made: the platform's first push replaces it");
        (bootstrapped.Entitlement.Status, bootstrapped.Entitlement.PlanCode, bootstrapped.Entitlement.ValidUntil, bootstrapped.Entitlement.BlockAfter)
            .Should().Be(((EntitlementStatus?)EntitlementStatus.Active, "no-plan", (DateTime?)null, (DateTime?)null));

        // A date never stopped a shop, so one that has passed is no end: the block has none. The
        // default the migration made keeps the old date, which stops nothing (no block date), and
        // the block does not take its date from it.
        var lapsed = tenants[_shops.Lapsed.Id];
        lapsed.Legacy!.ValidUntil.Should().BeNull("the shop works today, and the platform would import a date that has passed as lapsed");
        lapsed.Entitlement!.ValidUntil.Should().Be(PrePlatformShopsFactory.LongOver);
        lapsed.Entitlement.BlockAfter.Should().BeNull();
        // A paid period that still runs is reported: the platform bills the renewal from it.
        foreach (var running in _shops.ByStatus.Values)
            tenants[running.Id].Legacy!.ValidUntil.Should().Be(PrePlatformShopsFactory.StillRunning);

        foreach (var shop in _shops.ByStatus.Values.Append(_shops.Lapsed))
        {
            var state = tenants[shop.Id];
            state.Legacy!.Status.Should().Be(EntitlementStatus.Active);
            state.Entitlement!.Version.Should().Be(0);
            (state.Entitlement.Status, state.Entitlement.PlanCode).Should().Be(((EntitlementStatus?)state.Legacy.Status, state.Legacy.PlanCode), "the default and the import agree");
        }
    }
}
