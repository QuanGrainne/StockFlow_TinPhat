using StockFlow.Application.Features.Reports.DTOs;
using StockFlow.Application.Features.Reports.Helpers;
using StockFlow.Application.Features.Reports.Queries;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Reports;

/// <summary>Hoạt động gần đây (GetRecentActivitiesQuery): chứng từ hoàn thành tại kho được phân quyền, mới nhất trước.</summary>
public class RecentActivitiesTests
{
    private const string Function = "GetRecentActivities";
    private const int P1 = TestData.PTest;

    private static Task<StockFlow.Application.Common.Result<List<RecentActivityDto>>> Run(
        TestStockFlowDbContext db, int? warehouseId = null, int limit = 20, params int[] userWarehouses)
    {
        var user = CurrentUser.WithWarehouses(TestData.UserId, userWarehouses.Length == 0 ? new[] { TestData.K001 } : userWarehouses);
        return new GetRecentActivitiesQueryHandler(db, user.Object)
            .Handle(new GetRecentActivitiesQuery(warehouseId, limit), CancellationToken.None);
    }

    /// <summary>
    /// K001: HD1 05/11 hoàn thành, DH1 06/11 đặt hàng, DH2 06/11 đặt hàng đã hủy, HD2 07/11 đã hủy.
    /// K002: HD-K2 08/11 hoàn thành (người dùng chỉ có K001 → không thấy).
    /// </summary>
    private static TestStockFlowDbContext SampleDb()
    {
        var db = ReportData.Db();
        ReportData.AddOrder(db, "HD1", TestData.K001, ReportData.At(11, 5), "COMPLETED", new[] { (P1, 2m, 100_000m) });
        ReportData.AddOrder(db, "DH1", TestData.K001, ReportData.At(11, 6), "DRAFT", new[] { (P1, 1m, 50_000m) }, orderType: "BOOKING");
        ReportData.AddOrder(db, "DH2", TestData.K001, ReportData.At(11, 6, 11), "CANCELLED", new[] { (P1, 1m, 50_000m) }, orderType: "BOOKING");
        ReportData.AddOrder(db, "HD2", TestData.K001, ReportData.At(11, 7), "CANCELLED", new[] { (P1, 3m, 100_000m) });
        ReportData.AddOrder(db, "HD-K2", TestData.K002, ReportData.At(11, 8), "COMPLETED", new[] { (P1, 7m, 100_000m) });
        return db;
    }

    [Fact(DisplayName = "GetRecentActivities/UTCID01 – lịch sử tại kho được phân quyền, mới nhất trước; phiếu đã hủy vẫn giữ dòng tạo phiếu")]
    [Trait("Function", Function)][Trait("UTCID", "GetRecentActivities/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_AuthorizedWarehouses_NewestFirst()
    {
        using var db = SampleDb();

        var result = await Run(db);

        Assert.True(result.IsSuccess, result.Error);
        var list = result.Value!;
        // HD2 / DH2 đã hủy nhưng chưa có thời điểm hủy (UpdatedAt) → chỉ còn dòng tạo phiếu, không có dòng hủy
        Assert.Equal(new[] { "HD2", "DH2", "DH1", "HD1" }, list.Select(a => a.DocumentCode));
        Assert.Equal(
            new[] { RecentActivityType.Invoice, RecentActivityType.Booking, RecentActivityType.Booking, RecentActivityType.Invoice },
            list.Select(a => a.Type));
        Assert.All(list, a => Assert.False(a.Cancelled));
        Assert.All(list, a => Assert.Equal("Nhân viên kho 01", a.UserName));
        Assert.All(list, a => Assert.Equal(TestData.K001, a.WarehouseId));
        Assert.Equal(200_000m, list[3].Value);
    }

    [Fact(DisplayName = "GetRecentActivities/UTCID02 – lọc kho không được phân quyền thì từ chối (BR-04)")]
    [Trait("Function", Function)][Trait("UTCID", "GetRecentActivities/UTCID02")][Trait("Type", "A")]
    public async Task UTCID02_ForbiddenWarehouse_Fails()
    {
        using var db = SampleDb();

        var result = await Run(db, warehouseId: TestData.K002);

        Assert.False(result.IsSuccess);
        Assert.Equal(ReportScope.ForbiddenWarehouseMessage, result.Error);
    }

    [Fact(DisplayName = "GetRecentActivities/UTCID03 – giới hạn số dòng (limit) lấy các chứng từ mới nhất")]
    [Trait("Function", Function)][Trait("UTCID", "GetRecentActivities/UTCID03")][Trait("Type", "B")]
    public async Task UTCID03_Limit_TakesNewest()
    {
        using var db = SampleDb();

        var result = await Run(db, warehouseId: null, limit: 1, TestData.K001, TestData.K002);

        Assert.True(result.IsSuccess, result.Error);
        var only = Assert.Single(result.Value!);
        Assert.Equal("HD-K2", only.DocumentCode);
    }

    [Fact(DisplayName = "GetRecentActivities/UTCID05 – hủy hóa đơn thêm dòng hủy (người, thời điểm hủy), vẫn giữ dòng bán hóa đơn")]
    [Trait("Function", Function)][Trait("UTCID", "GetRecentActivities/UTCID05")][Trait("Type", "N")]
    public async Task UTCID05_CancelledInvoice_Listed()
    {
        using var db = SampleDb();
        var hd2 = db.TrxOrders.Single(o => o.OrderCode == "HD2");
        hd2.UpdatedAt = ReportData.At(11, 9);
        hd2.UpdatedBy = TestData.OtherUserId;
        TestData.SaveAndDetach(db);

        var result = await Run(db);

        Assert.True(result.IsSuccess, result.Error);
        var first = result.Value![0];
        Assert.Equal(("HD2", RecentActivityType.Invoice, true), (first.DocumentCode, first.Type, first.Cancelled));
        Assert.Equal(ReportData.At(11, 9), first.OccurredAt);
        Assert.Equal("Nhân viên kho 02", first.UserName);
        Assert.Equal(new[] { "HD2", "HD2", "DH2", "DH1", "HD1" }, result.Value!.Select(a => a.DocumentCode));
        Assert.Equal(new[] { true, false, false, false, false }, result.Value!.Select(a => a.Cancelled));
    }

    [Fact(DisplayName = "GetRecentActivities/UTCID04 – cuộn xem tiếp: before lấy các chứng từ từ mốc đó trở về trước")]
    [Trait("Function", Function)][Trait("UTCID", "GetRecentActivities/UTCID04")][Trait("Type", "N")]
    public async Task UTCID04_Before_ReturnsOlder()
    {
        using var db = SampleDb();
        var user = CurrentUser.WithWarehouses(TestData.UserId, TestData.K001);

        var result = await new GetRecentActivitiesQueryHandler(db, user.Object)
            .Handle(new GetRecentActivitiesQuery(null, 20, ReportData.At(11, 5)), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(new[] { "HD1" }, result.Value!.Select(a => a.DocumentCode));
    }
}
