using StockFlow.Application.Features.Production.Queries;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Production;

/// <summary>
/// Nhu cầu NVL của kế hoạch theo phần chưa xuất kho (UC-PP-03 luồng 2a): phần chưa lập lệnh (định mức đang áp dụng)
/// + NVL các lệnh đang mở của kế hoạch chưa xuất. Lập lệnh 100% mà lệnh chưa đủ NVL thì kế hoạch vẫn báo thiếu,
/// và danh sách kế hoạch có số NVL thiếu để hiện cảnh báo "Thiếu NVL".
/// Dữ liệu: kế hoạch FG-01 × 100, định mức RM-01 × 2 / thành phẩm (cần 200), kho NVL K001.
/// </summary>
public class PlanMaterialShortageTests
{
    private static (TestStockFlowDbContext Db, int PlanId, int BomId) Arrange(decimal stock, string planStatus = ProductionPlanStatus.Approved)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        ProductionData.SeedProducts(db);
        var bomId = ProductionData.AddBom(db, ProductionData.Fg01, "V1", active: true);
        var today = DateOnly.FromDateTime(DateTime.Today);
        var planId = ProductionData.AddPlan(db, "KHSX-T1", planStatus, ProductionData.Fg01, today, today.AddDays(5));
        if (stock > 0) TestData.SetStock(db, TestData.K001, ProductionData.Rm01, stock, 1_000m);
        return (db, planId, bomId);
    }

    private static async Task<(decimal Remaining, decimal? Shortage, int Count)> Requirement(TestStockFlowDbContext db, int planId)
    {
        var user = CurrentUser.WithWarehouses(TestData.UserId, TestData.K001);
        var r = await new GetPlanMaterialRequirementsQueryHandler(db, user.Object)
            .Handle(new GetPlanMaterialRequirementsQuery(planId, TestData.K001), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        var line = Assert.Single(r.Value!.Materials);
        return (line.RemainingRequiredQty, line.RemainingShortageQty, r.Value.RemainingShortageCount);
    }

    private static async Task<int?> ListShortage(TestStockFlowDbContext db, int planId)
    {
        var r = await new GetProductionPlansQueryHandler(db).Handle(new GetProductionPlansQuery(null, null, null, null), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        return r.Value!.Single(p => p.ProductionPlanId == planId).MaterialShortageCount;
    }

    [Fact(DisplayName = "PlanShortage/01 – lập lệnh 100%, đã xuất 50/200, tồn 60: còn cần 150, thiếu 90; danh sách báo 1 NVL thiếu")]
    public async Task FullyOrdered_OrderNotIssued_StillShort()
    {
        var (db, planId, bomId) = Arrange(stock: 60);
        ProductionData.AddOrder(db, "LSX-1", ProductionOrderStatus.InProgress, bomId, planned: 100, issued: 50, planId: planId);

        var (remaining, shortage, count) = await Requirement(db, planId);
        Assert.Equal(150m, remaining);
        Assert.Equal(90m, shortage);
        Assert.Equal(1, count);
        Assert.Equal(1, await ListShortage(db, planId));
    }

    [Fact(DisplayName = "PlanShortage/02 – lập lệnh 40 chưa xuất + 60 chưa lập lệnh: còn cần 80 + 120 = 200, tồn 60 → thiếu 140")]
    public async Task PartlyOrdered_SumsOrderAndUnordered()
    {
        var (db, planId, bomId) = Arrange(stock: 60);
        ProductionData.AddOrder(db, "LSX-1", ProductionOrderStatus.NotStarted, bomId, planned: 40, issued: 0, planId: planId);

        var (remaining, shortage, _) = await Requirement(db, planId);
        Assert.Equal(200m, remaining);
        Assert.Equal(140m, shortage);
    }

    [Fact(DisplayName = "PlanShortage/03 – lệnh đã xuất đủ NVL: không còn cần, không thiếu dù tồn 0; danh sách 0")]
    public async Task FullyIssued_NoShortage()
    {
        var (db, planId, bomId) = Arrange(stock: 0);
        ProductionData.AddOrder(db, "LSX-1", ProductionOrderStatus.InProgress, bomId, planned: 100, issued: 200, planId: planId);

        var (remaining, shortage, count) = await Requirement(db, planId);
        Assert.Equal(0m, remaining);
        Assert.Equal(0m, shortage);
        Assert.Equal(0, count);
        Assert.Equal(0, await ListShortage(db, planId));
    }

    [Fact(DisplayName = "PlanShortage/04 – lệnh đã hoàn thành / đã hủy không còn cần NVL; phần hủy quay lại chưa lập lệnh")]
    public async Task CompletedAndCancelledOrders_Excluded()
    {
        var (db, planId, bomId) = Arrange(stock: 0);
        ProductionData.AddOrder(db, "LSX-1", ProductionOrderStatus.Completed, bomId, planned: 60, issued: 0, planId: planId);
        ProductionData.AddOrder(db, "LSX-2", ProductionOrderStatus.Cancelled, bomId, planned: 40, issued: 0, planId: planId);

        // Lệnh hoàn thành 60: không còn cần; lệnh hủy 40 → 40 chưa lập lệnh × 2 = 80
        var (remaining, shortage, _) = await Requirement(db, planId);
        Assert.Equal(80m, remaining);
        Assert.Equal(80m, shortage);
    }

    [Fact(DisplayName = "PlanShortage/05 – kế hoạch đã đóng: danh sách không tính cảnh báo (null)")]
    public async Task ClosedPlan_NotComputed()
    {
        var (db, planId, _) = Arrange(stock: 0, planStatus: ProductionPlanStatus.Closed);
        Assert.Null(await ListShortage(db, planId));
    }
}
