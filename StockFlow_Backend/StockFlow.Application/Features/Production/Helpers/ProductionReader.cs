using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Production.Helpers;

/// <summary>
/// Đọc dữ liệu sản xuất thành DTO (dùng chung cho Query và để trả kết quả sau Command).
/// Dữ liệu kho (phiếu xuất, phiếu nhập, tồn) chỉ lấy của các kho người dùng được phân quyền (BR-04).
/// </summary>
public static class ProductionReader
{
    // ─── BOM ────────────────────────────────────────────────────────────────

    /// <summary>Chiếu BOM ra DTO; lọc / sắp xếp phải làm trên <paramref name="boms"/> trước (EF không dịch được điều kiện trên record DTO).</summary>
    public static IQueryable<BomSummaryDto> BomSummaries(IQueryable<MstBom> boms) =>
        boms.AsNoTracking().Select(b => new BomSummaryDto(
            b.BomId,
            b.BomName ?? "",
            b.Version ?? "",
            b.ProductId,
            b.Product.ProductCode ?? "",
            b.Product.ProductName ?? "",
            b.Product.BaseUnit.UnitName ?? "",
            b.IsActive == true,
            b.DtlBomItems.Count,
            b.CreatedAt,
            b.Description,
            b.TrxProductionOrders.Any() || b.DtlProductionOrderItems.Any()));

    public static async Task<BomDetailDto?> BomDetailAsync(IStockFlowDbContext context, int bomId, CancellationToken ct)
    {
        var summary = await BomSummaries(context.MstBoms.Where(b => b.BomId == bomId)).FirstOrDefaultAsync(ct);
        if (summary == null) return null;

        var items = await context.DtlBomItems.AsNoTracking()
            .Where(i => i.BomId == bomId)
            .OrderBy(i => i.BomItemId)
            .Select(i => new
            {
                i.BomItemId,
                i.MaterialId,
                Code = i.Material.ProductCode ?? "",
                Name = i.Material.ProductName ?? "",
                Unit = i.Unit.UnitName ?? "",
                Qty = i.Quantity ?? 0,
                Rate = i.WastageRate ?? 0,
                Cost = i.Material.MovingAverageCost ?? 0,
            })
            .ToListAsync(ct);

        return new BomDetailDto(summary, items.Select(i => new BomItemDto(
            i.BomItemId, i.MaterialId, i.Code, i.Name, i.Unit, i.Qty, i.Rate,
            Math.Round(i.Qty * (1 + i.Rate / 100m), 6, MidpointRounding.AwayFromZero),
            i.Cost)).ToList());
    }

    // ─── Lệnh sản xuất ─────────────────────────────────────────────────────

    private sealed record OrderItemRow(
        int ProductionOrderItemId, int ProductId, string? ProductCode, string? ProductName, string? UnitName,
        int BomId, string? BomCode, string? BomVersion, decimal Planned, decimal Received, string? Notes);

    private sealed record OrderRow(
        int ProductionOrderId, string? Code, int ProductId, string? ProductCode, string? ProductName, string? UnitName,
        int BomId, string? BomCode, string? BomVersion, decimal? Planned, decimal? Received, decimal Defect,
        DateTime? StartDate, DateTime? EndDate, string? Workshop, string? Status, string? CreatorFullName,
        string? CreatorUsername, int RequirementCount, int ShortageLines, int ReviewFlags, string? Notes,
        List<OrderItemRow> Items, int? ProductionPlanId, string? ProductionPlanCode,
        int? PlanWarehouseId, string? PlanWarehouseName);

