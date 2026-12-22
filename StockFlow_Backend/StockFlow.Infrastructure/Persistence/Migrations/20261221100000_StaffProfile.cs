using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace StockFlow.Infrastructure.Persistence.Migrations;

[DbContext(typeof(StockFlowDbContext))]
[Migration("20261221100000_StaffProfile")]
public class StaffProfile : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("job_title", "sec_users", schema: "stockflow", maxLength: 100, nullable: true);
        migrationBuilder.AddColumn<int>("session_version", "sec_users", schema: "stockflow", nullable: false, defaultValue: 0);
        migrationBuilder.AddColumn<DateTime>("temporary_password_expires_at", "sec_users", schema: "stockflow",
            type: "timestamp with time zone", nullable: true);
        migrationBuilder.Sql("UPDATE stockflow.sec_users SET temporary_password_expires_at = NOW() + INTERVAL '24 hours' WHERE password_hash LIKE 'TEMP:%'");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("job_title", "sec_users", "stockflow");
        migrationBuilder.DropColumn("session_version", "sec_users", "stockflow");
        migrationBuilder.DropColumn("temporary_password_expires_at", "sec_users", "stockflow");
    }
}
