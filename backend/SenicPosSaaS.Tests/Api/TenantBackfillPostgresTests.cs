using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;
using SenicPosSaaS.Infrastructure.Data;
using Testcontainers.PostgreSql;

namespace SenicPosSaaS.Tests.Api;

/// <summary>
/// The migration that introduces the tenant registry, run over a database that already holds
/// shops: every shop must be registered, each old subscription must become an entitlement that
/// changes nothing for the shop, and the old table must still be there.
/// </summary>
[Trait("Category", "Postgres")]
public class TenantBackfillPostgresTests : IAsyncLifetime
{
    private const string MigrationBefore = "AddOrderItemCost";

    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:16-alpine").Build();

    public Task InitializeAsync() => _postgres.StartAsync();

    public Task DisposeAsync() => _postgres.DisposeAsync().AsTask();

    private ApplicationDbContext NewContext() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>().UseNpgsql(_postgres.GetConnectionString()).Options);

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
            before.ShopSettings.AddRange(
                new ShopSettings { Id = Guid.NewGuid(), TenantId = subscribed, ShopName = "Name on receipts", TaxId = "0105556000011", Phone = "021234567", Address = "1 Road", CreatedAt = firstSeen },
                new ShopSettings { Id = Guid.NewGuid(), TenantId = settingsOnly, ShopName = "Corner Shop", CreatedAt = firstSeen });
            before.InventoryItems.Add(new InventoryItem { Id = Guid.NewGuid(), TenantId = itemsOnly, Sku = "A", Name = "Item", CreatedAt = firstSeen });
            await before.SaveChangesAsync();
        }

        await using var db = NewContext();
        await db.Database.MigrateAsync();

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

        var entitlements = await db.TenantEntitlements.ToDictionaryAsync(e => e.TenantId);
        entitlements.Keys.Should().BeEquivalentTo(new[] { subscribed, cancelled }, "only a shop that had a subscription gets one");
        var active = entitlements[subscribed];
        active.Version.Should().Be(0, "so that the platform's version 1 always wins");
        active.Status.Should().Be(EntitlementStatus.Active);
        active.PlanCode.Should().Be("pro");
        active.PlanName.Should().Be("Pro");
        active.ValidUntil.Should().Be(endDate);
        active.BlockAfter.Should().BeNull("nothing stopped a shop on a date before");
        EntitlementService.ReadLimits(active.Limits).Should().BeEmpty("no limit means unlimited");
        EntitlementService.ReadFeatures(active.Features).Should().BeEquivalentTo(PlatformCalls.AllFeatures);
        EntitlementService.AllowsWork(active, DateTime.UtcNow).Should().BeTrue();
        entitlements[cancelled].Status.Should().Be(EntitlementStatus.Cancelled);
        entitlements[cancelled].PlanCode.Should().Be("enterprise");

        // The old data is untouched.
        (await db.Subscriptions.CountAsync()).Should().Be(2);
        (await db.Subscriptions.SingleAsync(s => s.TenantId == subscribed)).MonthlyFee.Should().Be(599);
        (await db.Users.CountAsync()).Should().Be(5);
    }
}
