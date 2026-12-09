using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Suppliers.Queries;

/// <summary>
/// Gợi ý nhà cung cấp cho các mặt hàng đang lập phiếu đặt hàng nhập / phiếu nhập (BUG-03, Mock Defend 1).
/// NCC "có mặt hàng" = khai báo ở tab Mặt hàng cung cấp (mst_product_suppliers) hoặc đã từng giao trong phiếu nhập hoàn thành.
/// Mỗi mặt hàng: giá = giá nhập gần nhất (chưa từng mua thì giá chào), số lần mua = số phiếu nhập hoàn thành
/// trong 12 tháng, tỷ lệ lỗi = SL lỗi ÷ SL nhận. Điểm và thứ tự theo SupplierRankingPolicy.
/// Chỉ trả NCC đang giao dịch (SUPPLIER / BOTH).
/// </summary>
public record GetSupplierSuggestionsQuery(IReadOnlyList<int> ProductIds, SupplierSortMode Sort = SupplierSortMode.Recommended)
    : IRequest<Result<List<SupplierSuggestionDto>>>;

public class GetSupplierSuggestionsQueryHandler : IRequestHandler<GetSupplierSuggestionsQuery, Result<List<SupplierSuggestionDto>>>
{
    public const int MaxProducts = 200;
    public const string PriceSourceLastPurchase = "LAST_PURCHASE";
    public const string PriceSourceQuoted = "QUOTED";
    public const string PriceSourceNone = "NONE";

    private readonly IStockFlowDbContext _context;

    public GetSupplierSuggestionsQueryHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<SupplierSuggestionDto>>> Handle(GetSupplierSuggestionsQuery request, CancellationToken ct)
    {
        var productIds = (request.ProductIds ?? Array.Empty<int>()).Where(id => id > 0).Distinct().ToList();
        if (productIds.Count == 0) return Result.Success(new List<SupplierSuggestionDto>());
        if (productIds.Count > MaxProducts)
            return Result.Failure<List<SupplierSuggestionDto>>($"Chỉ gợi ý nhà cung cấp cho tối đa {MaxProducts} mặt hàng mỗi lần.");

        // 1. Mặt hàng NCC khai báo có bán
        var links = await _context.MstProductSuppliers.AsNoTracking()
            .Where(l => productIds.Contains(l.ProductId))
            .Select(l => new { l.PartnerId, l.ProductId, l.QuotedPrice, l.MinOrderQty, l.LeadTimeDays, l.IsPreferred, l.SupplierSku })
            .ToListAsync(ct);

        // 2. Lịch sử nhập: các dòng phiếu nhập hoàn thành của các mặt hàng này
        var receiptLines = await _context.DtlGoodsReceiptItems.AsNoTracking()
            .Where(i => productIds.Contains(i.ProductId) && i.Gr.Status == "COMPLETED")
            .Select(i => new ReceiptLine(
                i.Gr.PartnerId, i.ProductId, i.GrId, i.Gr.ReceivedDate,
                i.UnitPrice, i.UnitLandedCost, i.DiscountPercent,
                i.AcceptedQty, i.ReceivedQty, i.OrderedQty, i.DefectiveQty))
            .ToListAsync(ct);

        // 3. NCC đang giao dịch
        var partnerIds = links.Select(l => l.PartnerId).Concat(receiptLines.Select(r => r.PartnerId)).Distinct().ToList();
        var partners = (await _context.MstBusinessPartners.AsNoTracking()
                .Where(p => partnerIds.Contains(p.PartnerId) && p.IsActive != false)
                .ToListAsync(ct))
            .Where(p => p.IsSupplier())
            .ToDictionary(p => p.PartnerId);

        var since = VietnamTime.Now.AddMonths(-12);
        var linkByPair = links.ToDictionary(l => (l.PartnerId, l.ProductId));
        var receiptsByPair = receiptLines
            .GroupBy(r => (r.PartnerId, r.ProductId))
            .ToDictionary(g => g.Key, g => g.OrderByDescending(r => r.ReceivedDate).ThenByDescending(r => r.GrId).ToList());

        // 4. Chấm điểm từng mặt hàng: so các NCC của cùng mặt hàng với nhau
        var linesByPartner = new Dictionary<int, List<SupplierSuggestionLineDto>>();
        foreach (var productId in productIds)
        {
            var pairs = partners.Keys
                .Where(pid => linkByPair.ContainsKey((pid, productId)) || receiptsByPair.ContainsKey((pid, productId)))
                .Select(pid => BuildLine(pid, productId, linkByPair.GetValueOrDefault((pid, productId)) is { } l
                        ? new LinkInfo(l.QuotedPrice, l.MinOrderQty, l.LeadTimeDays, l.IsPreferred, l.SupplierSku)
                        : null,
                    receiptsByPair.GetValueOrDefault((pid, productId)), partners[pid].DefaultLeadTimeDays, since))
                .ToList();
            if (pairs.Count == 0) continue;

            var scores = SupplierRankingPolicy
                .ScoreProduct(pairs.Select(p => new SupplierCandidate(p.PartnerId, p.Line.Price, p.Line.PurchaseCount12M)).ToList())
                .ToDictionary(s => s.PartnerId);

            foreach (var (partnerId, line) in pairs)
            {
                var s = scores[partnerId];
                if (!linesByPartner.TryGetValue(partnerId, out var list)) linesByPartner[partnerId] = list = new();
                list.Add(line with { PriceScore = s.PriceScore, PurchaseScore = s.PurchaseScore, Score = s.Score });
            }
        }

        // 5. Gộp theo NCC rồi xếp
        var aggregates = linesByPartner.Select(kv => new SupplierAggregate(
                kv.Key,
                partners[kv.Key].PartnerName ?? "",
                kv.Value.Count,
                kv.Value.Any(l => l.IsPreferred),
                Average(kv.Value.Select(l => l.Score)),
                Average(kv.Value.Select(l => l.PriceScore)),
                kv.Value.Sum(l => l.PurchaseCount12M)))
            .ToList();

        var result = SupplierRankingPolicy.Order(aggregates, request.Sort)
            .Select((a, index) =>
            {
                var p = partners[a.PartnerId];
                var lines = linesByPartner[a.PartnerId];
                var covered = lines.Select(l => l.ProductId).ToHashSet();
                return new SupplierSuggestionDto(
                    a.PartnerId,
                    p.PartnerCode ?? $"NCC{a.PartnerId:D6}",
                    p.PartnerName ?? "",
                    p.Phone,
                    index + 1,
                    a.CoveredCount,
                    productIds.Count,
                    a.AverageScore,
                    a.AveragePriceScore,
                    a.TotalPurchaseCount,
                    a.IsPreferred,
                    p.PaymentTermDays,
                    p.MinOrderValue,
                    productIds.Where(id => !covered.Contains(id)).ToList(),
                    lines);
            })
            .ToList();

        return Result.Success(result);
    }