    private static IQueryable<OrderRow> OrderRows(IQueryable<TrxProductionOrder> orders) =>
        orders.AsNoTracking().Select(o => new OrderRow(
            o.ProductionOrderId,
            o.ProductionOrderCode,
            o.ProductId,
            o.Product.ProductCode,
            o.Product.ProductName,
            o.Product.BaseUnit.UnitName,
            o.BomId,
            o.Bom.BomName,
            o.Bom.Version,
            o.PlannedQuantity,
            o.ActualQuantity,
            o.TrxProductionReports.Sum(r => r.DefectQty ?? 0),
            o.StartDate,
            o.EndDate,
            o.Workshop,
            o.Status,
            o.CreatedByNavigation.FullName,
            o.CreatedByNavigation.Username,
            o.TrxProductionMaterialRequirements.Count(),
            o.TrxProductionMaterialRequirements.Count(r => (r.ShortageQty ?? 0) > 0),
            o.TrxFinishedGoodsReceipts.Count(f => f.NeedsReview),
            o.Notes,
            o.DtlProductionOrderItems
                .OrderBy(i => i.ProductionOrderItemId)
                .Select(i => new OrderItemRow(
                    i.ProductionOrderItemId,
                    i.ProductId,
                    i.Product.ProductCode,
                    i.Product.ProductName,
                    i.Product.BaseUnit.UnitName,
                    i.BomId,
                    i.Bom.BomName,
                    i.Bom.Version,
                    i.PlannedQuantity,
                    i.ActualQuantity,
                    i.Notes))
                .ToList(),
            o.ProductionPlanId,
            o.ProductionPlan != null ? o.ProductionPlan.PlanCode : null,
            o.ProductionPlan != null ? o.ProductionPlan.WarehouseId : null,
            o.ProductionPlan != null && o.ProductionPlan.Warehouse != null ? o.ProductionPlan.Warehouse.WarehouseName : null));

    private static ProductionOrderSummaryDto ToSummary(OrderRow o)
    {
        var items = o.Items.Count > 0
            ? o.Items.Select(i =>
            {
                var itemProgress = i.Planned > 0 ? Math.Min(100, Math.Round(i.Received * 100 / i.Planned, 1)) : 0;
                return new ProductionOrderProductItemDto(
                    i.ProductionOrderItemId,
                    i.ProductId,
                    i.ProductCode ?? "",
                    i.ProductName ?? "",
                    i.UnitName ?? "",
                    i.BomId,
                    i.BomCode ?? "",
                    i.BomVersion ?? "",
                    i.Planned,
                    i.Received,
                    Math.Max(0, i.Planned - i.Received),
                    itemProgress,
                    i.Notes);
            }).ToList()
            : new List<ProductionOrderProductItemDto>
            {
                new(
                    0,
                    o.ProductId,
                    o.ProductCode ?? "",
                    o.ProductName ?? "",
                    o.UnitName ?? "",
                    o.BomId,
                    o.BomCode ?? "",
                    o.BomVersion ?? "",
                    o.Planned ?? 0,
                    o.Received ?? 0,
                    Math.Max(0, (o.Planned ?? 0) - (o.Received ?? 0)),
                    (o.Planned ?? 0) > 0 ? Math.Min(100, Math.Round((o.Received ?? 0) * 100 / (o.Planned ?? 0), 1)) : 0,
                    null)
            };

        var planned = o.Planned ?? 0;
        var received = o.Received ?? 0;
        var progress = planned > 0 ? Math.Min(100, Math.Round(received * 100 / planned, 1)) : 0;
        var productCode = items.Count > 1
            ? string.Join(", ", items.Select(i => i.ProductCode).Where(c => !string.IsNullOrWhiteSpace(c)))
            : (o.ProductCode ?? "");
        var productName = items.Count > 1
            ? string.Join(", ", items.Select(i => i.ProductName).Where(n => !string.IsNullOrWhiteSpace(n)))
            : (o.ProductName ?? "");
        var isFullyIssued = o.RequirementCount > 0 && o.ShortageLines == 0;
        var isFullyReceived = items.Count > 0
            ? items.All(i => i.PlannedQuantity > 0 && i.ReceivedQuantity >= i.PlannedQuantity)
            : (planned > 0 && received >= planned);

        return new ProductionOrderSummaryDto(
            o.ProductionOrderId,
            o.Code ?? "",
            o.ProductId,
            productCode,
            productName,
            o.UnitName ?? "",
            o.BomId,
            o.BomCode ?? "",
            o.BomVersion ?? "",
            planned,
            received,
            o.Defect,
            progress,
            o.StartDate,
            o.EndDate,
            o.Workshop,
            o.Status ?? ProductionOrderStatus.NotStarted,
            !string.IsNullOrWhiteSpace(o.CreatorFullName) ? o.CreatorFullName! : o.CreatorUsername ?? "",
            o.ShortageLines > 0 ? "SHORTAGE" : "FULL",
            o.ShortageLines,
            o.ReviewFlags,
            isFullyIssued,
            isFullyReceived,
            items,
            o.ProductionPlanId,
            o.ProductionPlanCode,
            o.PlanWarehouseId,
            o.PlanWarehouseName);
    }

