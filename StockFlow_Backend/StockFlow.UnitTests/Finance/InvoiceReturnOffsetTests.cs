using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Customers.Helpers;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Finance;

/// <summary>
/// Hàng khách trả "trừ vào công nợ" được trừ khỏi "còn cần thu" của hóa đơn gốc (InvoiceReturnOffset) khi thu nợ:
/// hóa đơn 250.000 ghi nợ hết, phiếu trả 100.000 trừ vào công nợ → dư nợ khách 150.000, hóa đơn còn cần thu 150.000.
/// </summary>
public class InvoiceReturnOffsetTests
{
    private const string Function = "InvoiceReturnOffset";

    /// <summary>KH-HM01 dư nợ 150.000; HD0001 = 2 × 100.000 + 0,5 × 100.000 = 250.000 chưa trả; phiếu trả TH0001 100.000.</summary>
    private static (TestStockFlowDbContext Db, int InvoiceId, int ReturnId) Sample(string returnStatus = "COMPLETED", decimal refunded = 0, decimal debt = 150_000)
    {
        var db = ReceiptData.Db(debt);
        var (invoiceId, _) = SalesData.AddInvoice(db, "HD0001", SalesData.KhHm01, TestData.K001, "COMPLETED", TestData.PTest, 2.5m, SalesData.PTestPrice);
        var ret = new TrxReturnRequest
        {
            ReturnCode = "TH0001", PartnerId = SalesData.KhHm01, SalesOrderId = invoiceId, WarehouseId = TestData.K001,
            CreatedBy = TestData.UserId, RequestDate = VietnamTime.Now, Status = returnStatus,
            TotalGoodsAmount = 100_000, DiscountAmount = 0, TotalAmount = 100_000, RefundAmount = refunded,
        };
        db.TrxReturnRequests.Add(ret);
        TestData.SaveAndDetach(db);
        return (db, invoiceId, ret.ReturnRequestId);
    }

    private static Task<Result<CustomerPaymentResultDto>> Pay(TestStockFlowDbContext db, decimal amount,
        List<CustomerPaymentAllocationRequest>? allocations = null) =>
        new CreateCustomerPaymentCommandHandler(db, ReceiptData.User().Object)
            .Handle(new CreateCustomerPaymentCommand(SalesData.KhHm01, new CreateCustomerPaymentRequest(amount, null, null, null, allocations)),
                CancellationToken.None);

    [Fact(DisplayName = "InvoiceReturnOffset/UTCID01 – hàng trả trừ công nợ 100.000: hóa đơn 250.000 còn cần thu 150.000")]
    [Trait("Function", Function)][Trait("UTCID", "InvoiceReturnOffset/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_ReturnToDebt_ReducesInvoiceRemaining()
    {
        var (db, invoiceId, _) = Sample();
        var offsets = await InvoiceReturnOffset.LoadAsync(db, new[] { invoiceId }, CancellationToken.None);
        var invoice = await db.TrxOrders.AsNoTracking().SingleAsync(o => o.OrderId == invoiceId);

        Assert.Equal(250_000m, invoice.OutstandingAmount);
        Assert.Equal(100_000m, offsets[invoiceId]);
        Assert.Equal(150_000m, InvoiceReturnOffset.Effective(invoice.OutstandingAmount, invoiceId, offsets));
    }

    [Fact(DisplayName = "InvoiceReturnOffset/UTCID02 – khách nợ thêm khoản khác (400.000): phân bổ 250.000 vào hóa đơn còn cần thu 150.000 bị từ chối")]
    [Trait("Function", Function)][Trait("UTCID", "InvoiceReturnOffset/UTCID02")][Trait("Type", "A")]
    public async Task UTCID02_AllocationOverEffective_Rejected()
    {
        var (db, invoiceId, _) = Sample(debt: 400_000);

        var r = await Pay(db, 250_000, new() { new(invoiceId, 250_000) });

        Assert.False(r.IsSuccess);
        Assert.Contains("vượt quá số còn cần thu (150.000", r.Error);
    }

    [Fact(DisplayName = "InvoiceReturnOffset/UTCID03 – thu đủ 150.000: hóa đơn đã thanh toán, dư nợ khách 0")]
    [Trait("Function", Function)][Trait("UTCID", "InvoiceReturnOffset/UTCID03")][Trait("Type", "N")]
    public async Task UTCID03_PayEffective_InvoicePaid()
    {
        var (db, invoiceId, _) = Sample();

        var r = await Pay(db, 150_000);

        Assert.True(r.IsSuccess, r.Error);
        var invoice = await db.TrxOrders.AsNoTracking().SingleAsync(o => o.OrderId == invoiceId);
        Assert.Equal("PAID", invoice.PaymentStatus);
        Assert.Equal(150_000m, ReceiptData.Tx(db, "TTHD0001").Amount);
        Assert.Equal(0m, ReceiptData.Debt(db));
        var offsets = await InvoiceReturnOffset.LoadAsync(db, new[] { invoiceId }, CancellationToken.None);
        Assert.Equal(0m, InvoiceReturnOffset.Effective(invoice.OutstandingAmount, invoiceId, offsets));
    }

    [Fact(DisplayName = "InvoiceReturnOffset/UTCID04 – phiếu trả đã hủy hoặc đã trả tiền khách đủ thì không trừ hóa đơn")]
    [Trait("Function", Function)][Trait("UTCID", "InvoiceReturnOffset/UTCID04")][Trait("Type", "B")]
    public async Task UTCID04_CancelledOrRefunded_NoOffset()
    {
        var (cancelledDb, cancelledInvoice, _) = Sample(returnStatus: "CANCELLED");
        Assert.Empty(await InvoiceReturnOffset.LoadAsync(cancelledDb, new[] { cancelledInvoice }, CancellationToken.None));

        var (refundedDb, refundedInvoice, _) = Sample(refunded: 100_000);
        var offsets = await InvoiceReturnOffset.LoadAsync(refundedDb, new[] { refundedInvoice }, CancellationToken.None);
        Assert.Equal(0m, offsets[refundedInvoice]);
    }
}
