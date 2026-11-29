using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Features.Production.Commands;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;
using StockFlow.Application.Features.Production.Queries;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Application.Features.Purchases.Queries;
using StockFlow.Domain.Entities;
using StockFlow.Infrastructure.Services;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Production.Orders;

/// <summary>
/// Nhập lại NVL thừa khi lệnh đã hoàn thành / kết thúc. Precondition: RM-01 tồn K001 = 50 (giá 5.000);
/// LSX0001 kế hoạch 10 FG-01 (định mức RM-01 × 2 → cần 20), đã xuất đủ 20; đã sản xuất 3 đạt + 1 lỗi rồi kết thúc lệnh.
/// Đã dùng = 20 × 4 / 10 = 8 → thừa 12.
/// </summary>
public class MaterialReturnTests
{
    private static async Task<(TestStockFlowDbContext Db, int OrderId, int RequirementId)> Arrange(bool complete = true)
    {
        var (db, bomId) = OrderSetup.Db();
        TestData.SetStock(db, TestData.K001, ProductionData.Rm01, 50, 5_000m);
        var (orderId, _, reqId) = ProductionData.AddOrder(db, "LSX0001", ProductionOrderStatus.NotStarted, bomId, planned: 10);

        var issue = new CreateMaterialIssueCommandHandler(db, OrderSetup.User().Object, new TransactionCodeGenerator(db), new InventoryLedger(db));
        var issued = await issue.Handle(new CreateMaterialIssueCommand(new CreateMaterialIssueRequest(
            orderId, TestData.K001, false, null, new List<CreateMaterialIssueItemRequest> { new(reqId, 20) })), CancellationToken.None);
        Assert.True(issued.IsSuccess, issued.Error);

        db.TrxProductionReports.Add(new TrxProductionReport
        {
            ProductionOrderId = orderId, ReportedBy = TestData.UserId, ProducedQty = 3, DefectQty = 1, ReportDate = DateTime.Now,
        });
        var order = await db.TrxProductionOrders.SingleAsync(o => o.ProductionOrderId == orderId);
        if (complete) order.MarkCompleted();
        TestData.SaveAndDetach(db);
        return (db, orderId, reqId);
    }

    private static ReturnProductionMaterialsCommandHandler Handler(TestStockFlowDbContext db) =>
        new(db, OrderSetup.User().Object, new InventoryLedger(db));

    private static ReturnProductionMaterialsCommand Return(int orderId, int reqId, decimal qty, string? reason = null) =>
        new(orderId, new ReturnProductionMaterialsRequest(new List<ReturnMaterialLineInput> { new(reqId, qty) }, reason));

    private static decimal Stock(TestStockFlowDbContext db) =>
        db.TrxInventoryBalances.AsNoTracking()
            .Where(b => b.WarehouseId == TestData.K001 && b.ProductId == ProductionData.Rm01)
            .Sum(b => b.Quantity ?? 0);

