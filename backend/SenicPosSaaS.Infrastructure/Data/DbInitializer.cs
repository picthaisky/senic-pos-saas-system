using Microsoft.EntityFrameworkCore;
using Npgsql;
using SenicPosSaaS.Application.Common;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Application.Services;
using SenicPosSaaS.Domain.Entities;
using SenicPosSaaS.Domain.Enums;

namespace SenicPosSaaS.Infrastructure.Data;

public static class DbInitializer
{
    /// <summary>The demo tenant every seeded row belongs to. It can be used as the tenant id when signing in.</summary>
    public static readonly Guid DemoTenantId = Guid.Parse("11111111-1111-1111-1111-111111111111");

    /// <summary>
    /// The demo tenant's shop code, easy to remember (people may type DEMO-SHOP). It has letters
    /// random codes never have, so no other shop can get it.
    /// </summary>
    public const string DemoLoginCode = "DEMOSHOP";

    /// <summary>How often a save that met an existing unique value (a shop code, mostly) is tried.</summary>
    private const int MaxAttempts = 3;

    /// <summary>
    /// Seeds demo data for local development. Demo users are only created when
    /// <paramref name="demoPassword"/> is configured (Seed:DemoPassword).
    /// </summary>
    public static async Task SeedAsync(ApplicationDbContext context, IPasswordHasher passwordHasher, string? demoPassword)
    {
        await SeedUsersAsync(context, passwordHasher, demoPassword);

        // Check if database already has data
        if (context.Tenants.Any(t => t.Id == DemoTenantId))
            return;

        var tenantId = DemoTenantId;

        // The demo shop and its plan. Version 0, like the entitlements made from the old
        // Subscriptions table, so anything the tenants platform pushes replaces it.
        context.Tenants.Add(new Tenant { Id = tenantId, Name = "Demo Restaurant", LoginCode = DemoLoginCode, CreatedAt = DateTime.UtcNow });
        context.TenantEntitlements.Add(new TenantEntitlement
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            Version = 0,
            Status = EntitlementStatus.Active,
            PlanCode = "pro",
            PlanName = "Pro",
            ValidUntil = DateTime.UtcNow.AddMonths(11),
            Features = System.Text.Json.JsonSerializer.Serialize(PlatformCatalog.FeatureKeys.Select(f => f.Key)),
            IssuedAt = DateTime.UtcNow,
            ReceivedAt = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow
        });