    private sealed record ReceiptLine(
        int PartnerId, int ProductId, int GrId, DateTime? ReceivedDate,
        decimal? UnitPrice, decimal? UnitLandedCost, decimal? DiscountPercent,
        decimal? AcceptedQty, decimal? ReceivedQty, decimal? OrderedQty, decimal? DefectiveQty);

    private sealed record LinkInfo(decimal? QuotedPrice, decimal? MinOrderQty, int? LeadTimeDays, bool IsPreferred, string? SupplierSku);

    /// <summary>Số liệu 1 NCC – 1 mặt hàng (chưa có điểm; điểm tính sau khi có đủ các NCC của mặt hàng).</summary>
    private static (int PartnerId, SupplierSuggestionLineDto Line) BuildLine(
        int partnerId, int productId, LinkInfo? link, List<ReceiptLine>? receipts, int? defaultLeadTimeDays, DateTime since)
    {
        receipts ??= new List<ReceiptLine>();
        var last = receipts.FirstOrDefault();

        // Giá nhập gần nhất = giá trên phiếu sau giảm giá dòng (cùng cách tính cột "Giá nhập" của phiếu nhập)
        decimal? lastPrice = null;
        if (last != null)
        {
            var linePrice = Math.Round((last.UnitPrice ?? last.UnitLandedCost ?? 0) * (1 - (last.DiscountPercent ?? 0) / 100m),
                2, MidpointRounding.AwayFromZero);
            if (linePrice > 0) lastPrice = linePrice;
        }
        var quoted = link?.QuotedPrice is > 0 ? link.QuotedPrice : null;
        var (price, source) = lastPrice.HasValue
            ? (lastPrice, PriceSourceLastPurchase)
            : quoted.HasValue ? (quoted, PriceSourceQuoted) : ((decimal?)null, PriceSourceNone);

        var purchaseCount = receipts.Where(r => r.ReceivedDate >= since).Select(r => r.GrId).Distinct().Count();

        // Tỷ lệ lỗi trên toàn bộ lịch sử nhập của NCC cho mặt hàng này
        var accepted = receipts.Sum(r => r.AcceptedQty ?? r.ReceivedQty ?? r.OrderedQty ?? 0);
        var defective = receipts.Sum(r => r.DefectiveQty ?? 0);
        decimal? defectRate = accepted + defective > 0
            ? Math.Round(defective / (accepted + defective) * 100m, 1, MidpointRounding.AwayFromZero)
            : null;

        return (partnerId, new SupplierSuggestionLineDto(
            productId,
            price,
            source,
            quoted,
            lastPrice,
            last?.ReceivedDate,
            purchaseCount,
            defectRate,
            link?.LeadTimeDays ?? defaultLeadTimeDays,
            link?.MinOrderQty,
            link?.SupplierSku,
            link?.IsPreferred ?? false,
            0, 0, 0));
    }

    private static decimal Average(IEnumerable<decimal> values)
    {
        var list = values.ToList();
        return list.Count == 0 ? 0 : Math.Round(list.Average(), 1, MidpointRounding.AwayFromZero);
    }
}
