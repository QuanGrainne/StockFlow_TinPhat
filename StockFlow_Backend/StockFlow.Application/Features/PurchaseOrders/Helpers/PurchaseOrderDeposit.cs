using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PurchaseOrders.Helpers;

/// <summary>
/// Tiền trả trước nhà cung cấp cho phiếu đặt hàng nhập (giống tiền khách trả trước của đơn đặt hàng bán).
/// Không thêm cột: mỗi lần trả là 1 giao dịch SUPPLIER_PAYMENT mã TT{mã phiếu đặt}[-n], tham chiếu PURCHASE_ORDER.
/// - Lúc trả: công nợ NCC giảm ngay (đang trả trước cho NCC).
/// - Lúc nhập hàng theo phiếu đặt: phần trả trước còn lại được chuyển sang phiếu nhập (tham chiếu GOODS_RECEIPT,
///   giữ nguyên mã TT...), tối đa bằng tiền hàng của phiếu nhập; thừa thì tách dòng, phần dư ở lại phiếu đặt.
/// - Hủy phiếu nhập: phần trả trước đã chuyển sang phiếu nhập quay về phiếu đặt.
/// - Hủy / kết thúc phiếu đặt: phần còn lại thành tiền trả trước chung cho NCC (bỏ tham chiếu) hoặc hủy khi NCC hoàn tiền.
/// </summary>
public static class PurchaseOrderDeposit
{
    public const string ReferenceType = "PURCHASE_ORDER";
    public const string CodePrefix = "TT";
    private const string PaymentTxType = "SUPPLIER_PAYMENT";
    private const string GoodsReceiptRef = "GOODS_RECEIPT";

    /// <summary>Giao dịch là tiền trả trước theo phiếu đặt (mã TT...; phiếu chi trả nợ có mã PC..., trả lúc nhập không có mã).</summary>
    public static bool IsDeposit(TrxFinancialTransaction t) =>
        t.TxType == PaymentTxType && t.TxCode != null && t.TxCode.StartsWith(CodePrefix, StringComparison.OrdinalIgnoreCase);

    private static IQueryable<TrxFinancialTransaction> OpenDeposits(IStockFlowDbContext context, int poId) =>
        context.TrxFinancialTransactions.Where(t => t.TxType == PaymentTxType && t.Status != "CANCELLED"
                                                    && t.ReferenceType == ReferenceType && t.ReferenceId == poId);

    /// <summary>Tiền trả trước còn lại trên phiếu đặt (chưa trừ vào phiếu nhập nào).</summary>
    public static Task<decimal> RemainingAsync(IStockFlowDbContext context, int poId, CancellationToken ct) =>
        OpenDeposits(context, poId).SumAsync(t => t.Amount ?? 0, ct);

