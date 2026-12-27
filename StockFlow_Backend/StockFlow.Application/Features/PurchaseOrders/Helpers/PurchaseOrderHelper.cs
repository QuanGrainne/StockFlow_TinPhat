using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.PurchaseOrders.DTOs;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PurchaseOrders.Helpers;

/// <summary>1 dòng phiếu nhập cần đối chiếu với phiếu đặt: SL giao = SL nhập kho + SL lỗi; giá null = không kiểm giá.</summary>
public record ReceiptLineCheck(int ProductId, decimal AcceptedQty, decimal DefectQty, decimal? UnitPrice = null, decimal? DiscountPercent = null)
{
    public decimal DeliveredQty => AcceptedQty + DefectQty;
}

public static class PurchaseOrderHelper
{
    public const string Draft = "DRAFT";
    public const string Ordered = "ORDERED";
    public const string Partial = "PARTIAL";
    public const string Completed = "COMPLETED";
    public const string Cancelled = "CANCELLED";
    private const string Sequence = "stockflow.seq_purchase_order";

    public static async Task<string> NextCodeAsync(IStockFlowDbContext context, CancellationToken ct)
    {
        var seq = await context.GetNextSequenceValueAsync(Sequence, ct);
        return $"PDN{seq:D6}";
    }

    /// <summary>Kiểm tra ngày giao dự kiến không được trước ngày đặt hàng.</summary>
    public static string? ValidateExpectedDate(DateOnly? expectedDate, DateTime? orderDate)
    {
        if (expectedDate.HasValue && orderDate.HasValue)
        {
            var orderDay = DateOnly.FromDateTime(orderDate.Value);
            if (expectedDate.Value < orderDay)
            {
                return "Ngày giao dự kiến không được trước ngày đặt hàng.";
            }
        }
        return null;
    }

    /// <summary>Kiểm tra dòng hàng; trả về thông báo lỗi hoặc null nếu hợp lệ.</summary>
    public static string? ValidateItems(List<PurchaseOrderItemRequest>? items)
    {
        if (items == null || items.Count == 0) return "Phiếu đặt hàng nhập phải có ít nhất 1 mặt hàng.";
        if (items.Any(i => i.Quantity <= 0)) return "Số lượng đặt phải lớn hơn 0.";
        if (items.Any(i => !StockQuantity.HasValidScale(i.Quantity)))
            return $"Số lượng đặt có {StockQuantity.ScaleMessage}.";
        if (items.Any(i => i.UnitPrice < 0)) return "Đơn giá không được âm.";
        if (items.Any(i => i.DiscountPercent is < 0 or > 100))
            return "Giảm giá từng dòng phải từ 0% đến 100%.";
        // Chặn số vô lý / tràn cột numeric trước khi ghi DB (trước đây lỗi 500, nay báo rõ giới hạn)
        if (items.Any(i => i.Quantity > PurchasePricing.MaxQuantity))
            return $"Số lượng đặt mỗi dòng không được vượt quá {PurchasePricing.MaxQuantity:N0}.";
        if (items.Any(i => i.UnitPrice > PurchasePricing.MaxUnitPrice))
            return $"Đơn giá đặt không được vượt quá {PurchasePricing.MaxUnitPrice:N0} đ.";
        if (items.GroupBy(i => i.ProductId).Any(g => g.Count() > 1)) return "Một mặt hàng chỉ được xuất hiện 1 dòng trong phiếu.";
        return null;
    }

    public static decimal LineTotal(decimal qty, decimal unitPrice, decimal discountPercent) =>
        Math.Round(qty * unitPrice * (1 - Math.Clamp(discountPercent, 0, 100) / 100m), 0, MidpointRounding.AwayFromZero);

    /// <summary>
    /// Thành tiền 1 dòng phiếu đặt để hiển thị: đã có phiếu nhập hoàn thành → theo SL đã nhập (SL đạt) × đơn giá đặt
    /// (nhập lệch so với SL đặt được chấp nhận, tiền theo thực nhập); chưa nhập gì → theo SL đặt.
    /// </summary>
    public static decimal ItemAmount(DtlPurchaseOrderItem item, decimal receivedQty, bool hasReceipts) =>
        LineTotal(hasReceipts ? receivedQty : item.OrderedQty, item.UnitPrice, item.DiscountPercent);

    /// <summary>Thành tiền hàng nhập ngoài phiếu đặt = SL đạt × đơn giá trên phiếu nhập (trừ chiết khấu dòng).</summary>
    public static decimal ReceiptLineAmount(DtlGoodsReceiptItem line) =>
        LineTotal(PurchaseStockOps.Quantity(line), line.UnitPrice ?? 0, line.DiscountPercent ?? 0);

