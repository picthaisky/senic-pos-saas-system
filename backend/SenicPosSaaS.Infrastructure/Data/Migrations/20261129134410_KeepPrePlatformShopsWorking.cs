using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SenicPosSaaS.Infrastructure.Data.Migrations
{
    /// <summary>
    /// Makes the version-0 entitlements AddTenantsAndEntitlements made mean what its comment
    /// promised: a shop keeps working exactly as before, also once EnforceEntitlements is on.
    /// Data only. The platform never sends version 0, so its first push still replaces these.
    /// </summary>
    public partial class KeepPrePlatformShopsWorking : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Nothing in this product ever stopped a shop on Subscriptions.Status: sign-in looked
            // only at the user, and the old SubscriptionService only ever wrote Active. A shop
            // whose row says Inactive, Suspended, Cancelled or Expired works today, so its default
            // is Active, as its legacy block for the platform's import says (LegacyCatalog).
            migrationBuilder.Sql("""
                UPDATE "TenantEntitlements"
                SET "Status" = 'Active', "UpdatedAt" = now()
                WHERE "Version" = 0 AND "Status" <> 'Active';
                """);

            // A shop with users but no Subscriptions row (the old bootstrap made exactly that)
            // works today too, and got no entitlement from the old table. It gets the same
            // default: no limits, every feature, no dates, on no plan. Only shops that were here
            // before the platform (CreatedBy is null): one the platform registered waits for its push.
            migrationBuilder.Sql("""
                INSERT INTO "TenantEntitlements"
                    ("Id", "TenantId", "Version", "Status", "PlanCode", "PlanName", "ValidUntil", "BlockAfter",
                     "Limits", "Features", "IssuedAt", "ReceivedAt", "CreatedAt")
                SELECT gen_random_uuid(), tenant."Id", 0, 'Active', 'no-plan', 'No plan (no limits)', NULL, NULL,
                       '{}'::jsonb,
                       '["reports_export", "item_import", "audit_log", "push_notifications"]'::jsonb,
                       now(), now(), now()
                FROM "Tenants" tenant
                WHERE tenant."CreatedBy" IS NULL
                  AND EXISTS (SELECT 1 FROM "Users" u WHERE u."TenantId" = tenant."Id")
                  AND NOT EXISTS (SELECT 1 FROM "TenantEntitlements" e WHERE e."TenantId" = tenant."Id");
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Back to what AddTenantsAndEntitlements made: no default for a shop without a
            // subscription, and each default's status read from the old row as it read it.
            migrationBuilder.Sql("""
                DELETE FROM "TenantEntitlements" WHERE "Version" = 0 AND "PlanCode" = 'no-plan';
                """);
            migrationBuilder.Sql("""
                UPDATE "TenantEntitlements" e
                SET "Status" = CASE sub."Status" WHEN 0 THEN 'Active' WHEN 1 THEN 'Suspended' WHEN 2 THEN 'Suspended' WHEN 3 THEN 'Cancelled' ELSE 'Expired' END
                FROM "Subscriptions" sub
                WHERE e."Version" = 0 AND sub."TenantId" = e."TenantId";
                """);
        }
    }
}
