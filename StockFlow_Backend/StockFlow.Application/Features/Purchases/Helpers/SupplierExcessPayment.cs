using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.PurchaseReturns.Helpers;
using StockFlow.Application.Features.Suppliers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Purchases.Helpers;

internal static class SupplierExcessPayment
{
    // Phiếu chi công nợ riêng, cùng transaction với chứng từ gốc. Không tính lại vào tiền đặt trước.
    public static async Task RecordAsync(IStockFlowDbContext db, MstBusinessPartner partner, decimal excess,
        string? method, DateTime date, int userId, string? sourceCode, int? excludeReceiptId, CancellationToken ct)
    {
        if (excess <= 0) return;
        var sequence = await db.GetNextSequenceValueAsync("stockflow.seq_supplier_payment", ct);
        var code = $"PC{sequence:D6}";
        void Add(decimal amount, int? receiptId) => db.TrxFinancialTransactions.Add(new TrxFinancialTransaction
        {
            PartnerId = partner.PartnerId, TxType = SupplierDebtCalculator.PaymentTxType,
            TxCode = code, Amount = amount, TransactionDate = date, CreatedBy = userId, Status = "COMPLETED",
            PaymentMethod = string.IsNullOrWhiteSpace(method) ? "CASH" : method.Trim().ToUpperInvariant(),
            ReferenceType = receiptId.HasValue ? SupplierDebtCalculator.GoodsReceiptRef : null,
            ReferenceId = receiptId, Description = $"Tiền trả thừa từ {sourceCode} tính vào công nợ NCC"
        });

        var receipts = await db.TrxGoodsReceipts.AsNoTracking().Include(r => r.DtlGoodsReceiptItems)
            .Where(r => r.PartnerId == partner.PartnerId && r.Status == "COMPLETED" &&
                r.GrId != excludeReceiptId && r.ReceivedDate <= date)
            .OrderBy(r => r.ReceivedDate).ThenBy(r => r.GrId).ToListAsync(ct);
        var ids = receipts.Select(r => r.GrId).ToList();
        var paid = await ReturnOffsetCalculator.PaidByReceiptAsync(db, ids, ct);
        var offsets = await ReturnOffsetCalculator.ComputeForReceiptsAsync(db, ids, ct);
        var left = excess;
        foreach (var receipt in receipts)
        {
            var due = SupplierDebtCalculator.ReceiptDebt(receipt, paid) - offsets.OffsetByReceipt.GetValueOrDefault(receipt.GrId);
            if (due <= 0) continue;
            var amount = Math.Min(due, left);
            Add(amount, receipt.GrId);
            left -= amount;
            if (left == 0) break;
        }
        if (left > 0) Add(left, null);
        partner.CurrentPayable = (partner.CurrentPayable ?? 0) - excess;
    }
}
