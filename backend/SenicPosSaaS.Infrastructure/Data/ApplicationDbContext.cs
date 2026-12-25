using Microsoft.EntityFrameworkCore;
using SenicPosSaaS.Application.Interfaces;
using SenicPosSaaS.Domain.Common;
using SenicPosSaaS.Domain.Entities;

namespace SenicPosSaaS.Infrastructure.Data;

public class ApplicationDbContext : DbContext
{
    private readonly ICurrentUser? _currentUser;

    /// <param name="currentUser">
    /// When a user is signed in, every query on tenant-owned data is limited to their tenant.
    /// Without one (startup seeding, login, tests) no tenant filter is applied.
    /// </param>
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options, ICurrentUser? currentUser = null)
        : base(options)
    {
        _currentUser = currentUser;
    }

    /// <summary>Read by the tenant query filters each time a query runs.</summary>
    private Guid? CurrentTenantId => _currentUser?.TenantId;

    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<InventoryItem> InventoryItems => Set<InventoryItem>();
    public DbSet<Customer> Customers => Set<Customer>();
    /// <summary>Legacy table, read only for the platform's import (see <see cref="Subscription"/>).</summary>
    public DbSet<Subscription> Subscriptions => Set<Subscription>();
    public DbSet<Tenant> Tenants => Set<Tenant>();
    public DbSet<TenantEntitlement> TenantEntitlements => Set<TenantEntitlement>();
    /// <summary>What the tenants platform announces; no tenant filter, it spans tenants.</summary>
    public DbSet<PlatformAnnouncement> PlatformAnnouncements => Set<PlatformAnnouncement>();
    public DbSet<User> Users => Set<User>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<OwnerRecovery> OwnerRecoveries => Set<OwnerRecovery>();
    public DbSet<SupportSession> SupportSessions => Set<SupportSession>();
    public DbSet<LoyaltyTransaction> LoyaltyTransactions => Set<LoyaltyTransaction>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<ShopSettings> ShopSettings => Set<ShopSettings>();

    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        StampTenant();
        var audit = AddAuditEntries();
        try
        {
            return await base.SaveChangesAsync(cancellationToken);
        }
        catch
        {
            RemoveAuditEntries(audit);
            throw;
        }
    }

    public override int SaveChanges()
    {
        StampTenant();
        var audit = AddAuditEntries();
        try
        {
            return base.SaveChanges();
        }
        catch
        {
            RemoveAuditEntries(audit);
            throw;
        }
    }

    /// <summary>
    /// Records who is making the pending changes: on the rows themselves (CreatedBy, UpdatedBy)
    /// and, for the changes listed in <see cref="AuditTrail"/>, as audit entries saved in the
    /// same transaction. Nothing is recorded when nobody is signed in (seeding, sign-in,
    /// background jobs).
    /// </summary>
    private List<AuditLog> AddAuditEntries()
    {
        if (_currentUser?.UserId is not { } userId || CurrentTenantId is not { } tenantId)
            return [];

        var author = userId.ToString();
        foreach (var entry in ChangeTracker.Entries<BaseEntity>())
        {
            if (entry.State == EntityState.Added) entry.Entity.CreatedBy ??= author;
            else if (entry.State == EntityState.Modified) entry.Entity.UpdatedBy = author;
        }

        var audit = AuditTrail.Collect(ChangeTracker, userId, tenantId);
        AuditLogs.AddRange(audit);
        return audit;
    }

    /// <summary>After a failed save, so that a retry does not record the same change twice.</summary>
    private void RemoveAuditEntries(List<AuditLog> audit)
    {
        foreach (var log in audit)
            Entry(log).State = EntityState.Detached;
    }

    /// <summary>
    /// New tenant-owned rows get the signed-in user's tenant, and a row can never be written
    /// into a different tenant than the one the user belongs to.
    /// </summary>
    private void StampTenant()
    {
        var tenantId = CurrentTenantId;
        if (tenantId == null) return;

        foreach (var entry in ChangeTracker.Entries<TenantEntity>())
        {
            if (entry.State == EntityState.Added && entry.Entity.TenantId == Guid.Empty)
                entry.Entity.TenantId = tenantId.Value;

            if (entry.State is EntityState.Added or EntityState.Modified && entry.Entity.TenantId != tenantId.Value)
                throw new InvalidOperationException("Attempted to write data that belongs to another tenant.");
        }
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Tenant isolation for every entity derived from TenantEntity.
        modelBuilder.Entity<Order>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<InventoryItem>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<Customer>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<User>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<LoyaltyTransaction>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<PushSubscription>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<AuditLog>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<ShopSettings>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<TenantEntitlement>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<OwnerRecovery>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        modelBuilder.Entity<SupportSession>().HasQueryFilter(e => CurrentTenantId == null || e.TenantId == CurrentTenantId);
        // The registry row of a tenant is that tenant's own: its id is the tenant id.
        modelBuilder.Entity<Tenant>().HasQueryFilter(e => CurrentTenantId == null || e.Id == CurrentTenantId);
        // OrderItem has no TenantId of its own; it follows its order.
        modelBuilder.Entity<OrderItem>().HasQueryFilter(e => CurrentTenantId == null || e.Order!.TenantId == CurrentTenantId);

        // Configure Order entity
        modelBuilder.Entity<Order>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId);
            entity.HasIndex(e => e.OrderNumber).IsUnique();
            entity.HasIndex(e => new { e.TenantId, e.ClientOrderId }).IsUnique();
            entity.HasIndex(e => new { e.TenantId, e.CreatedAt });
            entity.Property(e => e.OrderNumber).HasMaxLength(50).IsRequired();
            entity.Property(e => e.TotalAmount).HasPrecision(18, 2);
            entity.Property(e => e.DiscountAmount).HasPrecision(18, 2);
            entity.Property(e => e.TaxAmount).HasPrecision(18, 2);
            entity.Property(e => e.NetAmount).HasPrecision(18, 2);
            entity.Property(e => e.VatRatePercent).HasPrecision(5, 2);
            entity.Property(e => e.PointsDiscount).HasPrecision(18, 2);
            entity.Property(e => e.SoldByName).HasMaxLength(200);
            entity.Property(e => e.CancelReason).HasMaxLength(Order.CancelReasonMaxLength);
            entity.Property(e => e.SentByName).HasMaxLength(200);
            entity.Property(e => e.TillNetAmount).HasPrecision(18, 2);
            entity.Property(e => e.OverDiscountLimitPercent).HasPrecision(5, 2);

            entity.HasOne(e => e.Customer)
                .WithMany(c => c.Orders)
                .HasForeignKey(e => e.CustomerId)
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasMany(e => e.OrderItems)
                .WithOne(oi => oi.Order)
                .HasForeignKey(oi => oi.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure OrderItem entity
        modelBuilder.Entity<OrderItem>(entity =>
        {
            entity.Property(e => e.UnitCost).HasPrecision(18, 2);
            entity.Property(e => e.ListPrice).HasPrecision(18, 2);
            entity.HasKey(e => e.Id);
            entity.Property(e => e.UnitPrice).HasPrecision(18, 2);
            entity.Property(e => e.Discount).HasPrecision(18, 2);
            entity.Property(e => e.Subtotal).HasPrecision(18, 2);

            entity.HasOne(e => e.InventoryItem)
                .WithMany()
                .HasForeignKey(e => e.InventoryItemId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // Configure InventoryItem entity
        modelBuilder.Entity<InventoryItem>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId);
            entity.HasIndex(e => new { e.TenantId, e.Sku }).IsUnique();
            entity.HasIndex(e => new { e.TenantId, e.Barcode }).IsUnique();
            entity.Property(e => e.Sku).HasMaxLength(50).IsRequired();
            entity.Property(e => e.Name).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Description).HasMaxLength(1000);
            entity.Property(e => e.Barcode).HasMaxLength(50);
            entity.Property(e => e.Price).HasPrecision(18, 2);
            entity.Property(e => e.Cost).HasPrecision(18, 2);
            entity.Property(e => e.Category).HasMaxLength(100);
            entity.Property(e => e.ImageUrl).HasMaxLength(500);
            // Guards the stock level against simultaneous sales.
            entity.Property(e => e.RowVersion).IsRowVersion();
        });

        // Configure Customer entity
        modelBuilder.Entity<Customer>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId);
            // Email is optional; unique indexes ignore rows where it is null.
            entity.HasIndex(e => new { e.TenantId, e.Email }).IsUnique();
            entity.Property(e => e.FirstName).HasMaxLength(100).IsRequired();
            entity.Property(e => e.LastName).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Email).HasMaxLength(200);
            entity.Property(e => e.Phone).HasMaxLength(20);
            entity.Property(e => e.Address).HasMaxLength(500);
            // Guards the loyalty balance against simultaneous redemptions.
            entity.Property(e => e.RowVersion).IsRowVersion();
        });

        // The registry of tenants. The id is chosen by whoever registers the tenant, never generated.
        modelBuilder.Entity<Tenant>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.Name).HasMaxLength(200).IsRequired();
            entity.Property(e => e.TaxId).HasMaxLength(20);
            entity.Property(e => e.Email).HasMaxLength(200);
            entity.Property(e => e.Phone).HasMaxLength(50);
            entity.Property(e => e.Address).HasMaxLength(500);
            // Nullable, so that going back to an older version, which does not know the column,
            // can still add tenants. The unique index allows any number of nulls.
            entity.Property(e => e.LoginCode).HasMaxLength(20);
            entity.HasIndex(e => e.LoginCode).IsUnique();
        });

        // One entitlement per tenant
        modelBuilder.Entity<TenantEntitlement>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId).IsUnique();
            // Two pushes at once: the second must re-read and compare versions again.
            entity.Property(e => e.Version).IsConcurrencyToken();
            // Stored as text so the table can be read without knowing the enum's numbers.
            entity.Property(e => e.Status).HasConversion<string>().HasMaxLength(20);
            entity.Property(e => e.PlanCode).HasMaxLength(50).IsRequired();
            entity.Property(e => e.PlanName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Limits).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.Features).HasColumnType("jsonb").IsRequired();

            entity.HasOne<Tenant>()
                .WithOne()
                .HasForeignKey<TenantEntitlement>(e => e.TenantId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Announcements of the tenants platform. The id is the platform's, never generated.
        modelBuilder.Entity<PlatformAnnouncement>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
            // Two bodies at once: the second must re-read and compare versions again.
            entity.Property(e => e.Version).IsConcurrencyToken();
            entity.Property(e => e.Title).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Message).HasMaxLength(2000).IsRequired();
            // Stored as text so the table can be read without knowing the enum's numbers.
            entity.Property(e => e.Severity).HasConversion<string>().HasMaxLength(20);
            entity.Property(e => e.PlanCodes).HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.TenantIds).HasColumnType("jsonb").IsRequired();
            // What a shop's request reads: the announcements whose time has come.
            entity.HasIndex(e => e.StartsAt);
        });

        // Configure Subscription entity (legacy, see the entity)
        modelBuilder.Entity<Subscription>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId).IsUnique();
            entity.Property(e => e.TenantName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.MonthlyFee).HasPrecision(18, 2);
            entity.Property(e => e.PaymentReference).HasMaxLength(100);
        });

        // Configure User entity
        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.TenantId, e.Email }).IsUnique();
            entity.Property(e => e.Email).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Name).HasMaxLength(200).IsRequired();
            entity.Property(e => e.PasswordHash).HasMaxLength(500).IsRequired();
        });

        // Configure RefreshToken entity
        modelBuilder.Entity<RefreshToken>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TokenHash).IsUnique();
            entity.Property(e => e.TokenHash).HasMaxLength(64).IsRequired();

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });
        // A token is only reachable through its user, so it follows the user's tenant filter.
        modelBuilder.Entity<RefreshToken>().HasQueryFilter(e => CurrentTenantId == null || e.User!.TenantId == CurrentTenantId);

        // Links with which an owner sets a new password
        modelBuilder.Entity<OwnerRecovery>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TokenHash).IsUnique();
            entity.HasIndex(e => e.RequestId).IsUnique();
            entity.Property(e => e.TokenHash).HasMaxLength(64).IsRequired();
            entity.Property(e => e.Reason).HasMaxLength(500).IsRequired();

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Links with which the service provider's staff look at a shop, read-only
        modelBuilder.Entity<SupportSession>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TokenHash).IsUnique();
            entity.HasIndex(e => new { e.TenantId, e.CreatedAt });
            entity.Property(e => e.TokenHash).HasMaxLength(64).IsRequired();
            entity.Property(e => e.Actor).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Reason).HasMaxLength(500).IsRequired();
        });

        // Configure PushSubscription entity
        modelBuilder.Entity<PushSubscription>(entity =>
        {
            entity.HasKey(e => e.Id);
            // One row per browser, whoever is signed in on it.
            entity.HasIndex(e => e.Endpoint).IsUnique();
            entity.HasIndex(e => e.TenantId);
            entity.Property(e => e.Endpoint).HasMaxLength(1000).IsRequired();
            entity.Property(e => e.P256dh).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Auth).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Language).HasMaxLength(5).IsRequired();

            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // One row of settings per shop
        modelBuilder.Entity<ShopSettings>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.TenantId).IsUnique();
            entity.Property(e => e.ShopName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Address).HasMaxLength(500);
            entity.Property(e => e.Phone).HasMaxLength(20);
            entity.Property(e => e.TaxId).HasMaxLength(13);
            entity.Property(e => e.Branch).HasMaxLength(100);
            entity.Property(e => e.ReceiptFooter).HasMaxLength(500);
            entity.Property(e => e.VatRatePercent).HasPrecision(5, 2);
            entity.Property(e => e.BahtPerPoint).HasPrecision(18, 2);
            entity.Property(e => e.PointValueBaht).HasPrecision(18, 2);
            // The defaults are for the rows that exist, and for an older version that does not know
            // the columns. This version always writes its own value ("never generated"): otherwise a
            // 0 or a false of a new row would be taken for "not set" and become the default.
            entity.Property(e => e.CashierMaxDiscountPercent).HasPrecision(5, 2)
                .HasDefaultValue(Domain.Entities.ShopSettings.NoDiscountLimit).ValueGeneratedNever();
            entity.Property(e => e.CashierSeesOwnSales).HasDefaultValue(true).ValueGeneratedNever();
        });

        // Configure AuditLog entity
        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.TenantId, e.CreatedAt });
            entity.HasIndex(e => new { e.TenantId, e.EntityType, e.EntityId });
            // Stored as text so the table can be read without knowing the enum's numbers.
            entity.Property(e => e.Action).HasConversion<string>().HasMaxLength(20);
            entity.Property(e => e.EntityType).HasMaxLength(50).IsRequired();
            entity.Property(e => e.EntityLabel).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Actor).HasMaxLength(200);
            entity.Property(e => e.Changes).IsRequired();
            // No foreign key to the user or the record: the history must outlive both.
        });

        // Configure LoyaltyTransaction entity
        modelBuilder.Entity<LoyaltyTransaction>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.TenantId, e.CustomerId });
            entity.Property(e => e.Description).HasMaxLength(500).IsRequired();

            entity.HasOne(e => e.Customer)
                .WithMany()
                .HasForeignKey(e => e.CustomerId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
