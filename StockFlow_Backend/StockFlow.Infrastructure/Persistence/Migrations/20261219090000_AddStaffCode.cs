using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace StockFlow.Infrastructure.Persistence.Migrations;

[DbContext(typeof(StockFlowDbContext))]
[Migration("20261219090000_AddStaffCode")]
public partial class AddStaffCode : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Null keeps the original ID-based code for existing and automatically numbered users.
        migrationBuilder.AddColumn<string>("staff_code", "sec_users", schema: "stockflow",
            type: "character varying(30)", maxLength: 30, nullable: true);
        migrationBuilder.CreateIndex("uq_sec_users_staff_code", "sec_users", "staff_code",
            schema: "stockflow", unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex("uq_sec_users_staff_code", "sec_users", "stockflow");
        migrationBuilder.DropColumn("staff_code", "sec_users", "stockflow");
    }
}
