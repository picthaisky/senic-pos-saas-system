using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SenicPosSaaS.Infrastructure.Data.Migrations
{
    /// <summary>
    /// A shop code for every tenant, to sign in with instead of the tenant id, and the links with
    /// which an owner sets a new password. It only adds: the column may stay empty and the table
    /// is new, so an older version of the API still works on this database.
    /// </summary>
    public partial class AddLoginCodesAndOwnerRecoveries : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "LoginCode",
                table: "Tenants",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "OwnerRecoveries",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    TokenHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    ExpiresAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UsedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CancelledAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedBy = table.Column<string>(type: "text", nullable: true),
                    UpdatedBy = table.Column<string>(type: "text", nullable: true),
                    TenantId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_OwnerRecoveries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_OwnerRecoveries_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Tenants_LoginCode",
                table: "Tenants",
                column: "LoginCode",
                unique: true);

            // Every tenant already here gets its code, drawn as LoginCode.Generate draws one: each
            // character from the same set, and from the server's secure random numbers (which
            // gen_random_uuid() gives out, 122 bits at a time), so a code tells nothing about the
            // next. Each tenant keeps drawing until its code is free.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    alphabet CONSTANT text := '234679CDFGHJKMNPQRTVWXY';
                    shop record;
                    noise bytea;
                    code text;
                BEGIN
                    FOR shop IN SELECT "Id" FROM "Tenants" WHERE "LoginCode" IS NULL LOOP
                        LOOP
                            noise := sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));
                            SELECT string_agg(
                                       substr(alphabet, 1 + (get_byte(noise, 2 * i) * 256 + get_byte(noise, 2 * i + 1)) % length(alphabet), 1),
                                       '' ORDER BY i)
                                INTO code
                                FROM generate_series(0, 7) AS i;
                            EXIT WHEN NOT EXISTS (SELECT 1 FROM "Tenants" WHERE "LoginCode" = code);
                        END LOOP;
                        UPDATE "Tenants" SET "LoginCode" = code WHERE "Id" = shop."Id";
                    END LOOP;
                END $$;
                """);

            migrationBuilder.CreateIndex(
                name: "IX_OwnerRecoveries_RequestId",
                table: "OwnerRecoveries",
                column: "RequestId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_OwnerRecoveries_TokenHash",
                table: "OwnerRecoveries",
                column: "TokenHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_OwnerRecoveries_UserId",
                table: "OwnerRecoveries",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "OwnerRecoveries");

            migrationBuilder.DropIndex(
                name: "IX_Tenants_LoginCode",
                table: "Tenants");

            migrationBuilder.DropColumn(
                name: "LoginCode",
                table: "Tenants");
        }
    }
}
