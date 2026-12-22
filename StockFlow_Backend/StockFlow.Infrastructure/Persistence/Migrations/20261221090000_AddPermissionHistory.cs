using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

namespace StockFlow.Infrastructure.Persistence.Migrations;

[DbContext(typeof(StockFlowDbContext))]
[Migration("20261221090000_AddPermissionHistory")]
public class AddPermissionHistory : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(name: "permission_history", schema: "stockflow",
            columns: t => new
            {
                id = t.Column<long>(nullable: false).Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                occurred_at = t.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                actor_id = t.Column<int>(nullable: false),
                actor = t.Column<string>(nullable: false),
                action = t.Column<string>(nullable: false),
                target = t.Column<string>(nullable: false),
                details = t.Column<string>(nullable: false)
            },
            constraints: t => t.PrimaryKey("PK_permission_history", h => h.id));
    }

    protected override void Down(MigrationBuilder migrationBuilder)
        => migrationBuilder.DropTable(name: "permission_history", schema: "stockflow");
}
