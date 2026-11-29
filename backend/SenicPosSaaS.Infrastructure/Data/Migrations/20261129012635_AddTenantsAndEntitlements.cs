using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SenicPosSaaS.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddTenantsAndEntitlements : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Actor",
                table: "AuditLogs",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Tenants",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    TaxId = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Email = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Phone = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    Address = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedBy = table.Column<string>(type: "text", nullable: true),
                    UpdatedBy = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Tenants", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "TenantEntitlements",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Version = table.Column<long>(type: "bigint", nullable: false),
                    Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    PlanCode = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    PlanName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    ValidUntil = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    BlockAfter = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    Limits = table.Column<string>(type: "jsonb", nullable: false),
                    Features = table.Column<string>(type: "jsonb", nullable: false),
                    IssuedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ReceivedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedBy = table.Column<string>(type: "text", nullable: true),
                    UpdatedBy = table.Column<string>(type: "text", nullable: true),
                    TenantId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TenantEntitlements", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TenantEntitlements_Tenants_TenantId",
                        column: x => x.TenantId,
                        principalTable: "Tenants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_TenantEntitlements_TenantId",
                table: "TenantEntitlements",
                column: "TenantId",
                unique: true);

            // Every shop that already has data here gets a row in the registry. Until now a
            // tenant was only an id on its rows; its name comes from the old subscription, else
            // from the name it prints on receipts, else a placeholder the platform can replace.
            migrationBuilder.Sql("""
                INSERT INTO "Tenants" ("Id", "Name", "TaxId", "Phone", "Address", "CreatedAt")
                SELECT known."TenantId",
                       COALESCE(NULLIF(btrim(sub."TenantName"), ''), NULLIF(btrim(shop."ShopName"), ''), 'Tenant ' || left(known."TenantId"::text, 8)),
                       shop."TaxId", shop."Phone", shop."Address",
                       known."FirstSeen"
                FROM (
                    SELECT "TenantId", min("CreatedAt") AS "FirstSeen"
                    FROM (
                        SELECT "TenantId", "CreatedAt" FROM "Users"
                        UNION ALL SELECT "TenantId", "CreatedAt" FROM "Subscriptions"
                        UNION ALL SELECT "TenantId", "CreatedAt" FROM "ShopSettings"
                        UNION ALL SELECT "TenantId", "CreatedAt" FROM "InventoryItems"
                        UNION ALL SELECT "TenantId", "CreatedAt" FROM "Customers"
                        UNION ALL SELECT "TenantId", "CreatedAt" FROM "Orders"
                    ) AS seen
                    GROUP BY "TenantId"
                ) AS known
                LEFT JOIN "Subscriptions" sub ON sub."TenantId" = known."TenantId"
                LEFT JOIN "ShopSettings" shop ON shop."TenantId" = known."TenantId";
                """);

            // Each old subscription becomes an entitlement with version 0, so the first one the
            // tenants platform pushes (version 1) always replaces it. No limits, every feature
            // and no block date: a shop keeps working exactly as before. The old statuses were
            // numbers: 0 Active, 1 Inactive, 2 Suspended, 3 Cancelled, 4 Expired; the plans
            // 0 Basic, 1 Pro, 2 Enterprise. The Subscriptions table itself is left as it is.
            migrationBuilder.Sql("""
                INSERT INTO "TenantEntitlements"
                    ("Id", "TenantId", "Version", "Status", "PlanCode", "PlanName", "ValidUntil", "BlockAfter",
                     "Limits", "Features", "IssuedAt", "ReceivedAt", "CreatedAt")
                SELECT gen_random_uuid(), sub."TenantId", 0,
                       CASE sub."Status" WHEN 0 THEN 'Active' WHEN 1 THEN 'Suspended' WHEN 2 THEN 'Suspended' WHEN 3 THEN 'Cancelled' ELSE 'Expired' END,
                       CASE sub."Plan" WHEN 0 THEN 'basic' WHEN 1 THEN 'pro' ELSE 'enterprise' END,
                       CASE sub."Plan" WHEN 0 THEN 'Basic' WHEN 1 THEN 'Pro' ELSE 'Enterprise' END,
                       sub."EndDate", NULL,
                       '{}'::jsonb,
                       '["reports_export", "item_import", "audit_log", "push_notifications"]'::jsonb,
                       now(), now(), now()
                FROM "Subscriptions" sub;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "TenantEntitlements");

            migrationBuilder.DropTable(
                name: "Tenants");

            migrationBuilder.DropColumn(
                name: "Actor",
                table: "AuditLogs");
        }
    }
}