    /// <param name="context">Có thì đếm thêm NVL thừa chưa nhập lại của lệnh đã hoàn thành</param>
    public static async Task<List<ProductionOrderSummaryDto>> OrderSummariesAsync(
        IQueryable<TrxProductionOrder> orders, CancellationToken ct, IStockFlowDbContext? context = null)
    {
        var rows = await OrderRows(orders).ToListAsync(ct);
        var summaries = rows.Select(ToSummary).ToList();
        return context == null ? summaries : await WithLeftoverCountsAsync(context, summaries, ct);
    }

    /// <summary>Lệnh đã hoàn thành: đếm NVL thừa chưa nhập lại kho (MaterialReturnRules) để hiện cảnh báo ở danh sách / chi tiết.</summary>
    private static async Task<List<ProductionOrderSummaryDto>> WithLeftoverCountsAsync(
        IStockFlowDbContext context, List<ProductionOrderSummaryDto> summaries, CancellationToken ct)
    {
        var completedIds = summaries
            .Where(s => string.Equals(s.Status, ProductionOrderStatus.Completed, StringComparison.OrdinalIgnoreCase))
            .Select(s => s.ProductionOrderId)
            .ToList();
        if (completedIds.Count == 0) return summaries;
        var leftovers = await MaterialReturnRules.LeftoversAsync(context, completedIds, ct);
        return summaries
            .Select(s => leftovers.TryGetValue(s.ProductionOrderId, out var l)
                ? s with { LeftoverMaterialCount = l.Count(x => x.LeftoverQty > 0) }
                : s)
            .ToList();
    }

