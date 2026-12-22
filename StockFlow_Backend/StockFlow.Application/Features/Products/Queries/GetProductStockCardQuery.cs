using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Products.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Products.Queries;

/// <summary>
/// Thẻ kho của 1 hàng hóa tại 1 kho: lịch sử biến động số lượng & giá vốn (mới nhất trước), chỉ xem / xuất file.
/// Dữ liệu lấy từ trx_inventory_transactions — mỗi nghiệp vụ kho hoàn tất (nhập, bán, trả hàng nhập, chuyển, kiểm kho,
/// cập nhật giá vốn) tự ghi 1 dòng. Một chứng từ trừ / cộng vào nhiều dòng tồn (lô, vị trí) thì sổ tồn kho ghi nhiều dòng
/// liền nhau; màn thẻ kho gộp chúng thành 1 dòng (VD chuyển 50 lấy từ 3 lô 25 + 24 + 1 → hiện 1 dòng −50).
/// </summary>
public record GetProductStockCardQuery(int ProductId, int WarehouseId) : IRequest<Result<List<StockCardEntryDto>>>;

public class GetProductStockCardQueryHandler : IRequestHandler<GetProductStockCardQuery, Result<List<StockCardEntryDto>>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public GetProductStockCardQueryHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    private static readonly Dictionary<string, string> TypeNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ["INBOUND_RECEIPT"] = "Nhập hàng",
        ["INBOUND_RECEIPT_EDIT_IN"] = "Sửa phiếu nhập hàng",
        ["INBOUND_RECEIPT_EDIT_OUT"] = "Sửa phiếu nhập hàng",
        ["INBOUND_RECEIPT_CANCEL"] = "Hủy phiếu nhập hàng",
        ["OUTBOUND_PURCHASE_RETURN"] = "Trả hàng nhập",
        ["PURCHASE_RETURN_CANCEL"] = "Hủy phiếu trả hàng nhập",
        ["ISSUE_SALE"] = "Bán hàng",
        ["ISSUE_SALE_CANCEL"] = "Hủy hóa đơn",
        ["RETURN_SALE"] = "Khách trả hàng",
        ["RETURN_SALE_CANCEL"] = "Hủy phiếu trả hàng",
        ["TRANSFER_OUT"] = "Chuyển hàng",
        ["TRANSFER_IN"] = "Nhận hàng chuyển",
        ["TRANSFER_CANCEL_IN"] = "Hủy phiếu chuyển hàng",
        ["TRANSFER_CANCEL_OUT"] = "Hủy phiếu chuyển hàng",
        ["STOCKTAKE_IN"] = "Kiểm hàng",
        ["STOCKTAKE_OUT"] = "Kiểm hàng",
        ["STOCKTAKE_CANCEL_IN"] = "Hủy phiếu kiểm hàng",
        ["STOCKTAKE_CANCEL_OUT"] = "Hủy phiếu kiểm hàng",
        ["COST_UPDATE"] = "Cập nhật giá vốn",
        ["ADJUSTMENT_IN"] = "Điều chỉnh tồn kho",
        ["ADJUSTMENT_OUT"] = "Điều chỉnh tồn kho",
        ["PRODUCTION_ISSUE"] = "Xuất NVL sản xuất",
        ["PRODUCTION_RECEIPT"] = "Nhập thành phẩm",
        ["PRODUCTION_RETURN"] = "Nhập lại NVL sản xuất",
        ["DISPOSAL"] = "Xuất hủy",
        ["DISPOSAL_CANCEL"] = "Hủy phiếu xuất hủy",
    };

    /// <summary>
    /// Gộp các dòng thẻ kho LIỀN NHAU cùng chứng từ (loại tham chiếu + id) và cùng loại giao dịch thành 1 dòng:
    /// SL = tổng; tồn cuối, giá vốn, thời gian lấy theo dòng mới nhất (đứng đầu vì danh sách xếp mới nhất trước).
    /// Chỉ gộp khi hiển thị, dữ liệu tồn theo lô trong DB giữ nguyên. Danh sách đọc AsNoTracking nên sửa trực tiếp được.
    /// </summary>
    private static DateTime? ToMinute(DateTime? value) =>
        value is { } d ? new DateTime(d.Year, d.Month, d.Day, d.Hour, d.Minute, 0, d.Kind) : null;

    private static List<TrxInventoryTransaction> MergeSameDocument(List<TrxInventoryTransaction> txs)
    {
        var merged = new List<TrxInventoryTransaction>(txs.Count);
        foreach (var t in txs)
        {
            var last = merged.Count > 0 ? merged[^1] : null;
            if (last != null && t.ReferenceId.HasValue && last.ReferenceId == t.ReferenceId
                && string.Equals(last.ReferenceType, t.ReferenceType, StringComparison.OrdinalIgnoreCase)
                && string.Equals(last.TransactionType, t.TransactionType, StringComparison.OrdinalIgnoreCase))
            {
                last.Quantity = (last.Quantity ?? 0) + (t.Quantity ?? 0);
                continue;
            }
            merged.Add(t);
        }
        return merged;
    }

    public async Task<Result<List<StockCardEntryDto>>> Handle(GetProductStockCardQuery request, CancellationToken ct)
    {
        if (!await _context.MstProducts.AnyAsync(p => p.ProductId == request.ProductId, ct))
            return Result.Failure<List<StockCardEntryDto>>("Không tìm thấy hàng hóa.");
        if (!await _context.MstWarehouses.AnyAsync(w => w.WarehouseId == request.WarehouseId, ct))
            return Result.Failure<List<StockCardEntryDto>>("Không tìm thấy chi nhánh.");
        if (!await _currentUser.HasWarehouseAccessAsync(request.WarehouseId, ct))
            return Result.Failure<List<StockCardEntryDto>>("Bạn không có quyền xem thẻ kho của chi nhánh này.");

        // Mới nhất trước, xếp theo PHÚT (đúng độ chính xác màn hình hiển thị), cùng phút thì theo thứ tự ghi sổ.
        // Lý do: chứng từ chọn giờ trên phiếu (nhập hàng, xuất hủy...) chỉ có giờ:phút (VD 00:35:00), còn chứng từ ghi
        // giờ hệ thống có cả giây (kiểm kho 00:35:08) → xếp theo giờ đầy đủ thì phiếu tạo SAU lại hiện TRƯỚC, tồn cuối nhảy.
        var txs = (await _context.TrxInventoryTransactions
            .AsNoTracking()
            .Where(t => t.ProductId == request.ProductId && t.WarehouseId == request.WarehouseId)
            .ToListAsync(ct))
            .OrderByDescending(t => ToMinute(t.TransactionDate))
            .ThenByDescending(t => t.TransactionId)
            .ToList();
        if (txs.Count == 0) return Result.Success(new List<StockCardEntryDto>());
        txs = MergeSameDocument(txs);

        List<int> IdsOf(string refType) => txs
            .Where(t => t.ReferenceId.HasValue && string.Equals(t.ReferenceType, refType, StringComparison.OrdinalIgnoreCase))
            .Select(t => t.ReferenceId!.Value).Distinct().ToList();

        // ── Chứng từ & đối tác theo từng loại tham chiếu ──
        var grIds = IdsOf("GOODS_RECEIPT");
        var receipts = await _context.TrxGoodsReceipts.AsNoTracking()
            .Where(g => grIds.Contains(g.GrId))
            .Select(g => new { g.GrId, g.GrCode, PartnerName = g.Partner.PartnerName })
            .ToDictionaryAsync(g => g.GrId, ct);
        var receiptPrices = await _context.DtlGoodsReceiptItems.AsNoTracking()
            .Where(i => grIds.Contains(i.GrId) && i.ProductId == request.ProductId)
            .Select(i => new { i.GrId, i.UnitPrice, i.UnitLandedCost, i.DiscountPercent })
            .ToListAsync(ct);

        var prIds = IdsOf("PURCHASE_RETURN");
        var returns = await _context.TrxPurchaseReturns.AsNoTracking()
            .Where(r => prIds.Contains(r.PurchaseReturnId))
            .Select(r => new { r.PurchaseReturnId, r.ReturnCode, PartnerName = r.Partner.PartnerName })
            .ToDictionaryAsync(r => r.PurchaseReturnId, ct);
        var returnPrices = await _context.DtlPurchaseReturnItems.AsNoTracking()
            .Where(i => prIds.Contains(i.PurchaseReturnId) && i.ProductId == request.ProductId)
            .Select(i => new { i.PurchaseReturnId, i.ReturnPrice })
            .ToListAsync(ct);

        var trIds = IdsOf("TRANSFER");
        var transfers = await _context.TrxStockTransfers.AsNoTracking()
            .Where(t => trIds.Contains(t.StockTransferId))
            .Select(t => new
            {
                t.StockTransferId,
                t.TransferCode,
                t.SourceWarehouseId,
                SourceName = t.SourceWarehouse.WarehouseName,
                DestName = t.DestWarehouse.WarehouseName,
            })
            .ToDictionaryAsync(t => t.StockTransferId, ct);
        var transferPrices = await _context.DtlStockTransferItems.AsNoTracking()
            .Where(i => trIds.Contains(i.StockTransferId) && i.ProductId == request.ProductId)
            .Select(i => new { i.StockTransferId, i.UnitCost, i.TransferPrice })
            .ToListAsync(ct);

        var stIds = IdsOf("STOCKTAKE");
        var stocktakes = await _context.TrxStocktakes.AsNoTracking()
            .Where(s => stIds.Contains(s.StocktakeId))
            .Select(s => new { s.StocktakeId, s.StocktakeCode })
            .ToDictionaryAsync(s => s.StocktakeId, ct);

        var issueIds = IdsOf("STOCK_ISSUE");
        var issues = await _context.TrxStockIssues.AsNoTracking()
            .Where(i => issueIds.Contains(i.StockIssueId))
            .Select(i => new
            {
                i.StockIssueId,
                i.IssueCode,
                i.SalesOrderId,
                OrderCode = i.SalesOrder != null ? i.SalesOrder.OrderCode : null,
                CustomerName = i.SalesOrder != null ? i.SalesOrder.Partner.PartnerName : null,
            })
            .ToDictionaryAsync(i => i.StockIssueId, ct);
        var orderIds = issues.Values.Where(i => i.SalesOrderId.HasValue).Select(i => i.SalesOrderId!.Value).Distinct().ToList();
        var salePrices = await _context.DtlOrderItems.AsNoTracking()
            .Where(i => orderIds.Contains(i.OrderId) && i.ProductId == request.ProductId)
            .Select(i => new { i.OrderId, i.UnitPrice })
            .ToListAsync(ct);

        var srIds = IdsOf("SALES_RETURN");
        var salesReturns = await _context.TrxReturnRequests.AsNoTracking()
            .Where(r => srIds.Contains(r.ReturnRequestId))
            .Select(r => new { r.ReturnRequestId, r.ReturnCode, PartnerName = r.Partner.PartnerName })
            .ToDictionaryAsync(r => r.ReturnRequestId, ct);
        var salesReturnPrices = await _context.DtlReturnRequestItems.AsNoTracking()
            .Where(i => srIds.Contains(i.ReturnRequestId) && i.ProductId == request.ProductId)
            .Select(i => new { i.ReturnRequestId, i.ReturnPrice })
            .ToListAsync(ct);

        // Phiếu nhập thành phẩm (luồng sản xuất): mã phiếu, đối tượng = mã lệnh sản xuất
        var fgrIds = IdsOf("FINISHED_GOODS_RECEIPT");
        var finishedGoods = await _context.TrxFinishedGoodsReceipts.AsNoTracking()
            .Where(f => fgrIds.Contains(f.FgrId))
            .Select(f => new { f.FgrId, f.FgrCode, OrderCode = f.ProductionOrder.ProductionOrderCode })
            .ToDictionaryAsync(f => f.FgrId, ct);

        // Phiếu xuất hủy: mã phiếu XH...
        var dispIds = IdsOf("DISPOSAL");
        var disposals = await _context.TrxInventoryDisposals.AsNoTracking()
            .Where(d => dispIds.Contains(d.DisposalId))
            .Select(d => new { d.DisposalId, d.DisposalCode })
            .ToDictionaryAsync(d => d.DisposalId, ct);

        // ── Tồn cuối: dòng mới đã lưu sẵn BalanceAfter; dòng cũ tính lùi từ tồn hiện tại của kho ──
        var running = await _context.TrxInventoryBalances.AsNoTracking()
            .Where(b => b.ProductId == request.ProductId && b.WarehouseId == request.WarehouseId)
            .SumAsync(b => b.Quantity ?? 0, ct);

        var result = new List<StockCardEntryDto>(txs.Count);
        foreach (var t in txs)
        {
            var qty = t.Quantity ?? 0;
            var ending = t.BalanceAfter ?? running;
            running = ending - qty;

            var refId = t.ReferenceId;
            var refType = (t.ReferenceType ?? "").ToUpperInvariant();
            string code = "—";
            string? partner = null;
            decimal? price = t.TransactionPrice;

            switch (refType)
            {
                case "GOODS_RECEIPT" when refId.HasValue:
                    if (receipts.TryGetValue(refId.Value, out var gr))
                    {
                        code = gr.GrCode ?? $"PN{refId:D6}";
                        partner = gr.PartnerName;
                    }
                    // Giá GD = giá nhập trên phiếu (đơn giá sau giảm giá dòng, chưa phân bổ giảm giá tổng phiếu)
                    var grLine = receiptPrices.FirstOrDefault(p => p.GrId == refId);
                    if (grLine != null)
                        price = Math.Round((grLine.UnitPrice ?? grLine.UnitLandedCost ?? 0) * (1 - (grLine.DiscountPercent ?? 0) / 100m), 2, MidpointRounding.AwayFromZero);
                    break;
                case "PURCHASE_RETURN" when refId.HasValue:
                    if (returns.TryGetValue(refId.Value, out var pr))
                    {
                        code = pr.ReturnCode ?? $"THN{refId:D6}";
                        partner = pr.PartnerName;
                    }
                    // Giá GD = giá trả trên phiếu trả hàng nhập
                    price = returnPrices.FirstOrDefault(p => p.PurchaseReturnId == refId)?.ReturnPrice ?? price;
                    break;
                case "TRANSFER" when refId.HasValue:
                    if (transfers.TryGetValue(refId.Value, out var tr))
                    {
                        code = tr.TransferCode ?? $"CK{refId:D6}";
                        partner = t.WarehouseId == tr.SourceWarehouseId ? tr.DestName : tr.SourceName;
                    }
                    // Giá GD = giá chuyển trên phiếu (chưa nhập thì theo giá vốn lúc xuất)
                    var trPrice = transferPrices.FirstOrDefault(p => p.StockTransferId == refId);
                    price = trPrice?.TransferPrice ?? price ?? trPrice?.UnitCost;
                    break;
                case "STOCKTAKE" when refId.HasValue:
                    code = stocktakes.TryGetValue(refId.Value, out var st) && st.StocktakeCode != null
                        ? st.StocktakeCode
                        : $"KK{refId:D6}";
                    price = null;
                    break;
                case "STOCK_ISSUE" when refId.HasValue:
                    if (issues.TryGetValue(refId.Value, out var iss))
                    {
                        code = iss.OrderCode ?? iss.IssueCode ?? $"XK{refId:D6}";
                        partner = iss.CustomerName;
                        // Giá GD = đơn giá bán thực tế trên hóa đơn (sau giảm giá dòng)
                        price = salePrices.FirstOrDefault(p => p.OrderId == iss.SalesOrderId)?.UnitPrice ?? price;
                    }
                    break;
                case "SALES_RETURN" when refId.HasValue:
                    if (salesReturns.TryGetValue(refId.Value, out var sr))
                    {
                        code = sr.ReturnCode ?? $"TH{refId:D6}";
                        partner = sr.PartnerName;
                    }
                    // Giá GD = giá nhập lại trên phiếu trả hàng
                    price = salesReturnPrices.FirstOrDefault(p => p.ReturnRequestId == refId)?.ReturnPrice ?? price;
                    break;
                case "FINISHED_GOODS_RECEIPT" when refId.HasValue:
                    if (finishedGoods.TryGetValue(refId.Value, out var fg))
                    {
                        code = fg.FgrCode ?? $"NTP{refId:D6}";
                        partner = fg.OrderCode;
                    }
                    break;
                case "DISPOSAL" when refId.HasValue:
                    code = disposals.TryGetValue(refId.Value, out var dp) && dp.DisposalCode != null
                        ? dp.DisposalCode
                        : $"XH{refId:D6}";
                    break;
                case "COST_UPDATE" when refId.HasValue:
                    code = $"CB{refId:D6}";
                    price = null;
                    break;
            }

            // Id chứng từ để mở phiếu: bán hàng mở theo hóa đơn (order), còn lại theo id tham chiếu
            int? documentId = refType == "STOCK_ISSUE" && refId.HasValue && issues.TryGetValue(refId.Value, out var issueDoc)
                ? issueDoc.SalesOrderId
                : refId;

            var type = t.TransactionType ?? "";
            result.Add(new StockCardEntryDto(
                TransactionId: t.TransactionId,
                DocumentCode: code,
                ReferenceType: t.ReferenceType,
                ReferenceId: refId,
                DocumentId: refType == "COST_UPDATE" || code == "—" ? null : documentId,
                TransactionDate: t.TransactionDate,
                TransactionType: type,
                TransactionTypeName: TypeNames.GetValueOrDefault(type, type),
                TransactionPrice: price,
                UnitCost: t.UnitCost,
                Quantity: qty,
                EndingBalance: ending,
                PartnerName: string.IsNullOrWhiteSpace(partner) ? null : partner));
        }

        return Result.Success(result);
    }
}
