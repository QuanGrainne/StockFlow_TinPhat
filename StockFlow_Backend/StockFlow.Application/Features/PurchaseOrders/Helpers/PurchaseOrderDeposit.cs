using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Suppliers.Helpers;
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

    public static async Task<string?> ValidateAsync(IStockFlowDbContext context, TrxPurchaseOrder po, CancellationToken ct)
    {
        var deposits = await OpenDeposits(context, po.PoId)
            .Select(t => new { t.PartnerId, t.Amount }).ToListAsync(ct);
        if (deposits.Any(d => d.PartnerId != po.PartnerId || (d.Amount ?? 0) <= 0))
            return $"Phiếu {po.PoCode} có khoản trả trước sai nhà cung cấp hoặc số tiền không hợp lệ.";
        if (deposits.Sum(d => d.Amount ?? 0) > po.TotalAmount)
            return $"Tiền trả trước còn lại vượt giá trị phiếu {po.PoCode}. Vui lòng đối chiếu công nợ NCC.";
        return null;
    }

    /// <summary>Mã phiếu trả trước tiếp theo của phiếu đặt: TT{mã phiếu đặt}, TT{mã}-1, ...</summary>
    private static async Task<string> NextCodeAsync(IStockFlowDbContext context, string poCode, CancellationToken ct)
    {
        // Đếm cả các lần đã chuyển sang phiếu nhập / đã hủy để mã không trùng
        var used = await context.TrxFinancialTransactions
            .Where(t => t.TxType == PaymentTxType && t.TxCode != null &&
                        (t.TxCode == CodePrefix + poCode || t.TxCode.StartsWith(CodePrefix + poCode + "-")))
            .Select(t => t.TxCode!)
            .Distinct()
            .CountAsync(ct);
        return used == 0 ? $"{CodePrefix}{poCode}" : $"{CodePrefix}{poCode}-{used}";
    }

    /// <summary>Ghi 1 lần trả trước cho NCC theo phiếu đặt; công nợ NCC giảm ngay.</summary>
    public static async Task AddAsync(IStockFlowDbContext context, TrxPurchaseOrder po, decimal amount, string? method,
        int userId, CancellationToken ct)
    {
        var poCode = po.PoCode ?? $"PDN{po.PoId:D6}";
        context.TrxFinancialTransactions.Add(new TrxFinancialTransaction
        {
            PartnerId = po.PartnerId,
            TxType = PaymentTxType,
            TxCode = await NextCodeAsync(context, poCode, ct),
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
    /// Sửa phiếu nhập đã hoàn thành theo phiếu đặt: cân lại tiền đã trả của phiếu nhập theo tiền hàng mới.
    /// - Tiền hàng giảm dưới số đã trả: phần trả thừa quay về phiếu đặt thành tiền trả trước (trừ vào lần nhập sau):
    ///   trả trước TT... quay về trước, sau đó đến khoản trả lúc nhập (tách thành phiếu TT mới, giữ ngày và hình thức).
    ///   Phiếu chi PC... trả nợ sau không đổi.
    /// - Tiền hàng tăng: trừ thêm tiền trả trước còn lại của phiếu đặt.
    /// Chỉ đổi chứng từ mà tiền đã trả gắn vào; công nợ NCC không đổi (nơi gọi đã cộng chênh lệch tiền hàng).
    /// </summary>
    public static async Task RebalanceReceiptAsync(IStockFlowDbContext context, int poId, int grId, decimal newTotal,
        CancellationToken ct)
    {
        var payments = await context.TrxFinancialTransactions
            .Where(t => t.TxType == PaymentTxType && t.Status != "CANCELLED"
                        && t.ReferenceType == GoodsReceiptRef && t.ReferenceId == grId)
            .OrderByDescending(t => t.TxId)
            .ToListAsync(ct);
        var paid = payments.Sum(t => t.Amount ?? 0);
        if (paid < newTotal)
        {
            await ApplyToReceiptAsync(context, poId, grId, newTotal - paid, ct);
            return;
        }

        var excess = paid - newTotal;
        if (excess <= 0) return;
        var po = await context.TrxPurchaseOrders.AsNoTracking().FirstOrDefaultAsync(p => p.PoId == poId, ct);
        if (po == null) return;

        // 1. Tiền trả trước (TT...) đã trừ vào phiếu nhập quay về phiếu đặt, khoản mới nhất trước
        foreach (var d in payments.Where(IsDeposit))
        {
            if (excess <= 0) break;
            var amount = d.Amount ?? 0;
            if (amount <= excess)
            {
                d.ReferenceType = ReferenceType;
                d.ReferenceId = poId;
            }
            else
            {
                d.Amount = amount - excess;
                context.TrxFinancialTransactions.Add(CopyTo(d, excess, d.TxCode, poId));
            }
            excess -= Math.Min(amount, excess);
        }

        // 2. Khoản trả lúc nhập (không mã phiếu chi): phần thừa thành phiếu trả trước mới của phiếu đặt
        string? newCode = null;
        foreach (var p in payments.Where(t => string.IsNullOrEmpty(t.TxCode)))
        {
            if (excess <= 0) break;
            var amount = p.Amount ?? 0;
            var take = Math.Min(amount, excess);
            if (take <= 0) continue;
            newCode ??= await NextCodeAsync(context, po.PoCode ?? $"PDN{po.PoId:D6}", ct);
            var note = $"Tiền trả thừa khi sửa phiếu nhập, chuyển thành trả trước phiếu đặt {po.PoCode}";
            if (take >= amount)
            {
                // Cả khoản chuyển sang phiếu đặt
                p.TxCode = newCode;
                p.ReferenceType = ReferenceType;
                p.ReferenceId = poId;
                p.Description = note;
            }
            else
            {
                p.Amount = amount - take;
                var moved = CopyTo(p, take, newCode, poId);
                moved.Description = note;
                context.TrxFinancialTransactions.Add(moved);
            }
            excess -= take;
        }
    }

    /// <summary>
    /// Tiền trả thừa ở các phiếu nhập đã hoàn thành của phiếu đặt (đã trả > tiền hàng, VD phiếu sửa giảm SL trước khi có
    /// tự cân lại). Key = GrId, chỉ gồm phiếu có trả thừa. Chỉ đọc.
    /// </summary>
    public static async Task<Dictionary<int, (decimal Total, decimal Excess)>> ReceiptExcessAsync(
        IStockFlowDbContext context, int poId, int? excludeGrId, CancellationToken ct)
    {
        var receipts = await context.TrxGoodsReceipts.AsNoTracking()
            .Include(r => r.DtlGoodsReceiptItems)
            .Where(r => r.PurchaseOrderId == poId && r.Status == "COMPLETED" && r.GrId != excludeGrId)
            .ToListAsync(ct);
        if (receipts.Count == 0) return new();
        var ids = receipts.Select(r => r.GrId).ToList();
        var paid = await context.TrxFinancialTransactions.AsNoTracking()
            .Where(t => t.TxType == PaymentTxType && t.Status != "CANCELLED" && t.ReferenceType == GoodsReceiptRef
                        && t.ReferenceId != null && ids.Contains(t.ReferenceId.Value))
            .GroupBy(t => t.ReferenceId!.Value)
            .Select(g => new { GrId = g.Key, Paid = g.Sum(t => t.Amount ?? 0) })
            .ToDictionaryAsync(x => x.GrId, x => x.Paid, ct);
        var result = new Dictionary<int, (decimal Total, decimal Excess)>();
        foreach (var r in receipts)
        {
            var total = SupplierDebtCalculator.ReceiptTotal(r);
            var excess = paid.GetValueOrDefault(r.GrId) - total;
            if (excess > 0) result[r.GrId] = (total, excess);
        }
        return result;
    }

    /// <summary>Chuyển tiền trả thừa của các phiếu nhập khác cùng phiếu đặt về phiếu đặt (thành tiền trả trước). Trả về số đã chuyển.</summary>
    public static async Task<decimal> ReclaimExcessAsync(IStockFlowDbContext context, int poId, int? excludeGrId, CancellationToken ct)
    {
        var excess = await ReceiptExcessAsync(context, poId, excludeGrId, ct);
        foreach (var (grId, x) in excess)
        {
            await RebalanceReceiptAsync(context, poId, grId, x.Total, ct);
            await context.SaveChangesAsync(ct); // lưu từng phiếu để mã TT... mới không trùng
        }
        return excess.Values.Sum(x => x.Excess);
    }

    private static TrxFinancialTransaction CopyTo(TrxFinancialTransaction src, decimal amount, string? code, int poId) => new()
    {
        PartnerId = src.PartnerId,
        TxType = src.TxType,
        TxCode = code,
        Amount = amount,
        PaymentMethod = src.PaymentMethod,
        ReferenceType = ReferenceType,
        ReferenceId = poId,
        TransactionDate = src.TransactionDate,
        CreatedBy = src.CreatedBy,
        Status = src.Status,
        Description = src.Description,
    };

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