    /// <summary>Chi tiết lệnh: NVL (kèm tồn tại kho <paramref name="warehouseId"/> nếu được quyền), phiếu xuất, phiếu nhập.</summary>
    public static async Task<ProductionOrderDetailDto?> OrderDetailAsync(
        IStockFlowDbContext context, ICurrentUserService currentUser, int productionOrderId, int? warehouseId,
        CancellationToken ct)
    {
        var row = await OrderRows(context.TrxProductionOrders.Where(o => o.ProductionOrderId == productionOrderId))
            .FirstOrDefaultAsync(ct);
        if (row == null) return null;

        var authorized = await currentUser.GetAuthorizedWarehouseIdsAsync(ct);

        var reqs = await context.TrxProductionMaterialRequirements.AsNoTracking()
            .Where(r => r.ProductionOrderId == productionOrderId)
            .OrderBy(r => r.RequirementId)
            .Select(r => new
            {
                r.RequirementId,
                r.MaterialId,
                Code = r.Material.ProductCode ?? "",
                Name = r.Material.ProductName ?? "",
                Unit = r.Unit.UnitName ?? "",
                Norm = r.NormPerUnit ?? 0,
                Rate = r.WastageRate ?? 0,
                Required = r.RequiredQty ?? 0,
                Issued = r.IssuedQty ?? 0,
                Shortage = r.ShortageQty ?? 0,
                r.IsAdjusted,
                r.AdjustReason,
                r.AdjustedBy,
                r.AdjustedAt,
                r.SourceBomItemId,
                r.ProductionOrderItemId,
                FinishedProductId = r.ProductionOrderItem != null ? (int?)r.ProductionOrderItem.ProductId : row.ProductId,
                FinishedProductCode = r.ProductionOrderItem != null ? r.ProductionOrderItem.Product.ProductCode : row.ProductCode,
                FinishedProductName = r.ProductionOrderItem != null ? r.ProductionOrderItem.Product.ProductName : row.ProductName,
            })
            .ToListAsync(ct);

        int? availabilityWarehouseId = warehouseId.HasValue && authorized.Contains(warehouseId.Value) ? warehouseId : null;
        var available = availabilityWarehouseId.HasValue
            ? await ProductionStockOps.AvailableAsync(context, availabilityWarehouseId.Value, reqs.Select(r => r.MaterialId), ct)
            : new Dictionary<int, decimal>();

        var adjusterIds = reqs.Where(r => r.AdjustedBy.HasValue).Select(r => r.AdjustedBy!.Value).Distinct().ToList();
        var adjusters = await context.SecUsers.AsNoTracking()
            .Where(u => adjusterIds.Contains(u.UserId))
            .ToDictionaryAsync(u => u.UserId, ct);

        // Đã nhập lại kho theo nhu cầu (phiếu nhập lại NVL thừa)
        var reqIds = reqs.Select(r => r.RequirementId).ToList();
        var returnedByReq = (await context.DtlStockIssueItems.AsNoTracking()
                .Where(d => d.MaterialRequirementId != null && reqIds.Contains(d.MaterialRequirementId.Value)
                            && d.StockIssue.IssueType == StockIssueType.ProductionReturn && d.StockIssue.Status != "CANCELLED")
                .Select(d => new
                {
                    RequirementId = d.MaterialRequirementId!.Value,
                    Qty = d.ActualIssuedQty ?? 0,
                    Settled = d.RequestedQty ?? d.ActualIssuedQty ?? 0,
                })
                .ToListAsync(ct))
            .GroupBy(d => d.RequirementId)
            .ToDictionary(g => g.Key, g => (Returned: g.Sum(d => d.Qty), WrittenOff: Math.Max(0, g.Sum(d => d.Settled) - g.Sum(d => d.Qty))));

        var materials = reqs.Select(r => new ProductionMaterialDto(
            r.RequirementId, r.MaterialId, r.Code, r.Name, r.Unit, r.Norm, r.Rate, r.Required, r.Issued, r.Shortage,
            availabilityWarehouseId.HasValue ? available.GetValueOrDefault(r.MaterialId) : null,
            r.IsAdjusted, r.AdjustReason,
            r.AdjustedBy.HasValue && adjusters.TryGetValue(r.AdjustedBy.Value, out var u) ? ProductionHelper.UserName(u) : null,
            r.AdjustedAt,
            r.SourceBomItemId.HasValue,
            r.ProductionOrderItemId,
            r.FinishedProductId,
            r.FinishedProductCode,
            r.FinishedProductName,
            returnedByReq.GetValueOrDefault(r.RequirementId).Returned,
            returnedByReq.GetValueOrDefault(r.RequirementId).WrittenOff)).ToList();

        var issues = await IssuesAsync(
            context.TrxStockIssues.Where(i => i.ProductionOrderId == productionOrderId), authorized, ct);
        var receipts = await ReceiptsAsync(
            context.TrxFinishedGoodsReceipts.Where(f => f.ProductionOrderId == productionOrderId), authorized, ct);

        var summary = (await WithLeftoverCountsAsync(context, new List<ProductionOrderSummaryDto> { ToSummary(row) }, ct))[0];
        return new ProductionOrderDetailDto(summary, row.Notes, availabilityWarehouseId, materials, issues, receipts);
    }

    // ─── Phiếu xuất NVL ────────────────────────────────────────────────────

