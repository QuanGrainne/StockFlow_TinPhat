using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Purchases.Helpers;

internal static class PurchaseValidation
{
    public static string? Active(MstWarehouse? warehouse, MstBusinessPartner? partner, IEnumerable<MstProduct> products)
    {
        if (warehouse == null || warehouse.IsActive == false)
            return "Kho không tồn tại hoặc đã ngừng hoạt động.";
        if (partner == null || partner.IsActive == false)
            return "Nhà cung cấp không tồn tại hoặc đã ngừng hoạt động.";
        var inactive = products.FirstOrDefault(p => p.IsActive == false);
        return inactive == null ? null : $"Hàng hóa {inactive.ProductCode} đã ngừng hoạt động.";
    }

    public static bool IsFractional(decimal quantity) => decimal.Truncate(quantity) != quantity;

    public static string? Payment(decimal amount, string? method)
    {
        if (amount < 0 || amount > MoneyValidationConstants.MaxPaymentAmount)
            return $"Số tiền thanh toán phải từ 0 đến {MoneyValidationConstants.MaxPaymentAmount:N0} đ.";
        if (decimal.Truncate(amount) != amount)
            return "Tiền thanh toán phải là số nguyên đồng.";
        if (method != null && method.Trim().ToUpperInvariant() is not ("CASH" or "BANK_TRANSFER"))
            return "Phương thức thanh toán phải là tiền mặt hoặc chuyển khoản.";
        return null;
    }

    public static string? Discount(decimal discount, decimal goods) =>
        discount < 0 || discount > Math.Round(goods, 0, MidpointRounding.AwayFromZero)
            ? "Giảm giá phiếu không được âm hoặc vượt tổng tiền hàng." : null;

    public static async Task<string?> LotsAsync(IStockFlowDbContext db, List<CreatePurchaseItemRequest> items, CancellationToken ct)
    {
        var ids = items.Where(i => i.LotId.HasValue).Select(i => i.LotId!.Value).Distinct().ToList();
        var numbers = items.Where(i => !string.IsNullOrWhiteSpace(i.LotNumber)).Select(i => i.LotNumber!.Trim()).Distinct().ToList();
        if (ids.Count == 0 && numbers.Count == 0) return null;
        var lots = await db.MstInventoryLots.AsNoTracking()
            .Where(l => ids.Contains(l.LotId) || numbers.Contains(l.LotNumber!))
            .Select(l => new { l.LotId, l.ProductId, l.LotNumber }).ToListAsync(ct);
        for (var index = 0; index < items.Count; index++)
        {
            var line = items[index];
            var number = line.LotNumber?.Trim();
            if (line.LotId == null && string.IsNullOrEmpty(number)) continue;
            var matching = lots.Where(l => l.ProductId == line.ProductId &&
                (line.LotId == null || l.LotId == line.LotId) &&
                (string.IsNullOrEmpty(number) || l.LotNumber == number)).ToList();
            if (matching.Count != 1)
                return $"Dòng {index + 1}: lô hàng không tồn tại hoặc không khớp với sản phẩm và số lô đã chọn.";
            items[index] = line with { LotId = matching[0].LotId };
        }
        return null;
    }
}
