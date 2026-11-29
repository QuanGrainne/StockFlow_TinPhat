using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Application.Features.PurchaseReturns.Helpers;
using StockFlow.Application.Features.Production.Helpers;

namespace StockFlow.Application.Features.Purchases.Queries;

public record GetPurchasesQuery(
    int? WarehouseId = null,
    List<int>? WarehouseIds = null,
    string? Status = null,
    DateTime? FromDate = null,
    DateTime? ToDate = null,
    int? PartnerId = null,
    string? Search = null
) : IRequest<Result<List<PurchaseListDto>>>;

public class GetPurchasesQueryHandler : IRequestHandler<GetPurchasesQuery, Result<List<PurchaseListDto>>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;

    public GetPurchasesQueryHandler(IStockFlowDbContext context, ICurrentUserService currentUserService)
    {
        _context = context;
        _currentUserService = currentUserService;
    }

    public async Task<Result<List<PurchaseListDto>>> Handle(GetPurchasesQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var query = _context.TrxGoodsReceipts
                .AsNoTracking()
                .Include(r => r.Warehouse)
                .Include(r => r.Partner)
                .Include(r => r.ReceivedByNavigation)
                .Include(r => r.DtlGoodsReceiptItems)
                    .ThenInclude(i => i.Product)
                .AsQueryable();

            // 1. Phân quyền truy cập kho của người dùng (Data Isolation)
            // BR-04: luôn lọc theo kho được gán; chưa được gán / bị thu hồi hết kho → danh sách rỗng
            // (trước đây danh sách rỗng thì bỏ qua lọc nên thấy mọi phiếu nhập – DEF-IT-04).
            var authorizedWarehouseIds = await _currentUserService.GetAuthorizedWarehouseIdsAsync(cancellationToken);
            query = query.Where(r => authorizedWarehouseIds.Contains(r.WarehouseId));

            // 2. Lọc theo kho cụ thể hoặc danh sách kho được chọn
            if (request.WarehouseIds != null && request.WarehouseIds.Count > 0)
            {
                query = query.Where(r => request.WarehouseIds.Contains(r.WarehouseId));
            }
            else if (request.WarehouseId.HasValue && request.WarehouseId.Value > 0)
            {
                query = query.Where(r => r.WarehouseId == request.WarehouseId.Value);
            }

            // 3. Lọc theo trạng thái phiếu
            if (!string.IsNullOrWhiteSpace(request.Status) && !string.Equals(request.Status, "ALL", StringComparison.OrdinalIgnoreCase))
            {
                var normStatus = request.Status.Trim().ToUpperInvariant();
                query = query.Where(r => r.Status != null && r.Status.ToUpper() == normStatus);
            }

            // 4. Lọc theo khoảng thời gian
            if (request.FromDate.HasValue)
            {
                query = query.Where(r => r.ReceivedDate >= request.FromDate.Value);
            }
            if (request.ToDate.HasValue)
            {
                var toDate = request.ToDate.Value.TimeOfDay == TimeSpan.Zero
                    ? request.ToDate.Value.Date.AddDays(1).AddTicks(-1)
                    : request.ToDate.Value;
                query = query.Where(r => r.ReceivedDate <= toDate);
            }

            // 5. Lọc theo Nhà cung cấp
            if (request.PartnerId.HasValue && request.PartnerId.Value > 0)
            {
                query = query.Where(r => r.PartnerId == request.PartnerId.Value);
            }

            // 6. Tìm kiếm theo từ khóa (Mã phiếu, Mã PO ngoài, Tên/Mã NCC, Tên/Mã sản phẩm)
            if (!string.IsNullOrWhiteSpace(request.Search))
            {
                var term = request.Search.Trim().ToLower();
                query = query.Where(r =>
                    (r.GrCode != null && r.GrCode.ToLower().Contains(term)) ||
                    (r.ExternalPoNumber != null && r.ExternalPoNumber.ToLower().Contains(term)) ||
                    (r.Partner.PartnerName != null && r.Partner.PartnerName.ToLower().Contains(term)) ||
                    (r.Partner.PartnerCode != null && r.Partner.PartnerCode.ToLower().Contains(term)) ||
                    r.DtlGoodsReceiptItems.Any(i =>
                        (i.Product.ProductName != null && i.Product.ProductName.ToLower().Contains(term)) ||
                        (i.Product.ProductCode != null && i.Product.ProductCode.ToLower().Contains(term))
                    )
                );
            }

            var receipts = await query
                .OrderByDescending(r => r.ReceivedDate)
                .ThenByDescending(r => r.GrId)
                .ToListAsync(cancellationToken);

            // Tải các giao dịch thanh toán để tính số tiền đã trả cho từng phiếu
            var receiptIds = receipts.Select(r => r.GrId).ToList();
            var payments = await _context.TrxFinancialTransactions
                .AsNoTracking()
                .Where(t => t.TxType == "SUPPLIER_PAYMENT" && t.Status != "CANCELLED" // bỏ khoản trả đã hủy (khi hủy phiếu)
                            && t.ReferenceType == "GOODS_RECEIPT" && t.ReferenceId.HasValue && receiptIds.Contains(t.ReferenceId.Value))
                .GroupBy(t => t.ReferenceId!.Value)
                .Select(g => new { GrId = g.Key, TotalPaid = g.Sum(x => x.Amount ?? 0) })
                .ToDictionaryAsync(x => x.GrId, x => x.TotalPaid, cancellationToken);

            // Phiếu trả hàng nhập (phần tính vào công nợ) được trừ vào số còn nợ của phiếu nhập gốc
            var openByReceipt = receipts
                .Where(r => r.Status == "COMPLETED")
                .ToDictionary(
                    r => r.GrId,
                    r => Math.Max(0, PurchaseItemMapper.NetTotal(r.DtlGoodsReceiptItems) - payments.GetValueOrDefault(r.GrId)));
            var offsets = await ReturnOffsetCalculator.ComputeAsync(_context, openByReceipt, cancellationToken);

            var result = receipts.Select(r =>
            {
                decimal totalQty = r.DtlGoodsReceiptItems.Sum(i => i.AcceptedQty ?? i.ReceivedQty ?? i.OrderedQty ?? 0);
                decimal totalAmount = PurchaseItemMapper.NetTotal(r.DtlGoodsReceiptItems); // đã trừ giảm giá dòng + phiếu

                payments.TryGetValue(r.GrId, out decimal paidAmount);

                // Cần trả NCC = Tổng cộng − Đã trả − Trả hàng nhập trừ vào công nợ
                decimal debtAmount = Math.Max(0, totalAmount - paidAmount - offsets.OffsetByReceipt.GetValueOrDefault(r.GrId));

                string receivedByName = r.ReceivedByNavigation?.FullName ?? r.ReceivedByNavigation?.Username ?? $"NV #{r.ReceivedBy}";

                return new PurchaseListDto(
                    r.GrId,
                    r.GrCode ?? $"PN{r.GrId:D6}",
                    r.ExternalPoNumber,
                    r.WarehouseId,
                    r.Warehouse?.WarehouseCode ?? $"K{r.WarehouseId}",
                    r.Warehouse?.WarehouseName ?? $"Kho #{r.WarehouseId}",
                    r.PartnerId,
                    r.Partner?.PartnerCode ?? $"NCC{r.PartnerId}",
                    r.Partner?.PartnerName ?? "Nhà cung cấp",
                    r.ReceivedDate,
                    r.Status ?? "COMPLETED",
                    r.ReceivedBy,
                    receivedByName,
                    r.DtlGoodsReceiptItems.Count,
                    totalQty,
                    totalAmount,
                    paidAmount,
                    debtAmount,
                    r.Notes
                );
            }).ToList();

            // Phiếu nhập lại NVL thừa của lệnh sản xuất (mã PN chung dãy): hiện cùng danh sách, không có NCC / công nợ.
            // Lọc theo NCC hoặc trạng thái khác "Đã nhập hàng" thì không có các phiếu này.
            var statusAllowsReturns = string.IsNullOrWhiteSpace(request.Status)
                || string.Equals(request.Status, "ALL", StringComparison.OrdinalIgnoreCase)
                || string.Equals(request.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase);
            if (statusAllowsReturns && !(request.PartnerId > 0))
            {
                var warehouseFilter = request.WarehouseIds is { Count: > 0 } ? request.WarehouseIds
                    : request.WarehouseId > 0 ? new List<int> { request.WarehouseId.Value } : null;
                DateTime? toDate = request.ToDate.HasValue && request.ToDate.Value.TimeOfDay == TimeSpan.Zero
                    ? request.ToDate.Value.Date.AddDays(1).AddTicks(-1)
                    : request.ToDate;
                var returnRows = await ProductionReturnReader.RowsAsync(
                    _context, authorizedWarehouseIds, warehouseFilter, request.FromDate, toDate, request.Search, cancellationToken);
                result.AddRange(returnRows.Select(r => new PurchaseListDto(
                    -r.StockIssueId,
                    r.Code,
                    null,
                    r.WarehouseId,
                    r.WarehouseCode ?? $"K{r.WarehouseId}",
                    r.WarehouseName ?? $"Kho #{r.WarehouseId}",
                    0,
                    "",
                    $"Nhập lại NVL – {r.ProductionOrderCode}",
                    r.Date,
                    "COMPLETED",
                    r.CreatedBy,
                    r.CreatedByName ?? $"NV #{r.CreatedBy}",
                    r.LineCount,
                    r.TotalQuantity,
                    r.TotalAmount,
                    0,
                    0,
                    r.Reason,
                    "PRODUCTION_RETURN",
                    r.StockIssueId,
                    r.ProductionOrderId,
                    r.ProductionOrderCode)));
                result = result.OrderByDescending(r => r.ReceivedDate).ThenByDescending(r => Math.Abs(r.GrId)).ToList();
            }

            return Result.Success(result);
        }
        catch (Exception ex)
        {
            return Result.Failure<List<PurchaseListDto>>($"Lỗi khi tải danh sách phiếu nhập hàng: {ex.Message}");
        }
    }
}