    public static async Task<List<MaterialIssueDto>> IssuesAsync(
        IQueryable<TrxStockIssue> source, IReadOnlyList<int> authorizedWarehouseIds, CancellationToken ct)
    {
        var headers = await source.AsNoTracking()
            .Where(i => (i.IssueType == StockIssueType.Production || i.IssueType == StockIssueType.ProductionReturn)
                        && i.ProductionOrderId != null
                        && authorizedWarehouseIds.Contains(i.WarehouseId))
            .OrderByDescending(i => i.ProcessedDate ?? i.RequestedDate)
            .ThenByDescending(i => i.StockIssueId)
            .Select(i => new
            {
                i.StockIssueId,
                i.IssueCode,
                Date = i.ProcessedDate ?? i.RequestedDate,
                OrderId = i.ProductionOrderId!.Value,
                OrderCode = i.ProductionOrder!.ProductionOrderCode,
                ProductName = i.ProductionOrder.Product.ProductName,
                i.WarehouseId,
                WarehouseName = i.Warehouse.WarehouseName,
                Supplementary = i.IsSupplementary == true,
                IsReturn = i.IssueType == StockIssueType.ProductionReturn,
                i.Reason,
                FullName = i.RequestedByNavigation.FullName,
                Username = i.RequestedByNavigation.Username,
            })
            .ToListAsync(ct);

        var ids = headers.Select(h => h.StockIssueId).ToList();
        var items = await source.AsNoTracking()
            .Where(i => ids.Contains(i.StockIssueId))
            .SelectMany(i => i.DtlStockIssueItems)
            .Where(d => d.MaterialRequirementId != null)
            .Select(d => new
            {
                d.StockIssueId,
                RequirementId = d.MaterialRequirementId!.Value,
                MaterialId = d.MaterialRequirement!.MaterialId,
                Code = d.MaterialRequirement.Material.ProductCode ?? "",
                Name = d.MaterialRequirement.Material.ProductName ?? "",
                Unit = d.MaterialRequirement.Unit.UnitName ?? "",
                Qty = d.ActualIssuedQty ?? 0,
                FinishedProductCode = d.MaterialRequirement.ProductionOrderItem != null
                    ? d.MaterialRequirement.ProductionOrderItem.Product.ProductCode
                    : d.MaterialRequirement.ProductionOrder.Product.ProductCode,
                FinishedProductName = d.MaterialRequirement.ProductionOrderItem != null
                    ? d.MaterialRequirement.ProductionOrderItem.Product.ProductName
                    : d.MaterialRequirement.ProductionOrder.Product.ProductName,
            })
            .ToListAsync(ct);
        var byIssue = items.GroupBy(i => i.StockIssueId).ToDictionary(g => g.Key, g => g.ToList());

        return headers.Select(h =>
        {
            var lines = byIssue.GetValueOrDefault(h.StockIssueId) ?? [];
            return new MaterialIssueDto(
                h.StockIssueId, h.IssueCode ?? "", h.Date, h.OrderId, h.OrderCode ?? "", h.ProductName ?? "",
                h.WarehouseId, h.WarehouseName ?? "", h.Supplementary, h.Reason,
                !string.IsNullOrWhiteSpace(h.FullName) ? h.FullName! : h.Username ?? "",
                lines.Sum(l => l.Qty),
                lines.Select(l => new MaterialIssueItemDto(
                    l.RequirementId, l.MaterialId, l.Code, l.Name, l.Unit, l.Qty,
                    l.FinishedProductCode, l.FinishedProductName)).ToList(),
                h.IsReturn);
        }).ToList();
    }

    // ─── Phiếu nhập thành phẩm ─────────────────────────────────────────────

