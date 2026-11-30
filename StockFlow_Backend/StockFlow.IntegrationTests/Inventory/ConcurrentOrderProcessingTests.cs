using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.PurchaseOrders.DTOs;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.IntegrationTests.Infrastructure;
using Xunit;
using Xunit.Abstractions;

namespace StockFlow.IntegrationTests.Inventory;

/// <summary>
/// Hai nhân viên cùng xử lý 1 chứng từ ĐỒNG THỜI (TestServer xử lý song song, mỗi request một kết nối PostgreSQL) – 30/11/2026:
/// - Cùng lập hóa đơn từ 1 đơn đặt hàng của khách: chỉ 1 hóa đơn (khoá lạc quan xmin trên trx_orders + chạy lại → thấy đơn đã xong).
///   Gồm cả ca trước đây lọt: hóa đơn không xuất kho ngay, khách trả đủ (không đụng tồn kho / công nợ).
/// - Cùng nhập hàng từ 1 phiếu đặt hàng nhập (1 người trả tiền luôn, 1 người chỉ ghi chú): chỉ 1 phiếu nhập
///   (so phiên bản phiếu đặt lúc mở + xmin trên trx_purchase_orders).
/// </summary>
public sealed class ConcurrentOrderProcessingTests : InventoryTestBase
{
    public ConcurrentOrderProcessingTests(IntegrationTestFixture fixture, ITestOutputHelper output) : base(fixture, output) { }

    private static async Task<ApiResult[]> SimultaneousAsync(params Func<Task<ApiResult>>[] calls)
    {
        using var gate = new SemaphoreSlim(0);
        var tasks = calls.Select(async c => { await gate.WaitAsync(); return await c(); }).ToArray();
        gate.Release(calls.Length);
        return await Task.WhenAll(tasks);
    }

    [Fact(DisplayName = "INT-SAL-30-10 | Two staff invoice the same sales booking at the same time")]
    public async Task INT_SAL_30_10_TwoInvoicesFromOneBooking()
    {
        var check = new Checks(Output);
        await SetStockAsync(K001, Ids.PTest, 1_000);
        var s = await ClientAsync(TestDataSeeder.SalesK001);
        // Vòng 1–2: hóa đơn không xuất kho ngay, khách trả đủ (ca trước đây lọt); vòng 3: xuất kho ngay.
        // Mỗi vòng SL khác nhau để tổng tiền khác nhau (tránh chặn bấm trùng 3 giây PAY-016 giữa các vòng).
        for (var round = 1; round <= 3; round++)
        {
            var qty = round;
            var lines = new[] { (Ids.PTest, (decimal)qty, PTestPrice) };
            var (bookingId, code) = await ArrangeBookingAsync(s, Booking(Ids.KhHm01, K001, lines), $"Vòng {round}: đơn đặt {qty} P-TEST");
            var s1 = await ClientAsync(TestDataSeeder.SalesK001);
            var s2 = await ClientAsync(TestDataSeeder.SalesK001);
            CreatePosOrderRequestFor(bookingId, lines, issueNow: round == 3, out var r1);
            CreatePosOrderRequestFor(bookingId, lines, issueNow: round == 3, out var r2);

            var results = await SimultaneousAsync(
                () => PostAsync(s1, "/api/orders/pos", r1),
                () => PostAsync(s2, "/api/orders/pos", r2));
            Actual($"Vòng {round}", results.Select(r => new { r.StatusCode, r.Body }));

            var invoices = await QueryAsync(db => db.TrxOrders.CountAsync(o => o.BookingOrderId == bookingId && o.Status == "COMPLETED"));
            check.Equal($"Vòng {round}: đúng 1 lệnh lập hóa đơn thành công ({code})", 1, results.Count(r => r.IsSuccess));
            check.Equal($"Vòng {round}: đúng 1 hóa đơn từ đơn đặt", 1, invoices);
        }
        check.Assert();
    }

    private void CreatePosOrderRequestFor(
        int bookingId, (int ProductId, decimal Qty, decimal Price)[] lines, bool issueNow,
        out Application.Features.Orders.DTOs.CreatePosOrderRequest request)
    {
        request = Pos(Ids.KhHm01, K001, "CASH", lines.Sum(l => l.Qty * l.Price), lines, bookingId);
        request.IssueStockNow = issueNow;
    }

