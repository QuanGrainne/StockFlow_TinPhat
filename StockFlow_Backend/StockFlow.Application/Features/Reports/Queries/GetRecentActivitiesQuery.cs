using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Disposals.Helpers;
using StockFlow.Application.Features.PurchaseReturns.Helpers;
using StockFlow.Application.Features.Reports.DTOs;
using StockFlow.Application.Features.Reports.Helpers;
using StockFlow.Application.Features.SalesBookings.Common;
using StockFlow.Application.Features.SalesReturns.Queries;
using StockFlow.Application.Features.Stocktakes.Helpers;
using StockFlow.Application.Features.Transfers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Reports.Queries;

/// <summary>
/// Hoạt động gần đây trên màn Báo cáo tổng quan: các chứng từ vừa hoàn thành tại kho được phân quyền (BR-04),
/// mới nhất trước, gồm cả các lần hủy chứng từ. Lấy thẳng từ bảng chứng từ và thẻ kho (không có bảng nhật ký riêng), chỉ đọc dữ liệu.
/// </summary>
public record GetRecentActivitiesQuery(int? WarehouseId, int Limit = GetRecentActivitiesQueryHandler.DefaultLimit, DateTime? Before = null)
    : IRequest<Result<List<RecentActivityDto>>>;

public class GetRecentActivitiesQueryHandler : IRequestHandler<GetRecentActivitiesQuery, Result<List<RecentActivityDto>>>
{
    public const int DefaultLimit = 20;
    public const int MaxLimit = 50;
    private const string Completed = "COMPLETED";
    private const string Cancelled = "CANCELLED";
    /// <summary>reference_type của thẻ kho phiếu nhập hàng (CompletePurchaseCommand / PurchaseStockOps)</summary>
    private const string GoodsReceiptReferenceType = "GOODS_RECEIPT";
    /// <summary>Loại thẻ kho khi xuất / nhận phiếu chuyển (CompleteTransferCommand / ReceiveTransferCommand)</summary>
    private const string TransferOutType = "TRANSFER_OUT";
    private const string TransferInType = "TRANSFER_IN";

    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public GetRecentActivitiesQueryHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    public async Task<Result<List<RecentActivityDto>>> Handle(GetRecentActivitiesQuery request, CancellationToken ct)
    {
        var (ids, error) = await ReportScope.ResolveWarehousesAsync(_currentUser, request.WarehouseId, ct);
        if (error != null) return Result.Failure<List<RecentActivityDto>>(error);
        if (ids.Count == 0) return Result.Success(new List<RecentActivityDto>());

        var limit = Math.Clamp(request.Limit, 1, MaxLimit);
        // Cuộn xem tiếp: chỉ lấy hoạt động từ mốc này trở về trước (gồm cả mốc, phía giao diện bỏ dòng trùng)
        var before = request.Before ?? new DateTime(9999, 12, 31);
        var rows = new List<RecentActivityDto>();

        // Mỗi nguồn lấy tối đa `limit` chứng từ mới nhất rồi gộp lại, sắp theo thời gian.
        // Đây là lịch sử: chứng từ đã hoàn thành rồi bị hủy vẫn giữ dòng hoàn thành, việc hủy là một dòng riêng ở cuối.

        // Hóa đơn (hoàn thành, kể cả đã hủy sau đó) + mọi phiếu đặt hàng (kể cả đã hủy sau đó)
        rows.AddRange(await _context.TrxOrders.AsNoTracking()
            .Where(o => o.OrderDate != null && o.WarehouseId != null && ids.Contains(o.WarehouseId.Value)
                        && ((o.OrderType == SalesFigures.InvoiceOrderType
                             && (o.Status == SalesFigures.CompletedStatus || o.Status == Cancelled))
                            || o.OrderType == SalesBookingOps.OrderType))
            .Where(o => o.OrderDate <= before)
            .OrderByDescending(o => o.OrderDate)
            .Take(limit)
            .Select(o => new RecentActivityDto
            {
                Type = o.OrderType == SalesBookingOps.OrderType ? RecentActivityType.Booking : RecentActivityType.Invoice,
                DocumentId = o.OrderId,
                DocumentCode = o.OrderCode ?? "",
                OccurredAt = o.OrderDate!.Value,
                UserId = o.CreatedBy,
                WarehouseId = o.WarehouseId!.Value,
                Value = o.TotalAmount ?? 0,
            })
            .ToListAsync(ct));

        // Khách trả hàng
        rows.AddRange(await _context.TrxReturnRequests.AsNoTracking()
            .Where(r => (r.Status == SalesReturnOps.Completed
                         || (r.Status == SalesReturnOps.Cancelled
                             && _context.TrxInventoryTransactions.Any(x => x.ReferenceType == SalesReturnOps.ReferenceType && x.ReferenceId == r.ReturnRequestId
                                    && x.TransactionType == SalesReturnOps.StockCancelType)))
                        && r.RequestDate != null
                        && r.WarehouseId != null && ids.Contains(r.WarehouseId.Value))
            .Where(r => r.RequestDate <= before)
            .OrderByDescending(r => r.RequestDate)
            .Take(limit)
            .Select(r => new RecentActivityDto
            {
                Type = RecentActivityType.SalesReturn,
                DocumentId = r.ReturnRequestId,
                DocumentCode = r.ReturnCode ?? "",
                OccurredAt = r.RequestDate!.Value,
                UserId = r.CreatedBy,
                WarehouseId = r.WarehouseId!.Value,
                Value = r.TotalAmount,
            })
            .ToListAsync(ct));

        // Nhập hàng: giá trị = Σ SL thực nhập × giá vốn đã trừ giảm giá dòng + phiếu
        // (cùng cách tính tổng tiền của màn Nhập hàng – PurchaseItemMapper.NetTotal)
        rows.AddRange(await _context.TrxGoodsReceipts.AsNoTracking()
            .Where(g => (g.Status == Completed
                         || (g.Status == Cancelled && _context.TrxInventoryTransactions.Any(x => x.ReferenceType == GoodsReceiptReferenceType && x.ReferenceId == g.GrId
                                    && x.TransactionType == "INBOUND_RECEIPT_CANCEL")))
                        && g.ReceivedDate != null && ids.Contains(g.WarehouseId))
            .Where(g => g.ReceivedDate <= before)
            .OrderByDescending(g => g.ReceivedDate)
            .Take(limit)
            .Select(g => new RecentActivityDto
            {
                Type = RecentActivityType.Purchase,
                DocumentId = g.GrId,
                DocumentCode = g.GrCode ?? "",
                OccurredAt = g.ReceivedDate!.Value,
                UserId = g.ReceivedBy,
                WarehouseId = g.WarehouseId,
                Value = g.DtlGoodsReceiptItems.Sum(i =>
                    (i.AcceptedQty ?? i.ReceivedQty ?? i.OrderedQty ?? 0) * (i.UnitLandedCost ?? 0)),
            })
            .ToListAsync(ct));

        // Trả hàng nhập
        rows.AddRange(await _context.TrxPurchaseReturns.AsNoTracking()
            .Where(r => (r.Status == PurchaseReturnLogic.Completed
                         || (r.Status == PurchaseReturnLogic.Cancelled
                             && _context.TrxInventoryTransactions.Any(x => x.ReferenceType == PurchaseReturnLogic.ReferenceType && x.ReferenceId == r.PurchaseReturnId
                                    && x.TransactionType == "PURCHASE_RETURN_CANCEL")))
                        && r.ReturnDate != null && ids.Contains(r.WarehouseId))
            .Where(r => r.ReturnDate <= before)
            .OrderByDescending(r => r.ReturnDate)
            .Take(limit)
            .Select(r => new RecentActivityDto
            {
                Type = RecentActivityType.PurchaseReturn,
                DocumentId = r.PurchaseReturnId,
                DocumentCode = r.ReturnCode ?? "",
                OccurredAt = r.ReturnDate!.Value,
                UserId = r.CreatedBy,
                WarehouseId = r.WarehouseId,
                Value = r.TotalAmount ?? 0,
            })
            .ToListAsync(ct));

        // Chuyển hàng đi (kho xuất): phiếu đã xuất, giá trị theo giá chuyển (thiếu thì giá vốn).
        // Người xuất = người ghi thẻ kho xuất chuyển (TRANSFER_OUT), phiếu cũ không có thì lấy người tạo phiếu
        rows.AddRange(await _context.TrxStockTransfers.AsNoTracking()
            .Where(t => (t.Status == TransferStatus.InTransit || t.Status == TransferStatus.Received
                         || (t.Status == TransferStatus.Cancelled
                             && _context.TrxInventoryTransactions.Any(x => x.ReferenceType == TransferStockOps.ReferenceType && x.ReferenceId == t.StockTransferId
                                    && x.TransactionType == TransferOutType)))
                        && t.TransferDate != null && ids.Contains(t.SourceWarehouseId))
            .Where(t => t.TransferDate <= before)
            .OrderByDescending(t => t.TransferDate)
            .Take(limit)
            .Select(t => new RecentActivityDto
            {
                Type = RecentActivityType.TransferOut,
                DocumentId = t.StockTransferId,
                DocumentCode = t.TransferCode ?? "",
                OccurredAt = t.TransferDate!.Value,
                UserId = _context.TrxInventoryTransactions
                    .Where(x => x.ReferenceType == TransferStockOps.ReferenceType && x.ReferenceId == t.StockTransferId
                                && x.TransactionType == TransferOutType)
                    .OrderBy(x => x.TransactionId)
                    .Select(x => (int?)x.CreatedBy)
                    .FirstOrDefault() ?? t.CreatedBy,
                WarehouseId = t.SourceWarehouseId,
                Value = t.DtlStockTransferItems.Sum(i => (i.IssuedQuantity ?? i.Quantity ?? 0) * (i.TransferPrice ?? i.UnitCost ?? 0)),
            })
            .ToListAsync(ct));

        // Nhận hàng chuyển (kho nhận): người nhận = người ghi thẻ kho nhập chuyển (TRANSFER_IN), như màn Chuyển hàng
        rows.AddRange(await _context.TrxStockTransfers.AsNoTracking()
            .Where(t => (t.Status == TransferStatus.Received || t.Status == TransferStatus.Cancelled)
                        && t.ReceivedDate != null && ids.Contains(t.DestWarehouseId))
            .Where(t => t.ReceivedDate <= before)
            .OrderByDescending(t => t.ReceivedDate)
            .Take(limit)
            .Select(t => new RecentActivityDto
            {
                Type = RecentActivityType.TransferIn,
                DocumentId = t.StockTransferId,
                DocumentCode = t.TransferCode ?? "",
                OccurredAt = t.ReceivedDate!.Value,
                UserId = _context.TrxInventoryTransactions
                    .Where(x => x.ReferenceType == TransferStockOps.ReferenceType && x.ReferenceId == t.StockTransferId
                                && x.TransactionType == TransferInType)
                    .OrderBy(x => x.TransactionId)
                    .Select(x => (int?)x.CreatedBy)
                    .FirstOrDefault(),
                WarehouseId = t.DestWarehouseId,
                Value = t.DtlStockTransferItems.Sum(i =>
                    (i.ReceivedQuantity ?? i.IssuedQuantity ?? i.Quantity ?? 0) * (i.TransferPrice ?? i.UnitCost ?? 0)),
            })
            .ToListAsync(ct));

        // Kiểm kho đã cân bằng
        rows.AddRange(await _context.TrxStocktakes.AsNoTracking()
            .Where(s => (s.Status == StocktakeLogic.Balanced || s.Status == StocktakeLogic.Cancelled)
                        && s.BalancedDate != null && ids.Contains(s.WarehouseId))
            .Where(s => s.BalancedDate <= before)
            .OrderByDescending(s => s.BalancedDate)
            .Take(limit)
            .Select(s => new RecentActivityDto
            {
                Type = RecentActivityType.Stocktake,
                DocumentId = s.StocktakeId,
                DocumentCode = s.StocktakeCode ?? "",
                OccurredAt = s.BalancedDate!.Value,
                UserId = s.BalancedBy ?? s.ConductedBy,
                WarehouseId = s.WarehouseId,
            })
            .ToListAsync(ct));

        // Xuất hủy
        rows.AddRange(await _context.TrxInventoryDisposals.AsNoTracking()
            .Where(d => (d.Status == DisposalStatus.Completed
                         || (d.Status == DisposalStatus.Cancelled
                             && _context.TrxInventoryTransactions.Any(x => x.ReferenceType == DisposalLogic.ReferenceType && x.ReferenceId == d.DisposalId
                                    && x.TransactionType == DisposalLogic.CancelTransactionType)))
                        && d.DisposalDate != null && ids.Contains(d.WarehouseId))
            .Where(d => d.DisposalDate <= before)
            .OrderByDescending(d => d.DisposalDate)
            .Take(limit)
            .Select(d => new RecentActivityDto
            {
                Type = RecentActivityType.Disposal,
                DocumentId = d.DisposalId,
                DocumentCode = d.DisposalCode ?? "",
                OccurredAt = d.DisposalDate!.Value,
                UserId = d.ProcessedBy,
                WarehouseId = d.WarehouseId,
            })
            .ToListAsync(ct));

        // Xuất NVL sản xuất
        rows.AddRange(await _context.TrxStockIssues.AsNoTracking()
            .Where(i => i.IssueType == StockIssueType.Production && i.Status == Completed
                        && (i.ProcessedDate != null || i.RequestedDate != null) && ids.Contains(i.WarehouseId))
            .Where(i => (i.ProcessedDate ?? i.RequestedDate) <= before)
            .OrderByDescending(i => i.ProcessedDate ?? i.RequestedDate)
            .Take(limit)
            .Select(i => new RecentActivityDto
            {
                Type = RecentActivityType.MaterialIssue,
                DocumentId = i.StockIssueId,
                DocumentCode = i.IssueCode ?? "",
                OccurredAt = (i.ProcessedDate ?? i.RequestedDate)!.Value,
                UserId = i.ProcessedBy ?? i.RequestedBy,
                WarehouseId = i.WarehouseId,
            })
            .ToListAsync(ct));

        // Nhập kho thành phẩm
        rows.AddRange(await _context.TrxFinishedGoodsReceipts.AsNoTracking()
            .Where(f => f.Status == Completed && f.ReceivedDate != null && ids.Contains(f.WarehouseId))
            .Where(f => f.ReceivedDate <= before)
            .OrderByDescending(f => f.ReceivedDate)
            .Take(limit)
            .Select(f => new RecentActivityDto
            {
                Type = RecentActivityType.FinishedGoods,
                DocumentId = f.FgrId,
                DocumentCode = f.FgrCode ?? "",
                OccurredAt = f.ReceivedDate!.Value,
                UserId = f.ReceivedBy,
                WarehouseId = f.WarehouseId,
            })
            .ToListAsync(ct));

        // ── Hủy chứng từ ──
        // Hủy hóa đơn / đặt hàng: đơn lưu người hủy (UpdatedBy) và thời điểm hủy (UpdatedAt)
        rows.AddRange(await _context.TrxOrders.AsNoTracking()
            .Where(o => o.Status == Cancelled && o.UpdatedAt != null && o.WarehouseId != null && ids.Contains(o.WarehouseId.Value)
                        && (o.OrderType == SalesFigures.InvoiceOrderType || o.OrderType == SalesBookingOps.OrderType))
            .Where(o => o.UpdatedAt <= before)
            .OrderByDescending(o => o.UpdatedAt)
            .Take(limit)
            .Select(o => new RecentActivityDto
            {
                Type = o.OrderType == SalesBookingOps.OrderType ? RecentActivityType.Booking : RecentActivityType.Invoice,
                Cancelled = true,
                DocumentId = o.OrderId,
                DocumentCode = o.OrderCode ?? "",
                OccurredAt = o.UpdatedAt!.Value,
                UserId = o.UpdatedBy ?? o.CreatedBy,
                WarehouseId = o.WarehouseId!.Value,
                Value = o.TotalAmount ?? 0,
            })
            .ToListAsync(ct));

        // Hủy phiếu kho đã ảnh hưởng tồn (chuyển hàng, nhập hàng, trả hàng, kiểm kho, xuất hủy): mỗi lần hủy ghi thẻ kho
        // hoàn hàng kèm người hủy và thời điểm → gộp theo chứng từ. Phiếu tạm bị hủy không ghi thẻ kho nên không có ở đây.
        var cancelStockTypes = CancelStockTypes;
        var cancels = await _context.TrxInventoryTransactions.AsNoTracking()
            .Where(x => x.TransactionType != null && cancelStockTypes.Contains(x.TransactionType)
                        && x.ReferenceType != null && x.ReferenceId != null && x.TransactionDate != null
                        && x.TransactionDate <= before && ids.Contains(x.WarehouseId))
            .GroupBy(x => new { x.ReferenceType, x.ReferenceId })
            .Select(g => new
            {
                ReferenceType = g.Key.ReferenceType!,
                ReferenceId = g.Key.ReferenceId!.Value,
                At = g.Max(x => x.TransactionDate)!.Value,
                UserId = g.Max(x => x.CreatedBy),
                WarehouseId = g.Min(x => x.WarehouseId),
            })
            .OrderByDescending(x => x.At)
            .Take(limit)
            .ToListAsync(ct);
        rows.AddRange(await MapCancelledDocumentsAsync(
            cancels.Select(c => (c.ReferenceType, c.ReferenceId, c.At, c.UserId, c.WarehouseId)).ToList(), ct));

        var latest = rows
            .OrderByDescending(r => r.OccurredAt)
            .ThenByDescending(r => r.DocumentId)
            .Take(limit)
            .ToList();

        var userIds = latest.Where(r => r.UserId.HasValue).Select(r => r.UserId!.Value).Distinct().ToList();
        var userNames = await _context.SecUsers.AsNoTracking()
            .Where(u => userIds.Contains(u.UserId))
            .ToDictionaryAsync(u => u.UserId, u => u.FullName ?? u.Username ?? "", ct);
        var warehouseIds = latest.Select(r => r.WarehouseId).Distinct().ToList();
        var warehouseNames = await _context.MstWarehouses.AsNoTracking()
            .Where(w => warehouseIds.Contains(w.WarehouseId))
            .ToDictionaryAsync(w => w.WarehouseId, w => w.WarehouseName ?? "", ct);

        foreach (var r in latest)
        {
            r.UserName = r.UserId.HasValue ? userNames.GetValueOrDefault(r.UserId.Value) : null;
            r.WarehouseName = warehouseNames.GetValueOrDefault(r.WarehouseId) ?? "";
            if (r.Value.HasValue) r.Value = Math.Round(r.Value.Value, 0, MidpointRounding.AwayFromZero);
        }
        return Result.Success(latest);
    }