    /// <summary>
    /// Tiền hàng / giảm giá / tổng cộng của phiếu đặt theo SL đã nhập (các dòng của phiếu nhập đã hoàn thành).
    /// Chưa có phiếu nhập hoàn thành → bằng giá trị đặt như lúc lập phiếu. Giá trị lưu trong DB (total_amount) không đổi.
    /// </summary>
    public static (decimal Goods, decimal Discount, decimal Total) AmountsByReceived(
        TrxPurchaseOrder po, IReadOnlyCollection<DtlGoodsReceiptItem> completedLines)
    {
        var hasReceipts = completedLines.Count > 0;
        var received = completedLines.GroupBy(l => l.ProductId)
            .ToDictionary(g => g.Key, g => g.Sum(PurchaseStockOps.Quantity));
        var orderedIds = po.DtlPurchaseOrderItems.Select(i => i.ProductId).ToHashSet();
        var goods = po.DtlPurchaseOrderItems.Sum(i => ItemAmount(i, received.GetValueOrDefault(i.ProductId), hasReceipts))
            + completedLines.Where(l => !orderedIds.Contains(l.ProductId)).Sum(ReceiptLineAmount);
        var discount = Math.Clamp(po.DiscountAmount, 0, goods);
        return (goods, discount, goods - discount);
    }

    /// <summary>Tổng phải trả NCC theo phiếu đặt = Σ thành tiền − giảm giá phiếu.</summary>
    public static (decimal Discount, decimal Total) ComputeTotal(List<PurchaseOrderItemRequest> items, decimal discount)
    {
        var goods = items.Sum(i => LineTotal(i.Quantity, i.UnitPrice, i.DiscountPercent));
        var applied = Math.Clamp(discount, 0, goods);
        return (applied, goods - applied);
    }

    /// <summary>
    /// Tính lại trạng thái phiếu đặt sau khi phiếu nhập liên kết thay đổi (gọi sau SaveChanges của phiếu nhập).
    /// Chưa nhập → Đã đặt hàng; nhập chưa đủ → Nhập một phần; đủ mọi dòng → Hoàn thành.
    /// </summary>
    public static async Task RecalculateStatusAsync(IStockFlowDbContext context, int? poId, CancellationToken ct)
    {
        if (!poId.HasValue) return;
        var po = await context.TrxPurchaseOrders
            .Include(p => p.DtlPurchaseOrderItems)
            .FirstOrDefaultAsync(p => p.PoId == poId.Value, ct);
        if (po == null || po.Status == Cancelled || po.Status == Draft) return;

        var lines = await context.DtlGoodsReceiptItems.AsNoTracking()
            .Where(i => i.Gr.PurchaseOrderId == po.PoId && i.Gr.Status == "COMPLETED")
            .ToListAsync(ct);
        var received = lines.GroupBy(i => i.ProductId).ToDictionary(g => g.Key, g => g.Sum(PurchaseStockOps.Quantity));

        var anyReceived = received.Values.Any(q => q > 0);
        var allReceived = po.DtlPurchaseOrderItems.All(i => received.GetValueOrDefault(i.ProductId) >= i.OrderedQty);

        po.Status = !anyReceived ? Ordered : allReceived ? Completed : Partial;
        await context.SaveChangesAsync(ct);
    }

    /// <summary>SL đặt theo từng mặt hàng của phiếu đặt (ghi vào ordered_qty của dòng phiếu nhập theo phiếu đặt).</summary>
    public static async Task<Dictionary<int, decimal>> OrderedQtyByProductAsync(
        IStockFlowDbContext context, int? poId, CancellationToken ct)
    {
        if (!poId.HasValue) return new Dictionary<int, decimal>();
        return await context.DtlPurchaseOrderItems.AsNoTracking()
            .Where(i => i.PoId == poId.Value)
            .GroupBy(i => i.ProductId)
            .Select(g => new { g.Key, Qty = g.Sum(i => i.OrderedQty) })
            .ToDictionaryAsync(x => x.Key, x => x.Qty, ct);
    }

