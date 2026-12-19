using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace StockFlow.Infrastructure.Persistence.Migrations;

[DbContext(typeof(StockFlowDbContext))]
[Migration("20261219100000_ProductWeightPrecision")]
public partial class ProductWeightPrecision : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("ALTER TABLE stockflow.mst_products ALTER COLUMN weight TYPE numeric(21,5)");

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("ALTER TABLE stockflow.mst_products ALTER COLUMN weight TYPE numeric(18,2)");
}