    public static async Task<List<FinishedGoodsReceiptDto>> ReceiptsAsync(
        IQueryable<TrxFinishedGoodsReceipt> source, IReadOnlyList<int> authorizedWarehouseIds, CancellationToken ct)
    {
        var rows = await source.AsNoTracking()
            .Where(f => authorizedWarehouseIds.Contains(f.WarehouseId))
            .OrderByDescending(f => f.ReceivedDate)
            .ThenByDescending(f => f.FgrId)
            .Select(f => new
            {
                f.FgrId,
                f.FgrCode,
                f.ReceivedDate,
                f.ProductionOrderId,
                OrderCode = f.ProductionOrder.ProductionOrderCode,
                f.ProductId,
                ProductCode = f.Product.ProductCode,
                ProductName = f.Product.ProductName,
                UnitName = f.Product.BaseUnit.UnitName,
                f.WarehouseId,
                WarehouseName = f.Warehouse.WarehouseName,
                LocationName = f.Location != null ? f.Location.LocationName ?? f.Location.LocationCode : null,
                LotNumber = f.Lot != null ? f.Lot.LotNumber : null,
                MfgDate = f.Lot != null ? f.Lot.MfgDate : null,
                Accepted = f.Quantity ?? 0,
                Defect = f.Report.DefectQty ?? 0,
                DefectReason = f.Report.Notes,
                f.NeedsReview,
                f.ReviewNote,
                f.Notes,
                FullName = f.ReceivedByNavigation.FullName,
                Username = f.ReceivedByNavigation.Username,
            })
            .ToListAsync(ct);

        return rows.Select(f =>
        {
            // Vị trí chọn từ danh mục Hàng hóa được lưu dạng thẻ đầu ghi chú (FinishedGoodsRules.WithLocationTag)
            var (tagLocation, notes) = FinishedGoodsRules.SplitLocationTag(f.Notes);
            return new FinishedGoodsReceiptDto(
                f.FgrId, f.FgrCode ?? "", f.ReceivedDate, f.ProductionOrderId, f.OrderCode ?? "", f.ProductId,
                f.ProductCode ?? "", f.ProductName ?? "", f.UnitName ?? "", f.WarehouseId, f.WarehouseName ?? "",
                f.LocationName ?? tagLocation, f.LotNumber, f.MfgDate, f.Accepted, f.Defect, f.DefectReason, f.NeedsReview,
                f.ReviewNote, notes, !string.IsNullOrWhiteSpace(f.FullName) ? f.FullName! : f.Username ?? "");
        }).ToList();
    }

    // ─── Nhu cầu NVL dự kiến từ BOM đang áp dụng ───────────────────────────

    /// <summary>Tính nhu cầu NVL theo BOM đang áp dụng của thành phẩm (BR-30, BR-31). Null nếu chưa có BOM đang áp dụng.</summary>
    public static async Task<RequirementPreviewDto?> RequirementPreviewAsync(
        IStockFlowDbContext context, int productId, decimal plannedQuantity, int? warehouseId, CancellationToken ct)
    {
        var bom = await context.MstBoms.AsNoTracking()
            .Where(b => b.ProductId == productId && b.IsActive == true)
            .Select(b => new { b.BomId, b.BomName, b.Version })
            .FirstOrDefaultAsync(ct);
        if (bom == null) return null;

        var items = await context.DtlBomItems.AsNoTracking()
            .Where(i => i.BomId == bom.BomId)
            .OrderBy(i => i.BomItemId)
            .Select(i => new
            {
                i.MaterialId,
                Code = i.Material.ProductCode ?? "",
                Name = i.Material.ProductName ?? "",
                Unit = i.Unit.UnitName ?? "",
                Qty = i.Quantity ?? 0,
                Rate = i.WastageRate ?? 0,
            })
            .ToListAsync(ct);

        var available = warehouseId.HasValue
            ? await ProductionStockOps.AvailableAsync(context, warehouseId.Value, items.Select(i => i.MaterialId), ct)
            : null;

        var lines = items.Select(i =>
        {
            var required = ProductionPolicy.CalculateRequirement(plannedQuantity, i.Qty, i.Rate);
            decimal? avail = available != null ? available.GetValueOrDefault(i.MaterialId) : null;
            decimal? shortage = avail.HasValue ? Math.Max(0, required - Math.Max(0, avail.Value)) : null;
            return new RequirementPreviewItemDto(i.MaterialId, i.Code, i.Name, i.Unit, i.Qty, i.Rate, required, avail, shortage);
        }).ToList();

        return new RequirementPreviewDto(productId, bom.BomId, bom.BomName ?? "", bom.Version ?? "", lines);
    }
}