    /// <summary>
    /// Kiểm tra dòng phiếu nhập theo phiếu đặt. Phiếu nhập theo phiếu đặt không được tự đổi nội dung đặt hàng:
    /// - Chỉ nhập mặt hàng có trong phiếu đặt.
    /// - Đơn giá / % giảm giá dòng phải đúng như phiếu đặt.
    /// - SL còn phải nhập = SL đặt − SL đã nhập kho ở các phiếu nhập hoàn thành khác.
    ///   + SL nhập kho không vượt SL còn phải nhập (tổng nhập kho không vượt SL đặt).
    ///   + SL giao (SL nhập kho + SL lỗi) không vượt SL còn phải nhập. Riêng khi sửa / hoàn thành phiếu đã có:
    ///     được giữ SL giao cũ (sau đó NCC đã giao bù hàng lỗi ở phiếu khác làm SL còn phải nhập giảm), chỉ chặn tăng thêm.
    /// Muốn thêm hàng / đổi giá / nhận nhiều hơn thì sửa phiếu đặt trước.
    /// <paramref name="currentLines"/>: các dòng đang lưu của phiếu nhập đang sửa / hoàn thành (null khi tạo mới) —
    /// mặt hàng hoặc giá đã có sẵn trên phiếu (dữ liệu cũ trước khi có ràng buộc này) vẫn được giữ.
    /// Dòng có <c>UnitPrice</c> null thì bỏ qua kiểm giá (dùng khi hoàn thành phiếu tạm đã kiểm lúc lưu).
    /// Trả về thông báo lỗi hoặc null nếu hợp lệ.
    /// </summary>
    public static async Task<string?> ValidateReceiptLinesAsync(
        IStockFlowDbContext context,
        int poId,
        string? poCode,
        IReadOnlyCollection<ReceiptLineCheck> lines,
        int? excludeGrId,
        IReadOnlyCollection<DtlGoodsReceiptItem>? currentLines,
        CancellationToken ct)
    {
        var orderItems = await context.DtlPurchaseOrderItems.AsNoTracking()
            .Include(i => i.Product)
            .Where(i => i.PoId == poId)
            .ToListAsync(ct);
        var orderByProduct = orderItems.GroupBy(i => i.ProductId).ToDictionary(g => g.Key, g => g.First());
        var orderedQty = orderItems.GroupBy(i => i.ProductId).ToDictionary(g => g.Key, g => g.Sum(i => i.OrderedQty));

        // SL đã nhập kho theo phiếu đặt ở các phiếu nhập hoàn thành khác (không tính phiếu đang sửa)
        var receivedLines = await context.DtlGoodsReceiptItems.AsNoTracking()
            .Where(i => i.Gr.PurchaseOrderId == poId && i.Gr.Status == "COMPLETED"
                        && (!excludeGrId.HasValue || i.GrId != excludeGrId.Value))
            .ToListAsync(ct);
        var received = receivedLines.GroupBy(i => i.ProductId).ToDictionary(g => g.Key, g => g.Sum(PurchaseStockOps.Quantity));

        var keptProducts = currentLines?.Select(l => l.ProductId).ToHashSet() ?? new HashSet<int>();
        var code = string.IsNullOrWhiteSpace(poCode) ? $"#{poId}" : poCode;

        foreach (var group in lines.GroupBy(l => l.ProductId))
        {
            if (!orderByProduct.TryGetValue(group.Key, out var orderLine))
            {
                if (keptProducts.Contains(group.Key)) continue; // dòng cũ ngoài phiếu đặt: giữ nguyên
                return $"Mặt hàng ID #{group.Key} không có trong phiếu đặt hàng nhập {code}. Muốn nhập thêm hàng, vui lòng sửa phiếu đặt trước.";
            }
            var productCode = orderLine.Product?.ProductCode ?? $"ID #{group.Key}";

            foreach (var line in group.Where(l => l.UnitPrice.HasValue))
            {
                var priceMatchesOrder = Math.Abs(line.UnitPrice!.Value - orderLine.UnitPrice) <= 0.01m
                    && Math.Abs((line.DiscountPercent ?? 0) - orderLine.DiscountPercent) <= 0.01m;
                var priceMatchesCurrent = currentLines != null && currentLines.Any(c => c.ProductId == group.Key
                    && Math.Abs((c.UnitPrice ?? 0) - line.UnitPrice.Value) <= 0.01m
                    && Math.Abs((c.DiscountPercent ?? 0) - (line.DiscountPercent ?? 0)) <= 0.01m);
                if (!priceMatchesOrder && !priceMatchesCurrent)
                {
                    return $"Đơn giá / giảm giá của {productCode} phải theo phiếu đặt hàng nhập {code}. Muốn đổi giá, vui lòng sửa phiếu đặt trước.";
                }
            }

            var accepted = group.Sum(l => l.AcceptedQty);
            var delivered = group.Sum(l => l.DeliveredQty);
            var remaining = Math.Max(0, orderedQty[group.Key] - received.GetValueOrDefault(group.Key));
            if (accepted > remaining)
            {
                return $"SL nhập kho của {productCode} ({accepted:0.##}) vượt SL còn phải nhập theo phiếu đặt {code} ({remaining:0.##}). Muốn nhận thêm, vui lòng sửa phiếu đặt trước.";
            }
            var oldDelivered = currentLines?.Where(c => c.ProductId == group.Key)
                .Sum(c => PurchaseStockOps.Quantity(c) + (c.DefectiveQty ?? 0)) ?? 0;
            if (delivered > remaining && delivered > oldDelivered)
            {
                return $"SL giao của {productCode} ({delivered:0.##}) vượt SL còn phải nhập theo phiếu đặt {code} ({remaining:0.##}). Muốn nhận thêm, vui lòng sửa phiếu đặt trước.";
            }
        }
        return null;
    }

    public static void ReplaceItems(IStockFlowDbContext context, TrxPurchaseOrder po, List<PurchaseOrderItemRequest> items)
    {
        context.DtlPurchaseOrderItems.RemoveRange(po.DtlPurchaseOrderItems);
        po.DtlPurchaseOrderItems = items.Select(i => new DtlPurchaseOrderItem
        {
            ProductId = i.ProductId,
            OrderedQty = i.Quantity,
            UnitPrice = i.UnitPrice,
            DiscountPercent = Math.Clamp(i.DiscountPercent, 0, 100),
        }).ToList();
    }
}
