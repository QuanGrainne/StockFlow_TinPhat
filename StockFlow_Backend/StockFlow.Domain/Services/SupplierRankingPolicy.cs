using System;
using System.Collections.Generic;
using System.Linq;

namespace StockFlow.Domain.Services;

/// <summary>Cách xếp danh sách NCC gợi ý khi lập phiếu đặt hàng nhập / phiếu nhập.</summary>
public enum SupplierSortMode
{
    /// <summary>Điểm đề xuất = 60% điểm giá + 40% điểm số lần mua (mặc định).</summary>
    Recommended = 0,

    /// <summary>Giá nhập thấp nhất trước.</summary>
    LowestPrice = 1,

    /// <summary>Mua nhiều lần nhất (12 tháng gần nhất) trước.</summary>
    MostPurchased = 2,
}

/// <summary>Một NCC đang được xét cho 1 mặt hàng: giá nhập (gần nhất hoặc giá chào) và số lần mua 12 tháng.</summary>
public sealed record SupplierCandidate(int PartnerId, decimal? Price, int PurchaseCount);

/// <summary>Điểm của 1 NCC cho 1 mặt hàng (thang 0–100, làm tròn 1 chữ số).</summary>
public sealed record SupplierLineScore(int PartnerId, decimal PriceScore, decimal PurchaseScore, decimal Score);

/// <summary>Số liệu gộp của 1 NCC trên các mặt hàng đang lập phiếu, dùng để xếp danh sách NCC.</summary>
public sealed record SupplierAggregate(
    int PartnerId,
    string Name,
    int CoveredCount,
    bool IsPreferred,
    decimal AverageScore,
    decimal AveragePriceScore,
    int TotalPurchaseCount);

/// <summary>
/// Xếp hạng NCC cho mặt hàng đặt nhập (BUG-03, Mock Defend 1):
/// - Điểm giá = giá thấp nhất trong các NCC ÷ giá của NCC × 100 (NCC rẻ nhất được 100). Chưa có giá → 0.
/// - Điểm mua = số lần mua của NCC ÷ số lần mua nhiều nhất × 100 (chưa ai từng mua → 0).
/// - Điểm đề xuất = 60% điểm giá + 40% điểm mua: giá được coi trọng hơn, nhưng NCC đắt hơn chút
///   mà đã mua tin cậy nhiều lần vẫn có thể đứng trên NCC rẻ hơn ít khi mua.
/// Nhiều mặt hàng: NCC có đủ nhiều mặt hàng nhất đứng trước (1 phiếu đặt chỉ gắn 1 NCC), sau đó theo cách xếp đã chọn.
/// </summary>
public static class SupplierRankingPolicy
{
    public const decimal PriceWeight = 0.6m;
    public const decimal PurchaseWeight = 0.4m;

    public static decimal PriceScore(decimal? price, decimal? minPrice)
    {
        if (price is not > 0 || minPrice is not > 0) return 0;
        return Round(minPrice.Value / price.Value * 100m);
    }

    public static decimal PurchaseScore(int purchaseCount, int maxPurchaseCount)
    {
        if (purchaseCount <= 0 || maxPurchaseCount <= 0) return 0;
        return Round(purchaseCount * 100m / maxPurchaseCount);
    }

    public static decimal Score(decimal priceScore, decimal purchaseScore) =>
        Round(PriceWeight * priceScore + PurchaseWeight * purchaseScore);

    /// <summary>Chấm điểm các NCC của cùng 1 mặt hàng (so giá và số lần mua giữa các NCC đó với nhau).</summary>
    public static IReadOnlyList<SupplierLineScore> ScoreProduct(IReadOnlyCollection<SupplierCandidate> candidates)
    {
        var prices = candidates.Where(c => c.Price > 0).Select(c => c.Price!.Value).ToList();
        decimal? minPrice = prices.Count > 0 ? prices.Min() : null;
        var maxCount = candidates.Count > 0 ? candidates.Max(c => c.PurchaseCount) : 0;

        return candidates
            .Select(c =>
            {
                var priceScore = PriceScore(c.Price, minPrice);
                var purchaseScore = PurchaseScore(c.PurchaseCount, maxCount);
                return new SupplierLineScore(c.PartnerId, priceScore, purchaseScore, Score(priceScore, purchaseScore));
            })
            .ToList();
    }

    /// <summary>
    /// Thứ tự NCC: có nhiều mặt hàng hơn trước; sau đó
    /// Đề xuất: NCC được đánh dấu ưu tiên, rồi điểm đề xuất trung bình;
    /// Giá thấp nhất: điểm giá trung bình; Mua nhiều nhất: tổng số lần mua. Cuối cùng theo tên.
    /// </summary>
    public static IReadOnlyList<SupplierAggregate> Order(IEnumerable<SupplierAggregate> suppliers, SupplierSortMode mode)
    {
        var byCoverage = suppliers.OrderByDescending(s => s.CoveredCount);
        var ordered = mode switch
        {
            SupplierSortMode.LowestPrice => byCoverage
                .ThenByDescending(s => s.AveragePriceScore)
                .ThenByDescending(s => s.AverageScore),
            SupplierSortMode.MostPurchased => byCoverage
                .ThenByDescending(s => s.TotalPurchaseCount)
                .ThenByDescending(s => s.AverageScore),
            _ => byCoverage
                .ThenByDescending(s => s.IsPreferred)
                .ThenByDescending(s => s.AverageScore),
        };
        return ordered.ThenBy(s => s.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
    }

    private static decimal Round(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);
}