    /// <summary>Loại thẻ kho ghi khi hủy phiếu kho (hủy hóa đơn lấy từ bảng đơn nên không có ở đây)</summary>
    private static readonly string[] CancelStockTypes =
    {
        "TRANSFER_CANCEL_IN", "TRANSFER_CANCEL_OUT", "INBOUND_RECEIPT_CANCEL", "PURCHASE_RETURN_CANCEL",
        SalesReturnOps.StockCancelType, "STOCKTAKE_CANCEL_IN", "STOCKTAKE_CANCEL_OUT", DisposalLogic.CancelTransactionType,
    };

    /// <summary>Gắn mã chứng từ và loại hoạt động cho các lần hủy lấy từ thẻ kho (theo reference_type).</summary>
    private async Task<List<RecentActivityDto>> MapCancelledDocumentsAsync(
        List<(string ReferenceType, int ReferenceId, DateTime At, int UserId, int WarehouseId)> cancels, CancellationToken ct)
    {
        List<int> IdsOf(string referenceType) =>
            cancels.Where(c => c.ReferenceType == referenceType).Select(c => c.ReferenceId).Distinct().ToList();

        var transferIds = IdsOf(TransferStockOps.ReferenceType);
        var receiptIds = IdsOf(GoodsReceiptReferenceType);
        var purchaseReturnIds = IdsOf(PurchaseReturnLogic.ReferenceType);
        var salesReturnIds = IdsOf(SalesReturnOps.ReferenceType);
        var stocktakeIds = IdsOf(StocktakeLogic.ReferenceType);
        var disposalIds = IdsOf(DisposalLogic.ReferenceType);

        // reference_type → (loại hoạt động, mã chứng từ theo id)
        var codes = new Dictionary<string, (string Type, Dictionary<int, string> Codes)>
        {
            [TransferStockOps.ReferenceType] = (RecentActivityType.TransferOut, transferIds.Count == 0 ? new() :
                await _context.TrxStockTransfers.AsNoTracking().Where(t => transferIds.Contains(t.StockTransferId))
                    .ToDictionaryAsync(t => t.StockTransferId, t => t.TransferCode ?? "", ct)),
            [GoodsReceiptReferenceType] = (RecentActivityType.Purchase, receiptIds.Count == 0 ? new() :
                await _context.TrxGoodsReceipts.AsNoTracking().Where(g => receiptIds.Contains(g.GrId))
                    .ToDictionaryAsync(g => g.GrId, g => g.GrCode ?? "", ct)),
            [PurchaseReturnLogic.ReferenceType] = (RecentActivityType.PurchaseReturn, purchaseReturnIds.Count == 0 ? new() :
                await _context.TrxPurchaseReturns.AsNoTracking().Where(r => purchaseReturnIds.Contains(r.PurchaseReturnId))
                    .ToDictionaryAsync(r => r.PurchaseReturnId, r => r.ReturnCode ?? "", ct)),
            [SalesReturnOps.ReferenceType] = (RecentActivityType.SalesReturn, salesReturnIds.Count == 0 ? new() :
                await _context.TrxReturnRequests.AsNoTracking().Where(r => salesReturnIds.Contains(r.ReturnRequestId))
                    .ToDictionaryAsync(r => r.ReturnRequestId, r => r.ReturnCode ?? "", ct)),
            [StocktakeLogic.ReferenceType] = (RecentActivityType.Stocktake, stocktakeIds.Count == 0 ? new() :
                await _context.TrxStocktakes.AsNoTracking().Where(s => stocktakeIds.Contains(s.StocktakeId))
                    .ToDictionaryAsync(s => s.StocktakeId, s => s.StocktakeCode ?? "", ct)),
            [DisposalLogic.ReferenceType] = (RecentActivityType.Disposal, disposalIds.Count == 0 ? new() :
                await _context.TrxInventoryDisposals.AsNoTracking().Where(d => disposalIds.Contains(d.DisposalId))
                    .ToDictionaryAsync(d => d.DisposalId, d => d.DisposalCode ?? "", ct)),
        };

        var result = new List<RecentActivityDto>();
        foreach (var c in cancels)
        {
            if (!codes.TryGetValue(c.ReferenceType, out var map) || !map.Codes.TryGetValue(c.ReferenceId, out var code)) continue;
            result.Add(new RecentActivityDto
            {
                Type = map.Type,
                Cancelled = true,
                DocumentId = c.ReferenceId,
                DocumentCode = code,
                OccurredAt = c.At,
                UserId = c.UserId,
                WarehouseId = c.WarehouseId,
            });
        }
        return result;
    }
}
