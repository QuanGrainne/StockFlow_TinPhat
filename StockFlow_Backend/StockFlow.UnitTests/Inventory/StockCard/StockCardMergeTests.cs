using StockFlow.Application.Common;
using StockFlow.Application.Features.Products.Queries;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Inventory.StockCard;

/// <summary>
/// Thẻ kho (GetProductStockCardQuery): một chứng từ trừ vào nhiều dòng tồn theo lô thì sổ tồn kho ghi nhiều dòng liền nhau,
/// màn thẻ kho phải gộp thành 1 dòng. Tình huống thật: CK000030 chuyển 50 ống SP004637 lấy từ 3 lô 25 + 24 + 1.
/// Thứ tự: mới nhất trước theo phút, cùng phút thì theo thứ tự ghi sổ (KK000024 rồi XH000005 trong phút 00:35).
/// </summary>
public class StockCardMergeTests
{
    private static TrxInventoryTransaction Card(int id, string type, string refType, int refId, decimal qty, decimal after, int? lotId, DateTime at) => new()
    {
        TransactionId = id,
        WarehouseId = TestData.K001,
        ProductId = TestData.PTest,
        LotId = lotId,
        TransactionType = type,
        ReferenceType = refType,
        ReferenceId = refId,
        Quantity = qty,
        BalanceAfter = after,
        UnitCost = 30_000m,
        TransactionDate = at,
        CreatedBy = TestData.UserId,
    };

    [Fact(DisplayName = "StockCard/UTCID01 – chuyển 50 lấy từ 3 lô (−25, −24, −1): thẻ kho hiện 1 dòng −50, tồn cuối 150; chứng từ khác không gộp")]
    [Trait("Function", "SF-FUNC-StockCard")]
    [Trait("UTCID", "StockCard/UTCID01")]
    [Trait("Type", "N")]
    public async Task UTCID01_SplitByLot_MergedIntoOneLine()
    {
        // Arrange: tồn K001 = 150 sau khi chuyển; trước đó bán 10 (HD) và nhập 10 (PN)
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        TestData.SetStock(db, TestData.K001, TestData.PTest, 150, 30_000m);
        var t0 = new DateTime(2026, 12, 22, 23, 0, 0);
        db.TrxInventoryTransactions.AddRange(
            Card(1, "INBOUND_RECEIPT", "GOODS_RECEIPT", 7, 10, 210, null, t0),
            Card(2, "ISSUE_SALE", "STOCK_ISSUE", 8, -10, 200, null, t0.AddMinutes(10)),
            Card(3, "TRANSFER_OUT", "TRANSFER", 9, -25, 175, 2, t0.AddMinutes(20)),
            Card(4, "TRANSFER_OUT", "TRANSFER", 9, -24, 151, 1, t0.AddMinutes(20).AddMilliseconds(5)),
            Card(5, "TRANSFER_OUT", "TRANSFER", 9, -1, 150, 18, t0.AddMinutes(20).AddMilliseconds(9)));
        await db.SaveChangesAsync();
        var handler = new GetProductStockCardQueryHandler(db, CurrentUser.WithWarehouses(TestData.UserId, TestData.K001).Object);

        // Act
        var result = await handler.Handle(new GetProductStockCardQuery(TestData.PTest, TestData.K001), CancellationToken.None);

        // Assert
        Assert.True(result.IsSuccess, result.Error);
        var rows = result.Value!;
        Assert.Equal(3, rows.Count);
        Assert.Equal("TRANSFER_OUT", rows[0].TransactionType);
        Assert.Equal(-50, rows[0].Quantity);
        Assert.Equal(150, rows[0].EndingBalance);
        Assert.Equal(5, rows[0].TransactionId);
        Assert.Equal(-10, rows[1].Quantity);
        Assert.Equal(200, rows[1].EndingBalance);
        Assert.Equal(10, rows[2].Quantity);
        Assert.Equal(210, rows[2].EndingBalance);
    }

    [Fact(DisplayName = "StockCard/UTCID02 – kiểm kho 00:35:08 (+100) rồi xuất hủy giờ phiếu 00:35:00 (−5): xuất hủy hiện trên kiểm kho, tồn cuối 245 → 250")]
    [Trait("Function", "SF-FUNC-StockCard")]
    [Trait("UTCID", "StockCard/UTCID02")]
    [Trait("Type", "N")]
    public async Task UTCID02_SameMinute_OrderedByEntry()
    {
        // Arrange: tồn K001 = 245 sau khi xuất hủy
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        TestData.SetStock(db, TestData.K001, TestData.PTest, 245, 30_000m);
        db.TrxInventoryTransactions.AddRange(
            Card(1, "STOCKTAKE_IN", "STOCKTAKE", 24, 100, 250, null, new DateTime(2026, 12, 23, 0, 35, 8)),
            Card(2, "DISPOSAL", "DISPOSAL", 5, -5, 245, null, new DateTime(2026, 12, 23, 0, 35, 0)));
        await db.SaveChangesAsync();
        var handler = new GetProductStockCardQueryHandler(db, CurrentUser.WithWarehouses(TestData.UserId, TestData.K001).Object);

        // Act
        var result = await handler.Handle(new GetProductStockCardQuery(TestData.PTest, TestData.K001), CancellationToken.None);

        // Assert: trước đây xếp theo giờ đầy đủ nên kiểm kho (00:35:08) đứng trên xuất hủy (00:35:00)
        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(new[] { "DISPOSAL", "STOCKTAKE_IN" }, result.Value!.Select(r => r.TransactionType));
        Assert.Equal(new[] { 245m, 250m }, result.Value!.Select(r => r.EndingBalance));
    }
}
