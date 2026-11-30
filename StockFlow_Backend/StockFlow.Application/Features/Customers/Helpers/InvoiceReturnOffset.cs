using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.SalesReturns.Queries;

namespace StockFlow.Application.Features.Customers.Helpers;

/// <summary>
/// Tiền hàng khách trả được trừ vào công nợ, tính theo từng hóa đơn gốc.
/// Phiếu trả hàng "trừ vào công nợ" làm giảm dư nợ của khách nhưng không sửa cột Còn nợ (outstanding_amount) của
/// hóa đơn gốc; nên khi thu nợ / hiển thị "còn cần thu" phải trừ thêm phần này:
///   Phần trừ nợ của 1 phiếu trả = Cần trả khách − Đã trả tiền khách (phiếu trả hoàn thành, gắn hóa đơn)
///   Còn cần thu của hóa đơn     = max(0, Còn nợ đã lưu − Σ phần trừ nợ của các phiếu trả của hóa đơn)
/// Hủy phiếu trả (không còn COMPLETED) thì tự không trừ nữa. Không cần sửa dữ liệu cũ.
/// </summary>
public static class InvoiceReturnOffset
{
    /// <summary>Phần trừ nợ theo hóa đơn (khóa = OrderId); hóa đơn không có phiếu trả thì không có trong kết quả.</summary>
    public static async Task<Dictionary<int, decimal>> LoadAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> orderIds, CancellationToken ct)
    {
        if (orderIds.Count == 0) return new Dictionary<int, decimal>();
        var ids = orderIds.Distinct().ToList();
        var rows = await context.TrxReturnRequests.AsNoTracking()
            .Where(r => r.SalesOrderId != null && ids.Contains(r.SalesOrderId.Value) && r.Status == SalesReturnOps.Completed)
            .Select(r => new { OrderId = r.SalesOrderId!.Value, r.TotalAmount, r.RefundAmount })
            .ToListAsync(ct);
        return rows
            .GroupBy(r => r.OrderId)
            .ToDictionary(g => g.Key, g => g.Sum(r => Math.Max(0, r.TotalAmount - r.RefundAmount)));
    }

    /// <summary>Còn cần thu của hóa đơn sau khi trừ hàng trả vào công nợ.</summary>
    public static decimal Effective(decimal? storedOutstanding, decimal offset) =>
        Math.Max(0, (storedOutstanding ?? 0) - offset);

    /// <summary>Còn cần thu theo bảng phần trừ nợ đã tải (hóa đơn không có phiếu trả thì bằng Còn nợ đã lưu).</summary>
    public static decimal Effective(decimal? storedOutstanding, int orderId, IReadOnlyDictionary<int, decimal> offsets) =>
        Effective(storedOutstanding, offsets.TryGetValue(orderId, out var o) ? o : 0);
}
