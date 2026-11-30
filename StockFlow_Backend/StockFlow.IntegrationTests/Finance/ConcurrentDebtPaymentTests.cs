using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.IntegrationTests.Infrastructure;
using StockFlow.IntegrationTests.Inventory;
using Xunit;
using Xunit.Abstractions;

namespace StockFlow.IntegrationTests.Finance;

/// <summary>
/// Hai nhân viên cùng thu nợ 1 khách / cùng trả nợ 1 NCC ĐỒNG THỜI (TestServer xử lý song song, mỗi request một kết nối PostgreSQL).
/// Trước 30/11/2026: cả hai cùng qua bước "không vượt nợ" rồi ghi đè số nợ → thu thừa / mất một khoản (đã tái hiện 5/6 lần).
/// Sau khi thêm khoá lạc quan xmin cho mst_business_partners + IRetryOnConcurrencyConflict: lệnh sau chạy lại, đọc số nợ mới.
/// Mỗi ca lặp vài vòng vì xung đột phụ thuộc thời điểm.
/// </summary>
public sealed class ConcurrentDebtPaymentTests : InventoryTestBase
{
    private const int Rounds = 4;

    public ConcurrentDebtPaymentTests(IntegrationTestFixture fixture, ITestOutputHelper output) : base(fixture, output) { }

    private static async Task<ApiResult[]> SimultaneousAsync(params Func<Task<ApiResult>>[] calls)
    {
        using var gate = new SemaphoreSlim(0);
        var tasks = calls.Select(async c => { await gate.WaitAsync(); return await c(); }).ToArray();
        gate.Release(calls.Length);
        return await Task.WhenAll(tasks);
    }

    private Task<int> CustomerReceiptCountAsync() => QueryAsync(db =>
        db.TrxFinancialTransactions.CountAsync(t => t.PartnerId == Ids.KhHm01 && t.TxType == "RECEIPT" && t.Status != "CANCELLED"));

    private Task<decimal> PayableAsync() => QueryAsync(async db =>
        (await db.MstBusinessPartners.SingleAsync(p => p.PartnerId == Ids.Ncc01)).CurrentPayable ?? 0);

    [Fact(DisplayName = "INT-FIN-04-10 | Two staff collect the full debt at the same time")]
    public async Task INT_FIN_04_10_TwoFullReceiptsAtOnce()
    {
        var check = new Checks(Output);
        for (var round = 1; round <= Rounds; round++)
        {
            // Mỗi vòng: đặt thẳng nợ khách = 500.000 (POS chặn lập hóa đơn liên tiếp – PAY-016 – nên không lập hóa đơn mỗi vòng)
            await ArrangeDbAsync(async db =>
                (await db.MstBusinessPartners.SingleAsync(p => p.PartnerId == Ids.KhHm01)).CurrentDebt = 500_000m);
            Step($"Vòng {round}: nợ khách = 500.000");
            var receiptsBefore = await CustomerReceiptCountAsync();
            var a = await ClientAsync(TestDataSeeder.OpsK001);
            var b = await ClientAsync(TestDataSeeder.OpsK001);
            var amount = 500_000m;

            var results = await SimultaneousAsync(
                () => PostAsync(a, $"/api/customers/{Ids.KhHm01}/payments", new CreateCustomerPaymentRequest(amount, null, "CASH", null, null)),
                () => PostAsync(b, $"/api/customers/{Ids.KhHm01}/payments", new CreateCustomerPaymentRequest(amount, null, "CASH", null, null)));

            Actual($"Vòng {round}", results.Select(r => new { r.StatusCode, r.Body }));
            check.Equal($"Vòng {round}: đúng 1 lệnh thu thành công", 1, results.Count(r => r.IsSuccess));
            check.True($"Vòng {round}: lệnh còn lại báo vượt nợ hiện tại",
                results.Any(r => !r.IsSuccess && (r.Body ?? "").Contains("vượt quá nợ hiện tại")), string.Join(" | ", results.Select(r => r.Body)));
            check.Equal($"Vòng {round}: dư nợ khách", 0m, await DebtAsync(Ids.KhHm01));
            check.True($"Vòng {round}: không tạo phiếu thu thừa",
                await CustomerReceiptCountAsync() - receiptsBefore <= 1, "");
        }
        check.Assert();
    }

    [Fact(DisplayName = "INT-FIN-04-11 | Two partial receipts at the same time are both counted")]
    public async Task INT_FIN_04_11_TwoPartialReceiptsAtOnce()
    {
        var check = new Checks(Output);
        await SetStockAsync(K001, Ids.PTest, 1_000);
        var s = await ClientAsync(TestDataSeeder.SalesK001);
        await ArrangeInvoiceAsync(s, Pos(Ids.KhHm01, K001, "DEBT", 0m, new[] { (Ids.PTest, 50m, PTestPrice) }), "Ghi nợ 5.000.000");
        for (var round = 1; round <= Rounds; round++)
        {
            var before = await DebtAsync(Ids.KhHm01);
            var a = await ClientAsync(TestDataSeeder.OpsK001);
            var b = await ClientAsync(TestDataSeeder.OpsK001);
            var results = await SimultaneousAsync(
                () => PostAsync(a, $"/api/customers/{Ids.KhHm01}/payments", new CreateCustomerPaymentRequest(300_000m, null, "CASH", null, null)),
                () => PostAsync(b, $"/api/customers/{Ids.KhHm01}/payments", new CreateCustomerPaymentRequest(200_000m, null, "CASH", null, null)));
            Actual($"Vòng {round}", results.Select(r => new { r.StatusCode, r.Body }));
            check.Equal($"Vòng {round}: cả 2 lệnh thành công", 2, results.Count(r => r.IsSuccess));
            check.Equal($"Vòng {round}: dư nợ giảm đủ 500.000", before - 500_000m, await DebtAsync(Ids.KhHm01));
        }
        check.Assert();
    }

    [Fact(DisplayName = "INT-FIN-05-10 | Two staff pay the full supplier payable at the same time")]
    public async Task INT_FIN_05_10_TwoFullSupplierPaymentsAtOnce()
    {
        var check = new Checks(Output);
        await SetStockAsync(K001, Ids.PTest, 100, 10_000m);
        var a = await ClientAsync(TestDataSeeder.OpsK001);
        for (var round = 1; round <= Rounds; round++)
        {
            await ArrangePurchaseAsync(a, K001, "COMPLETED", (Ids.PTest, 50m, 10_000m)); // nợ NCC +500.000
            var payable = await PayableAsync();
            var b = await ClientAsync(TestDataSeeder.OpsK001);
            var results = await SimultaneousAsync(
                () => PostAsync(a, $"/api/suppliers/{Ids.Ncc01}/payments", new CreateSupplierPaymentRequest(payable, null, "CASH", null, null)),
                () => PostAsync(b, $"/api/suppliers/{Ids.Ncc01}/payments", new CreateSupplierPaymentRequest(payable, null, "CASH", null, null)));
            Actual($"Vòng {round}", results.Select(r => new { r.StatusCode, r.Body }));
            check.Equal($"Vòng {round}: đúng 1 lệnh trả thành công", 1, results.Count(r => r.IsSuccess));
            check.Equal($"Vòng {round}: nợ NCC", 0m, await PayableAsync());
        }
        check.Assert();
    }
}