    private async Task<(HttpClient T, int PoId, uint Version)> ArrangePoAsync(decimal qty)
    {
        await SetStockAsync(K001, Ids.PTest, 100, 10_000m);
        var t = await ClientAsync(TestDataSeeder.OpsK001);
        var res = await PostAsync(t, "/api/purchase-orders", new CreatePurchaseOrderRequest(K001, Ids.Ncc01, null, "ORDERED", null,
            new() { new PurchaseOrderItemRequest(Ids.PTest, qty, 13_000m) }));
        Assert.True(res.IsSuccess, $"Arrange PO: {res.StatusCode} {res.Body}");
        var poId = res.Int("poId");
        var version = await PoVersionAsync(t, poId);
        Step($"Arrange: phiếu đặt (id {poId}) ORDERED P-TEST {qty}, phiên bản {version}");
        return (t, poId, version);
    }

    private async Task<uint> PoVersionAsync(HttpClient client, int poId)
    {
        var detail = await GetAsync(client, $"/api/purchase-orders/{poId}");
        Assert.True(detail.IsSuccess, $"GET PO: {detail.StatusCode} {detail.Body}");
        return detail.Node!["version"]!.GetValue<uint>();
    }

    private ReceivePurchaseOrderRequest Receive(decimal qty, decimal paid, string? notes, uint? version) =>
        new(null, paid, "CASH", notes, new() { new ReceivePurchaseOrderLine(Ids.PTest, qty, 0m) }, version);

    private Task<int> ReceiptCountAsync(int poId) => QueryAsync(db => db.TrxGoodsReceipts.CountAsync(r => r.PurchaseOrderId == poId));

    [Fact(DisplayName = "INT-PUR-12-10 | Two staff receive the same purchase order at the same time (one pays, one adds a note)")]
    public async Task INT_PUR_12_10_TwoReceivesFromOnePo()
    {
        var check = new Checks(Output);
        for (var round = 1; round <= 3; round++)
        {
            // Nhận một phần (50/100) để phiếu đặt vẫn chờ nhập: người sau bị chặn vì đã có người xử lý, không phải vì phiếu đã xong
            var (t, poId, version) = await ArrangePoAsync(100m);
            var t2 = await ClientAsync(TestDataSeeder.OpsK001);
            var results = await SimultaneousAsync(
                () => PostAsync(t, $"/api/purchase-orders/{poId}/receive", Receive(50m, 650_000m, null, version)),
                () => PostAsync(t2, $"/api/purchase-orders/{poId}/receive", Receive(50m, 0m, "Hàng về đủ, kiểm sau", version)));
            Actual($"Vòng {round}", results.Select(r => new { r.StatusCode, r.Body }));

            check.Equal($"Vòng {round}: đúng 1 người nhập hàng thành công", 1, results.Count(r => r.IsSuccess));
            check.True($"Vòng {round}: người còn lại được báo phiếu đặt vừa được người khác xử lý",
                results.Any(r => !r.IsSuccess && (r.Body ?? "").Contains("vừa được người khác xử lý")),
                string.Join(" | ", results.Select(r => r.Body)));
            check.Equal($"Vòng {round}: đúng 1 phiếu nhập theo phiếu đặt", 1, await ReceiptCountAsync(poId));

            // Tải lại phiếu đặt (phiên bản mới) thì nhập tiếp phần còn lại được
            var fresh = await PoVersionAsync(t2, poId);
            var next = await PostAsync(t2, $"/api/purchase-orders/{poId}/receive", Receive(50m, 0m, null, fresh));
            check.Success(next);
        }
        check.Assert();
    }

    [Fact(DisplayName = "INT-PUR-12-11 | Receipt form opened from a purchase order that someone else has just received")]
    public async Task INT_PUR_12_11_StaleFormFromPo()
    {
        var (t, poId, version) = await ArrangePoAsync(100m);
        // Người A nhập hàng qua hộp thoại trên phiếu đặt
        var a = await PostAsync(t, $"/api/purchase-orders/{poId}/receive", Receive(40m, 0m, null, version));
        Assert.True(a.IsSuccess, $"A: {a.StatusCode} {a.Body}");

        // Người B mở form Nhập hàng theo phiếu đặt từ trước (phiên bản cũ) rồi mới bấm lưu tạm kèm ghi chú
        var b = await PostAsync(t, "/api/purchases", new CreatePurchaseRequest(
            K001, Ids.Ncc01, null, null, "DRAFT", 0m, "CASH", "Thêm ghi chú",
            new() { new CreatePurchaseItemRequest(Ids.PTest, 60m, 13_000m, 0m) },
            PurchaseOrderId: poId, PurchaseOrderVersion: version));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, b.StatusCode);
        check.True("Báo phiếu đặt vừa được người khác xử lý", (b.Body ?? "").Contains("vừa được người khác xử lý"), b.Body ?? "");
        check.Equal("Chỉ có phiếu nhập của A", 1, await ReceiptCountAsync(poId));
        check.Assert();
    }
}