    [Fact(DisplayName = "MaterialReturn/01 – thừa = đã xuất 20 − đã dùng (3 đạt + 1 lỗi) × 2 = 8 → 12, nhập lại về K001")]
    public async Task Leftover_CountsAcceptedAndDefect()
    {
        var (db, orderId, _) = await Arrange();
        var r = await new GetMaterialLeftoversQueryHandler(db).Handle(new GetMaterialLeftoversQuery(orderId), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        var line = Assert.Single(r.Value!);
        Assert.Equal(20m, line.IssuedQty);
        Assert.Equal(8m, line.ConsumedQty);
        Assert.Equal(12m, line.LeftoverQty);
        Assert.Equal("Kho Tổng Gia Lâm", line.WarehouseNames);

        var list = await ProductionReader.OrderSummariesAsync(db.TrxProductionOrders, CancellationToken.None, db);
        Assert.Equal(1, list.Single(o => o.ProductionOrderId == orderId).LeftoverMaterialCount);
    }

    [Fact(DisplayName = "MaterialReturn/02 – nhập lại đủ 12: tồn 30 → 42, thẻ kho PRODUCTION_RETURN +12 giá 5.000, phiếu PN, hết thừa")]
    public async Task ReturnAll_AddsStockAndClearsLeftover()
    {
        var (db, orderId, reqId) = await Arrange();
        Assert.Equal(30m, Stock(db));

        var r = await Handler(db).Handle(Return(orderId, reqId, 12), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        db.ChangeTracker.Clear();

        Assert.Equal(42m, Stock(db));
        var card = Assert.Single(OrderSetup.Cards(db, ProductionStockOps.ReturnTransactionType));
        Assert.Equal(12m, card.Quantity);
        Assert.Equal(5_000m, card.TransactionPrice);

        var detail = r.Value!;
        Assert.Equal(0, detail.Summary.LeftoverMaterialCount);
        Assert.Equal(12m, Assert.Single(detail.Materials).ReturnedQty);
        Assert.Equal(20m, detail.Materials[0].IssuedQty); // đã xuất giữ nguyên tổng đã xuất
        var doc = Assert.Single(detail.Issues, i => i.IsReturn);
        Assert.StartsWith("PN", doc.IssueCode);
        Assert.Equal(12m, doc.TotalQuantity);

        var again = await Handler(db).Handle(Return(orderId, reqId, 1), CancellationToken.None);
        Assert.False(again.IsSuccess);
    }

    [Fact(DisplayName = "MaterialReturn/03 – nhập lại 10 < thừa 12: thiếu lý do thì chặn; có lý do thì 2 ghi hao hụt, hết thừa")]
    public async Task ReturnLess_RequiresReason_WritesOffRest()
    {
        var (db, orderId, reqId) = await Arrange();

        var noReason = await Handler(db).Handle(Return(orderId, reqId, 10), CancellationToken.None);
        Assert.False(noReason.IsSuccess);
        Assert.Contains("lý do", noReason.Error);

        var r = await Handler(db).Handle(Return(orderId, reqId, 10, "2 kg nhựa bị bẩn"), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        db.ChangeTracker.Clear();
        Assert.Equal(40m, Stock(db));
        var m = Assert.Single(r.Value!.Materials);
        Assert.Equal(10m, m.ReturnedQty);
        Assert.Equal(2m, m.WrittenOffQty);
        Assert.Equal(0, r.Value.Summary.LeftoverMaterialCount);
    }

    [Fact(DisplayName = "MaterialReturn/04 – nhập lại quá số thừa (13 > 12): chặn, tồn không đổi")]
    public async Task ReturnMoreThanLeftover_Rejected()
    {
        var (db, orderId, reqId) = await Arrange();
        var r = await Handler(db).Handle(Return(orderId, reqId, 13), CancellationToken.None);
        Assert.False(r.IsSuccess);
        Assert.Equal(30m, Stock(db));
    }

    [Fact(DisplayName = "MaterialReturn/05 – lệnh đang sản xuất: chưa cho nhập lại; danh sách không báo thừa")]
    public async Task InProgressOrder_Rejected()
    {
        var (db, orderId, reqId) = await Arrange(complete: false);
        var r = await Handler(db).Handle(Return(orderId, reqId, 12), CancellationToken.None);
        Assert.False(r.IsSuccess);
        var list = await ProductionReader.OrderSummariesAsync(db.TrxProductionOrders, CancellationToken.None, db);
        Assert.Equal(0, list.Single(o => o.ProductionOrderId == orderId).LeftoverMaterialCount);
    }

    [Fact(DisplayName = "MaterialReturn/06 – mã PN chung dãy với phiếu nhập hàng: có PN000005 → phiếu nhập lại PN000006, phiếu nhập hàng kế tiếp PN000007")]
    public async Task ReturnCode_SharesPurchaseReceiptNumbering()
    {
        var (db, orderId, reqId) = await Arrange();
        PurchaseData.SeedPartners(db);
        PurchaseData.AddReceipt(db, "PN000005", "COMPLETED", new[] { (TestData.PTest, 1m, 1_000m) });

        var r = await Handler(db).Handle(Return(orderId, reqId, 12), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("PN000006", Assert.Single(r.Value!.Issues, i => i.IsReturn).IssueCode);
        Assert.Equal("PN000007", await GoodsReceiptHelper.GenerateNextGoodsReceiptCodeAsync(db));
    }

    [Fact(DisplayName = "MaterialReturn/07 – màn Nhập hàng: phiếu PN nhập lại là 1 dòng (GrId âm, không NCC, cần trả 0, giá trị 12 × 5.000); lọc theo NCC thì không có; xem chi tiết đúng lệnh / SL / giá")]
    public async Task PurchaseList_ShowsProductionReturn()
    {
        var (db, orderId, reqId) = await Arrange();
        PurchaseData.SeedPartners(db);
        var returned = await Handler(db).Handle(Return(orderId, reqId, 10, "2 kg bẩn"), CancellationToken.None);
        Assert.True(returned.IsSuccess, returned.Error);
        var doc = Assert.Single(returned.Value!.Issues, i => i.IsReturn);

        var user = OrderSetup.User().Object;
        var list = await new GetPurchasesQueryHandler(db, user).Handle(new GetPurchasesQuery(), CancellationToken.None);
        Assert.True(list.IsSuccess, list.Error);
        var row = Assert.Single(list.Value!, p => p.Source == "PRODUCTION_RETURN");
        Assert.Equal(-doc.StockIssueId, row.GrId);
        Assert.Equal(doc.IssueCode, row.GrCode);
        Assert.Equal("LSX0001", row.ProductionOrderCode);
        Assert.Equal(0, row.PartnerId);
        Assert.Equal(0m, row.DebtAmount);
        Assert.Equal(10m, row.TotalQuantity);
        Assert.Equal(50_000m, row.TotalAmount);

        var bySupplier = await new GetPurchasesQueryHandler(db, user)
            .Handle(new GetPurchasesQuery(PartnerId: PurchaseData.Supplier1), CancellationToken.None);
        Assert.DoesNotContain(bySupplier.Value!, p => p.Source == "PRODUCTION_RETURN");
        var drafts = await new GetPurchasesQueryHandler(db, user).Handle(new GetPurchasesQuery(Status: "DRAFT"), CancellationToken.None);
        Assert.DoesNotContain(drafts.Value!, p => p.Source == "PRODUCTION_RETURN");

        var detail = await new GetProductionReturnByIdQueryHandler(db, user)
            .Handle(new GetProductionReturnByIdQuery(doc.StockIssueId), CancellationToken.None);
        Assert.True(detail.IsSuccess, detail.Error);
        Assert.Equal("LSX0001", detail.Value!.ProductionOrderCode);
        Assert.Equal("2 kg bẩn", detail.Value.Reason);
        var item = Assert.Single(detail.Value.Items);
        Assert.Equal(12m, item.SettledQty);
        Assert.Equal(10m, item.ReturnedQty);
        Assert.Equal(2m, item.WrittenOffQty);
        Assert.Equal(5_000m, item.UnitPrice);
        Assert.Equal(50_000m, item.Amount);

        var other = await new GetProductionReturnByIdQueryHandler(db, CurrentUser.WithWarehouses(TestData.UserId, TestData.K002).Object)
            .Handle(new GetProductionReturnByIdQuery(doc.StockIssueId), CancellationToken.None);
        Assert.False(other.IsSuccess);
    }
}