    /// <summary>Ghi 1 lần trả trước cho NCC theo phiếu đặt; công nợ NCC giảm ngay.</summary>
    public static async Task AddAsync(IStockFlowDbContext context, TrxPurchaseOrder po, decimal amount, string? method,
        int userId, CancellationToken ct)
    {
        var poCode = po.PoCode ?? $"PDN{po.PoId:D6}";
        // Đếm cả các lần đã chuyển sang phiếu nhập / đã hủy để mã không trùng
        var used = await context.TrxFinancialTransactions
            .Where(t => t.TxType == PaymentTxType && t.TxCode != null &&
                        (t.TxCode == CodePrefix + poCode || t.TxCode.StartsWith(CodePrefix + poCode + "-")))
            .Select(t => t.TxCode!)
            .Distinct()
            .CountAsync(ct);
        context.TrxFinancialTransactions.Add(new TrxFinancialTransaction
        {
            PartnerId = po.PartnerId,
            TxType = PaymentTxType,
            TxCode = used == 0 ? $"{CodePrefix}{poCode}" : $"{CodePrefix}{poCode}-{used}",
            Amount = amount,
            PaymentMethod = string.IsNullOrWhiteSpace(method) ? "CASH" : method.Trim().ToUpperInvariant(),
            ReferenceType = ReferenceType,
            ReferenceId = po.PoId,
            TransactionDate = VietnamTime.Now,
            CreatedBy = userId,
            Status = "COMPLETED",
            Description = $"Trả trước nhà cung cấp cho phiếu đặt {poCode}",
        });

        var partner = await context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerId == po.PartnerId, ct);
        if (partner != null) partner.CurrentPayable = (partner.CurrentPayable ?? 0) - amount;
    }

    /// <summary>
    /// Trừ tiền trả trước của phiếu đặt vào phiếu nhập vừa hoàn thành (tối đa <paramref name="maxAmount"/>).
    /// Trả về số tiền đã trừ. Công nợ NCC đã giảm lúc trả trước nên nơi gọi cộng nợ = tiền hàng − tiền trả thêm lúc nhập.
    /// </summary>
    public static async Task<decimal> ApplyToReceiptAsync(IStockFlowDbContext context, int poId, int grId, decimal maxAmount,
        CancellationToken ct)
    {
        if (maxAmount <= 0) return 0;
        var deposits = await OpenDeposits(context, poId).OrderBy(t => t.TxId).ToListAsync(ct);
        decimal applied = 0;
        foreach (var d in deposits)
        {
            var left = maxAmount - applied;
            if (left <= 0) break;
            var amount = d.Amount ?? 0;
            if (amount <= 0) continue;
            if (amount <= left)
            {
                d.ReferenceType = GoodsReceiptRef;
                d.ReferenceId = grId;
                applied += amount;
            }
            else
            {
                // Trả trước nhiều hơn tiền hàng phiếu nhập: tách dòng cùng mã, phần dư ở lại phiếu đặt
                d.Amount = amount - left;
                context.TrxFinancialTransactions.Add(new TrxFinancialTransaction
                {
                    PartnerId = d.PartnerId,
                    TxType = d.TxType,
                    TxCode = d.TxCode,
                    Amount = left,
                    PaymentMethod = d.PaymentMethod,
                    ReferenceType = GoodsReceiptRef,
                    ReferenceId = grId,
                    TransactionDate = d.TransactionDate,
                    CreatedBy = d.CreatedBy,
                    Status = d.Status,
                    Description = d.Description,
                });
                applied += left;
            }
        }
        return applied;
    }

    /// <summary>Hủy phiếu nhập: tiền trả trước đã trừ vào phiếu nhập quay về phiếu đặt (không có phiếu đặt thì thành trả trước chung).</summary>
    public static void ReturnFromReceipt(IEnumerable<TrxFinancialTransaction> receiptDeposits, int? poId)
    {
        foreach (var d in receiptDeposits)
        {
            d.ReferenceType = poId.HasValue ? ReferenceType : null;
            d.ReferenceId = poId;
        }
    }

    /// <summary>
    /// Phiếu đặt bị hủy / kết thúc: phần trả trước còn lại
    /// - keep = true: thành tiền trả trước chung cho NCC (bỏ tham chiếu), công nợ NCC giữ nguyên (đang âm), trừ dần vào phiếu nhập sau;
    /// - keep = false: NCC hoàn lại tiền → hủy giao dịch, công nợ NCC tăng lại.
    /// Trả về số tiền đã xử lý.
    /// </summary>
    public static async Task<decimal> ReleaseAsync(IStockFlowDbContext context, TrxPurchaseOrder po, bool keep, CancellationToken ct)
    {
        var deposits = await OpenDeposits(context, po.PoId).ToListAsync(ct);
        var total = deposits.Sum(d => d.Amount ?? 0);
        if (total <= 0) return 0;
        if (keep)
        {
            foreach (var d in deposits)
            {
                d.ReferenceType = null;
                d.ReferenceId = null;
            }
        }
        else
        {
            foreach (var d in deposits) d.Status = "CANCELLED";
            var partner = await context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerId == po.PartnerId, ct);
            if (partner != null) partner.CurrentPayable = (partner.CurrentPayable ?? 0) + total;
        }
        return total;
    }

    /// <summary>Gộp phiếu đặt: tiền trả trước của các phiếu gốc chuyển sang phiếu mới.</summary>
    public static async Task MoveAsync(IStockFlowDbContext context, IReadOnlyCollection<int> fromPoIds, int toPoId, CancellationToken ct)
    {
        var deposits = await context.TrxFinancialTransactions
            .Where(t => t.TxType == PaymentTxType && t.Status != "CANCELLED" && t.ReferenceType == ReferenceType
                        && t.ReferenceId != null && fromPoIds.Contains(t.ReferenceId.Value))
            .ToListAsync(ct);
        foreach (var d in deposits) d.ReferenceId = toPoId;
    }
}
