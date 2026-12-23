using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SenicPosSaaS.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddOfflineSaleFactsAndCashierSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "CashierMaxDiscountPercent",
                table: "ShopSettings",
                type: "numeric(5,2)",
                precision: 5,
                scale: 2,
                nullable: false,
                defaultValue: 100m);

            migrationBuilder.AddColumn<bool>(
                name: "CashierSeesOwnSales",
                table: "ShopSettings",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "DeviceSoldAt",
                table: "Orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "MissingCustomerId",
                table: "Orders",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "OverDiscountLimitPercent",
                table: "Orders",
                type: "numeric(5,2)",
                precision: 5,
                scale: 2,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ReceivedAt",
                table: "Orders",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SentByName",
                table: "Orders",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "TillNetAmount",
                table: "Orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "ListPrice",
                table: "OrderItems",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CashierMaxDiscountPercent",
                table: "ShopSettings");

            migrationBuilder.DropColumn(
                name: "CashierSeesOwnSales",
                table: "ShopSettings");

            migrationBuilder.DropColumn(
                name: "DeviceSoldAt",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "MissingCustomerId",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "OverDiscountLimitPercent",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "ReceivedAt",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "SentByName",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "TillNetAmount",
                table: "Orders");

            migrationBuilder.DropColumn(
                name: "ListPrice",
                table: "OrderItems");
        }
    }
}