        // Seed Customers
        var customers = new[]
        {
            new Customer
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                FirstName = "John",
                LastName = "Doe",
                Email = "john.doe@example.com",
                Phone = "+66-81-234-5678",
                LoyaltyPoints = 150,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            },
            new Customer
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                FirstName = "Jane",
                LastName = "Smith",
                Email = "jane.smith@example.com",
                Phone = "+66-81-987-6543",
                LoyaltyPoints = 220,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            }
        };
        context.Customers.AddRange(customers);

        // Seed Inventory Items
        var inventoryItems = new[]
        {
            new InventoryItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                Sku = "FOOD-001",
                Name = "Pad Thai",
                Description = "Traditional Thai stir-fried noodles",
                Barcode = "8850999320014",
                Price = 120m,
                Cost = 50m,
                Quantity = 100,
                MinimumStock = 20,
                Category = "Main Course",
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            },
            new InventoryItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                Sku = "FOOD-002",
                Name = "Tom Yum Soup",
                Description = "Spicy and sour Thai soup",
                Barcode = "8850999320021",
                Price = 150m,
                Cost = 60m,
                Quantity = 80,
                MinimumStock = 15,
                Category = "Soup",
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            },
            new InventoryItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                Sku = "DRINK-001",
                Name = "Thai Iced Tea",
                Description = "Sweet and creamy Thai tea",
                Barcode = "8850999320038",
                Price = 45m,
                Cost = 15m,
                Quantity = 150,
                MinimumStock = 30,
                Category = "Beverage",
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            },
            new InventoryItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                Sku = "DESS-001",
                Name = "Mango Sticky Rice",
                Description = "Sweet sticky rice with fresh mango",
                Barcode = "8850999320045",
                Price = 80m,
                Cost = 30m,
                Quantity = 50,
                MinimumStock = 10,
                Category = "Dessert",
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            }
        };
        context.InventoryItems.AddRange(inventoryItems);

        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Creates the first Owner of the configured tenant, if that tenant has no users yet.
    /// Safe to run on every start: once the tenant has a user it does nothing, so leaving the
    /// settings in place can never reset a password or add a second account.
    /// Returns true when a user was created.
    /// </summary>
    public static async Task<bool> BootstrapOwnerAsync(ApplicationDbContext context, IPasswordHasher passwordHasher, BootstrapOptions options, ILoginCodeGenerator? loginCodes = null)
    {
        if (!options.IsConfigured)
            return false;

        if (options.TenantId is not { } tenantId || tenantId == Guid.Empty)
            throw new InvalidOperationException("Bootstrap:TenantId must be a GUID when Bootstrap:OwnerEmail is set.");
        if (options.OwnerPassword.Length < BootstrapOptions.MinimumPasswordLength)
            throw new InvalidOperationException($"Bootstrap:OwnerPassword must be at least {BootstrapOptions.MinimumPasswordLength} characters.");

        return await RetryDuplicatesAsync(context, () => BootstrapOwnerOnceAsync(context, passwordHasher, options, tenantId, loginCodes ?? new LoginCodeGenerator()));
    }

    /// <summary>
    /// Gives every tenant without a shop code one: those an older version of this API added
    /// after the migration that gave one to all the others. Returns how many got one.
    /// </summary>
    public static async Task<int> AssignMissingLoginCodesAsync(ApplicationDbContext context, ILoginCodeGenerator? loginCodes = null)
    {
        var assigned = 0;
        foreach (var id in await context.Tenants.Where(t => t.LoginCode == null).Select(t => t.Id).ToListAsync())
        {
            assigned += await RetryDuplicatesAsync(context, async () =>
            {
                var tenant = await context.Tenants.SingleOrDefaultAsync(t => t.Id == id && t.LoginCode == null);
                if (tenant == null) return 0;
                tenant.LoginCode = await NextLoginCodeAsync(context, loginCodes ?? new LoginCodeGenerator());
                return await context.SaveChangesAsync();
            });
        }
        return assigned;
    }

    private static Task<string> NextLoginCodeAsync(ApplicationDbContext context, ILoginCodeGenerator loginCodes) =>
        LoginCodeGenerator.NextFreeAsync(loginCodes, code => context.Tenants.AnyAsync(t => t.LoginCode == code));

    /// <summary>Starts again when another process saved the same unique value between the check and the save.</summary>
    private static async Task<T> RetryDuplicatesAsync<T>(ApplicationDbContext context, Func<Task<T>> attempt)
    {
        for (var number = 1; ; number++)
        {
            try
            {
                return await attempt();
            }
            catch (DbUpdateException exception) when (number < MaxAttempts && exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                context.ChangeTracker.Clear();
            }
        }
    }

    private static async Task<bool> BootstrapOwnerOnceAsync(ApplicationDbContext context, IPasswordHasher passwordHasher, BootstrapOptions options, Guid tenantId, ILoginCodeGenerator loginCodes)
    {
        if (context.Users.Any(u => u.TenantId == tenantId))
            return false;

        // Registered so that its users can sign in with a shop code, and so that the tenants
        // platform finds the shop when it lists the tenants to import.
        if (!context.Tenants.Any(t => t.Id == tenantId))
        {
            context.Tenants.Add(new Tenant
            {
                Id = tenantId,
                Name = $"Tenant {tenantId.ToString()[..8]}",
                LoginCode = await NextLoginCodeAsync(context, loginCodes),
                CreatedAt = DateTime.UtcNow
            });
        }

        context.Users.Add(new User
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            // Sign-in looks emails up in lower case.
            Email = options.OwnerEmail.Trim().ToLower(),
            Name = string.IsNullOrWhiteSpace(options.OwnerName) ? "Owner" : options.OwnerName.Trim(),
            PasswordHash = passwordHasher.Hash(options.OwnerPassword),
            Role = UserRole.Owner,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        return true;
    }

    /// <summary>One user per role: admin@, owner@, cashier@ and viewer@demo.test.</summary>
    private static async Task SeedUsersAsync(ApplicationDbContext context, IPasswordHasher passwordHasher, string? demoPassword)
    {
        if (string.IsNullOrEmpty(demoPassword) || context.Users.Any())
            return;

        foreach (var role in Enum.GetValues<UserRole>())
        {
            context.Users.Add(new User
            {
                Id = Guid.NewGuid(),
                TenantId = DemoTenantId,
                Email = $"{role.ToString().ToLower()}@demo.test",
                Name = $"Demo {role}",
                PasswordHash = passwordHasher.Hash(demoPassword),
                Role = role,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            });
        }

        await context.SaveChangesAsync();
    }
}
