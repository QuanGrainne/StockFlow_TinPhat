using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace StockFlow.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class WidenAggregateMoneyColumnsPrecision : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<decimal>(
                name: "total_goods_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "return_fee",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "refund_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "refund_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_purchase_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_purchase_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "paid_amount",
                schema: "stockflow",
                table: "trx_payos_payments",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "amount",
                schema: "stockflow",
                table: "trx_payos_payments",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "sub_total",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "paid_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "outstanding_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_value",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "deposit_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_goods_receipts",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "amount",
                schema: "stockflow",
                table: "trx_financial_transactions",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "requested_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "approved_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "old_limit",
                schema: "stockflow",
                table: "trx_credit_limit_histories",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "new_limit",
                schema: "stockflow",
                table: "trx_credit_limit_histories",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "formula_value",
                schema: "stockflow",
                table: "mst_price_books",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "default_credit_limit",
                schema: "stockflow",
                table: "mst_debt_warning_settings",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "debt_amount_threshold",
                schema: "stockflow",
                table: "mst_debt_warning_settings",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_payable",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_debt",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "credit_limit",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "line_total",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_value",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(27,2)",
                precision: 27,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(18,2)",
                oldPrecision: 18,
                oldScale: 2);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<decimal>(
                name: "total_goods_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "return_fee",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "refund_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_return_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "refund_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_purchase_returns",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_purchase_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_purchase_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "paid_amount",
                schema: "stockflow",
                table: "trx_payos_payments",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "amount",
                schema: "stockflow",
                table: "trx_payos_payments",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "total_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "sub_total",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "paid_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "outstanding_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_value",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "deposit_amount",
                schema: "stockflow",
                table: "trx_orders",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldDefaultValue: 0m);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "trx_goods_receipts",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "amount",
                schema: "stockflow",
                table: "trx_financial_transactions",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "requested_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "approved_limit",
                schema: "stockflow",
                table: "trx_credit_limit_requests",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "old_limit",
                schema: "stockflow",
                table: "trx_credit_limit_histories",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "new_limit",
                schema: "stockflow",
                table: "trx_credit_limit_histories",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "formula_value",
                schema: "stockflow",
                table: "mst_price_books",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "default_credit_limit",
                schema: "stockflow",
                table: "mst_debt_warning_settings",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "debt_amount_threshold",
                schema: "stockflow",
                table: "mst_debt_warning_settings",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_payable",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "current_debt",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "credit_limit",
                schema: "stockflow",
                table: "mst_business_partners",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "line_total",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_value",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);

            migrationBuilder.AlterColumn<decimal>(
                name: "discount_amount",
                schema: "stockflow",
                table: "dtl_order_items",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(27,2)",
                oldPrecision: 27,
                oldScale: 2);
        }
    }
}
