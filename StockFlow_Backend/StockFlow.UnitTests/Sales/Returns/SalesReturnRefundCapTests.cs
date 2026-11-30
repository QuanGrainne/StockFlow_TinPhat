using StockFlow.Application.Common;
using StockFlow.Application.Features.SalesReturns.Commands;
using StockFlow.Application.Features.SalesReturns.DTOs;
using StockFlow.Infrastructure.Services;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Sales.Returns;

/// <summary>
/// Trả hàng theo hóa đơn: chỉ hoàn tiền mặt trong phạm vi khách đã trả cho hóa đơn (SalesReturnOps.MaxCashRefundAsync);
/// phần còn lại của "Cần trả khách" trừ vào công nợ. HD0001 của KH-HM01 = 3 × 100.000 = 300.000.
/// </summary>
public class SalesReturnRefundCapTests
{
    private const string Function = "SalesReturnRefundCap";

    private static (TestStockFlowDbContext Db, int InvoiceId, int ItemId) Sample(decimal paid)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        SalesData.SeedCustomers(db, currentDebt: 300_000m - paid);
        var (invoiceId, itemId) = SalesData.AddInvoice(
            db, "HD0001", SalesData.KhHm01, TestData.K001, "COMPLETED", TestData.PTest, 3, SalesData.PTestPrice, paid: paid);
        return (db, invoiceId, itemId);
    }

    private static Task<Result<SalesReturnResultDto>> Return(TestStockFlowDbContext db, int invoiceId, int itemId, decimal qty, decimal refund)
    {
        var user = CurrentUser.WithWarehouses(TestData.UserId, TestData.K001);
        var handler = new SalesReturnCommandHandler(db, new TransactionCodeGenerator(db), user.Object);
        return handler.Handle(new CreateSalesReturnCommand(new CreateSalesReturnRequest
        {
            InvoiceId = invoiceId,
            RefundAmount = refund,
            PaymentMethod = "CASH",
            Items = new List<SalesReturnLineRequest> { new() { OrderItemId = itemId, Quantity = qty, ReturnPrice = SalesData.PTestPrice } },
        }), CancellationToken.None);
    }

    [Fact(DisplayName = "SalesReturnRefundCap/UTCID01 – hóa đơn khách chưa trả tiền: hoàn tiền mặt 300.000 bị chặn")]
    [Trait("Function", Function)][Trait("UTCID", "SalesReturnRefundCap/UTCID01")][Trait("Type", "A")]
    public async Task UTCID01_UnpaidInvoice_CashRefundRejected()
    {
        var (db, invoiceId, itemId) = Sample(paid: 0);

        var r = await Return(db, invoiceId, itemId, 3, 300_000);

        Assert.False(r.IsSuccess);
        Assert.Contains("Khách chưa trả tiền cho hóa đơn HD0001", r.Error);
    }

    [Fact(DisplayName = "SalesReturnRefundCap/UTCID02 – hóa đơn khách chưa trả tiền: trả hàng không hoàn tiền thì được, trừ hết vào công nợ")]
    [Trait("Function", Function)][Trait("UTCID", "SalesReturnRefundCap/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_UnpaidInvoice_OffsetToDebtAllowed()
    {
        var (db, invoiceId, itemId) = Sample(paid: 0);

        var r = await Return(db, invoiceId, itemId, 3, 0);

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(0m, db.MstBusinessPartners.Single(p => p.PartnerId == SalesData.KhHm01).CurrentDebt);
    }

    [Fact(DisplayName = "SalesReturnRefundCap/UTCID03 – khách đã trả 200.000: hoàn 250.000 bị chặn, hoàn 200.000 thì được")]
    [Trait("Function", Function)][Trait("UTCID", "SalesReturnRefundCap/UTCID03")][Trait("Type", "B")]
    public async Task UTCID03_PartiallyPaid_CapAtPaid()
    {
        var (db, invoiceId, itemId) = Sample(paid: 200_000);

        var over = await Return(db, invoiceId, itemId, 3, 250_000);
        Assert.False(over.IsSuccess);
        Assert.Contains("chỉ được hoàn tối đa 200", over.Error);

        var ok = await Return(db, invoiceId, itemId, 3, 200_000);
        Assert.True(ok.IsSuccess, ok.Error);
    }

    [Fact(DisplayName = "SalesReturnRefundCap/UTCID04 – trả 2 lần: lần 1 đã hoàn 200.000 (= số khách trả) thì lần 2 không hoàn tiền mặt được nữa")]
    [Trait("Function", Function)][Trait("UTCID", "SalesReturnRefundCap/UTCID04")][Trait("Type", "B")]
    public async Task UTCID04_SecondReturn_CapReducedByPreviousRefunds()
    {
        var (db, invoiceId, itemId) = Sample(paid: 200_000);
        var first = await Return(db, invoiceId, itemId, 2, 200_000);
        Assert.True(first.IsSuccess, first.Error);

        var second = await Return(db, invoiceId, itemId, 1, 100_000);

        Assert.False(second.IsSuccess);
        Assert.Contains("Khách chưa trả tiền cho hóa đơn HD0001", second.Error);
    }
}
