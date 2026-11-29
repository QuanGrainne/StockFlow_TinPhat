using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Production.Helpers;

/// <summary>Đọc kế hoạch sản xuất thành DTO (UC-PP-01, UC-PP-03); dùng cho Query và để trả kết quả sau Command.</summary>
public static class ProductionPlanReader
{
    private sealed record PlanRow(
        int ProductionPlanId, string PlanCode, string PlanName, DateTime PlanDate, DateOnly PeriodStart, DateOnly PeriodEnd,
        string Status, int CreatedBy, string? CreatorFullName, string? CreatorUsername, int? ApprovedBy,
        string? ApproverFullName, string? ApproverUsername, DateTime? ApprovalDate, string? Notes,
        int ItemCount, decimal TotalPlanned, decimal TotalOrdered, int OrderCount,
        DateTime? UpdatedAt, string? UpdaterFullName, string? UpdaterUsername,
        int? WarehouseId, string? WarehouseName);

    private static IQueryable<PlanRow> PlanRows(IQueryable<TrxProductionPlan> plans) =>
        plans.AsNoTracking().Select(p => new PlanRow(
            p.ProductionPlanId,
            p.PlanCode,
            p.PlanName,
            p.PlanDate,
            p.PeriodStart,
            p.PeriodEnd,
            p.Status,
            p.CreatedBy,
            p.CreatedByNavigation.FullName,
            p.CreatedByNavigation.Username,
            p.ApprovedBy,
            p.ApprovedByNavigation != null ? p.ApprovedByNavigation.FullName : null,
            p.ApprovedByNavigation != null ? p.ApprovedByNavigation.Username : null,
            p.ApprovalDate,
            p.Notes,
            p.DtlProductionPlanItems.Count(),
            p.DtlProductionPlanItems.Sum(i => (decimal?)i.PlannedQuantity) ?? 0,
            p.TrxProductionOrders
                .Where(o => o.Status != ProductionOrderStatus.Cancelled)
                .SelectMany(o => o.DtlProductionOrderItems)
                .Sum(i => (decimal?)i.PlannedQuantity) ?? 0,
            p.TrxProductionOrders.Count(o => o.Status != ProductionOrderStatus.Cancelled),
            p.UpdatedAt,
            p.UpdatedByNavigation != null ? p.UpdatedByNavigation.FullName : null,
            p.UpdatedByNavigation != null ? p.UpdatedByNavigation.Username : null,
            p.WarehouseId,
            p.Warehouse != null ? p.Warehouse.WarehouseName : null));

    private static string DisplayName(string? fullName, string? username) =>
        !string.IsNullOrWhiteSpace(fullName) ? fullName! : username ?? "";

    private static ProductionPlanSummaryDto ToSummary(PlanRow p) => new(
        p.ProductionPlanId,
        p.PlanCode,
        p.PlanName,
        p.PlanDate,
        p.PeriodStart,
        p.PeriodEnd,
        p.Status,
        p.CreatedBy,
        DisplayName(p.CreatorFullName, p.CreatorUsername),
        p.ApprovedBy,
        p.ApprovedBy.HasValue ? DisplayName(p.ApproverFullName, p.ApproverUsername) : null,
        p.ApprovalDate,
        p.ItemCount,
        p.TotalPlanned,
        p.TotalOrdered,
        p.TotalPlanned > 0 ? Math.Min(100, Math.Round(p.TotalOrdered * 100 / p.TotalPlanned, 1)) : 0,
        p.OrderCount,
        p.UpdatedAt,
        p.UpdatedAt.HasValue ? DisplayName(p.UpdaterFullName, p.UpdaterUsername) : null,
        p.WarehouseId,
        p.WarehouseName);

    public static async Task<List<ProductionPlanSummaryDto>> SummariesAsync(
        IQueryable<TrxProductionPlan> plans, CancellationToken ct)
    {
        var rows = await PlanRows(plans).ToListAsync(ct);
        return rows.Select(ToSummary).ToList();
    }

    /// <summary>Chi tiết kế hoạch: dòng kèm tiến độ, lệnh thuộc kế hoạch, thao tác được phép của người dùng.</summary>
    public static async Task<ProductionPlanDetailDto?> DetailAsync(
        IStockFlowDbContext context, IUserPermissionService permissions, int userId, int productionPlanId,
        CancellationToken ct)
    {
        var row = await PlanRows(context.TrxProductionPlans.Where(p => p.ProductionPlanId == productionPlanId))
            .FirstOrDefaultAsync(ct);
        if (row == null) return null;

        var lines = await context.DtlProductionPlanItems.AsNoTracking()
            .Where(i => i.ProductionPlanId == productionPlanId)
            .OrderBy(i => i.ProductionPlanItemId)
            .Select(i => new
            {
                i.ProductionPlanItemId,
                i.ProductId,
                Code = i.Product.ProductCode ?? "",
                Name = i.Product.ProductName ?? "",
                Unit = i.Product.BaseUnit.UnitName ?? "",
                i.PlannedQuantity,
                i.PlannedStartDate,
                i.PlannedEndDate,
                i.WarehouseId,
                WarehouseName = i.Warehouse != null ? i.Warehouse.WarehouseName : null,
                i.Notes,
            })
            .ToListAsync(ct);

        var ordered = await ProductionPlanRules.OrderedQuantitiesAsync(context, productionPlanId, null, ct);
        var withoutBom = await ProductionPlanRules.ProductsWithoutActiveBomAsync(context, lines.Select(l => l.ProductId), ct);

        var orders = await context.TrxProductionOrders.AsNoTracking()
            .Where(o => o.ProductionPlanId == productionPlanId)
            .OrderByDescending(o => o.StartDate)
            .ThenByDescending(o => o.ProductionOrderId)
            .Select(o => new
            {
                o.ProductionOrderId,
                Code = o.ProductionOrderCode ?? "",
                Status = o.Status ?? ProductionOrderStatus.NotStarted,
                o.StartDate,
                o.EndDate,
                o.Workshop,
                FullName = o.CreatedByNavigation.FullName,
                Username = o.CreatedByNavigation.Username,
                Items = o.DtlProductionOrderItems
                    .OrderBy(i => i.ProductionOrderItemId)
                    .Select(i => new ProductionPlanOrderItemDto(
                        i.ProductId, i.Product.ProductCode ?? "", i.Product.ProductName ?? "", i.PlannedQuantity, i.ActualQuantity))
                    .ToList(),
            })
            .ToListAsync(ct);

        // Thành phẩm đã nhập kho theo các lệnh chưa hủy (lệnh hủy được chỉ khi chưa xuất NVL nên chưa có nhập kho)
        var received = orders
            .Where(o => !string.Equals(o.Status, ProductionOrderStatus.Cancelled, StringComparison.OrdinalIgnoreCase))
            .SelectMany(o => o.Items)
            .GroupBy(i => i.ProductId)
            .ToDictionary(g => g.Key, g => g.Sum(i => i.ActualQuantity));

        var items = lines.Select(l =>
        {
            var orderedQty = ordered.GetValueOrDefault(l.ProductId);
            return new ProductionPlanItemDto(
                l.ProductionPlanItemId, l.ProductId, l.Code, l.Name, l.Unit, !withoutBom.Contains(l.ProductId),
                l.PlannedQuantity, l.PlannedStartDate, l.PlannedEndDate, l.WarehouseId, l.WarehouseName, l.Notes,
                orderedQty, Math.Max(0, l.PlannedQuantity - orderedQty), received.GetValueOrDefault(l.ProductId));
        }).ToList();

        var orderDtos = orders.Select(o => new ProductionPlanOrderDto(
            o.ProductionOrderId, o.Code, o.Status, o.StartDate, o.EndDate, o.Workshop,
            o.Items.Sum(i => i.PlannedQuantity), o.Items.Sum(i => i.ActualQuantity),
            DisplayName(o.FullName, o.Username), o.Items)).ToList();

        // Thao tác được phép: cùng luật với Command (ProductionPlanPermissions)
        var plan = new TrxProductionPlan { Status = row.Status, CreatedBy = row.CreatedBy };
        var user = await ProductionPlanPermissions.LoadAsync(permissions, userId, ct);
        var hasActiveOrders = row.OrderCount > 0;
        var anyRemaining = items.Any(i => i.RemainingQuantity > 0);
        var actions = new ProductionPlanActionsDto(
            ProductionPlanPermissions.CheckEdit(plan, user) == null,
            plan.IsApproved(),
            ProductionPlanPermissions.CheckSubmit(plan, user) == null,
            ProductionPlanPermissions.CheckApproveOrReject(plan, user) == null,
            ProductionPlanPermissions.CheckApproveOrReject(plan, user) == null,
            ProductionPlanPermissions.CheckCancel(plan, user, hasActiveOrders) == null,
            ProductionPlanPermissions.CheckClose(plan, user, anyRemaining) == null,
            ProductionPlanPermissions.CheckCreateOrder(plan, user) == null && anyRemaining);

        var creatorWarehouseIds = await ProductionPlanRules.UserWarehouseIdsAsync(context, row.CreatedBy, ct);
        return new ProductionPlanDetailDto(ToSummary(row), row.Notes, items, orderDtos, actions, creatorWarehouseIds);
    }

    private sealed record BomLine(int ProductId, int MaterialId, string Code, string Name, int UnitId, string Unit, decimal Norm, decimal Rate);

    /// <summary>Dòng NVL của định mức đang áp dụng cho các thành phẩm, nhóm theo thành phẩm</summary>
    private static async Task<Dictionary<int, List<BomLine>>> ActiveBomAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> productIds, CancellationToken ct) =>
        (await context.DtlBomItems.AsNoTracking()
            .Where(i => i.Bom.IsActive == true && productIds.Contains(i.Bom.ProductId))
            .OrderBy(i => i.BomItemId)
            .Select(i => new BomLine(
                i.Bom.ProductId,
                i.MaterialId,
                i.Material.ProductCode ?? "",
                i.Material.ProductName ?? "",
                i.UnitId,
                i.Unit.UnitName ?? "",
                i.Quantity ?? 0,
                i.WastageRate ?? 0))
            .ToListAsync(ct))
        .GroupBy(i => i.ProductId)
        .ToDictionary(g => g.Key, g => g.ToList());

    /// <summary>
    /// NVL lệnh đang mở (chưa bắt đầu / đang sản xuất) của các kế hoạch còn phải xuất: Σ max(0, cần − đã xuất) theo nhu cầu đã chốt
    /// của từng lệnh (định mức lúc lập lệnh, kể cả điều chỉnh). Lệnh đã hủy / hoàn thành không còn cần NVL.
    /// </summary>
    public static async Task<List<(int PlanId, int MaterialId, int UnitId, decimal Qty)>> OpenOrderOutstandingAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> planIds, CancellationToken ct)
    {
        var rows = await context.TrxProductionMaterialRequirements.AsNoTracking()
            .Where(r => r.ProductionOrder.ProductionPlanId != null && planIds.Contains(r.ProductionOrder.ProductionPlanId.Value)
                        && (r.ProductionOrder.Status == ProductionOrderStatus.NotStarted
                            || r.ProductionOrder.Status == ProductionOrderStatus.InProgress))
            .Select(r => new
            {
                PlanId = r.ProductionOrder.ProductionPlanId!.Value,
                r.MaterialId,
                r.UnitId,
                Required = r.RequiredQty ?? 0,
                Issued = r.IssuedQty ?? 0,
            })
            .ToListAsync(ct);
        return rows
            .GroupBy(r => (r.PlanId, r.MaterialId, r.UnitId))
            .Select(g => (g.Key.PlanId, g.Key.MaterialId, g.Key.UnitId, g.Sum(r => Math.Max(0, r.Required - r.Issued))))
            .Where(x => x.Item4 > 0)
            .ToList();
    }

    private static decimal Shortage(decimal required, decimal available) => Math.Max(0, required - Math.Max(0, available));

    /// <summary>
    /// Số NVL còn thiếu của nhiều kế hoạch (cột cảnh báo ở danh sách): nhu cầu phần chưa xuất kho
    /// (phần chưa lập lệnh theo định mức đang áp dụng + phần lệnh đang mở chưa xuất) so với tồn tại kho NVL của từng kế hoạch.
    /// Cùng cách tính với cột "Thiếu" ở tab Nhu cầu NVL (MaterialRequirementsAsync, chế độ "Chỉ tính phần chưa xuất kho").
    /// </summary>
    public static async Task<Dictionary<int, int>> RemainingShortageCountsAsync(
        IStockFlowDbContext context, IReadOnlyCollection<(int PlanId, int WarehouseId)> plans, CancellationToken ct)
    {
        var result = new Dictionary<int, int>();
        if (plans.Count == 0) return result;
        var planIds = plans.Select(p => p.PlanId).Distinct().ToList();

        var planItems = await context.DtlProductionPlanItems.AsNoTracking()
            .Where(i => planIds.Contains(i.ProductionPlanId))
            .Select(i => new { i.ProductionPlanId, i.ProductId, i.PlannedQuantity })
            .ToListAsync(ct);
        var ordered = (await context.DtlProductionOrderItems.AsNoTracking()
                .Where(i => i.ProductionOrder.ProductionPlanId != null && planIds.Contains(i.ProductionOrder.ProductionPlanId.Value)
                            && i.ProductionOrder.Status != ProductionOrderStatus.Cancelled)
                .Select(i => new { PlanId = i.ProductionOrder.ProductionPlanId!.Value, i.ProductId, i.PlannedQuantity })
                .ToListAsync(ct))
            .GroupBy(i => (i.PlanId, i.ProductId))
            .ToDictionary(g => g.Key, g => g.Sum(i => i.PlannedQuantity));
        var bomByProduct = await ActiveBomAsync(context, planItems.Select(i => i.ProductId).Distinct().ToList(), ct);
        var outstanding = await OpenOrderOutstandingAsync(context, planIds, ct);

        // Nhu cầu phần chưa xuất kho theo (kế hoạch, NVL, ĐVT)
        var need = new Dictionary<(int PlanId, int MaterialId, int UnitId), decimal>();
        void Add((int, int, int) key, decimal qty) => need[key] = need.GetValueOrDefault(key) + qty;
        foreach (var item in planItems)
        {
            var notOrdered = Math.Max(0, item.PlannedQuantity - ordered.GetValueOrDefault((item.ProductionPlanId, item.ProductId)));
            if (notOrdered <= 0 || !bomByProduct.TryGetValue(item.ProductId, out var bom)) continue;
            foreach (var b in bom)
                Add((item.ProductionPlanId, b.MaterialId, b.UnitId), ProductionPolicy.CalculateRequirement(notOrdered, b.Norm, b.Rate));
        }
        foreach (var o in outstanding) Add((o.PlanId, o.MaterialId, o.UnitId), o.Qty);

        foreach (var group in plans.GroupBy(p => p.WarehouseId))
        {
            var ids = group.Select(p => p.PlanId).ToHashSet();
            var keys = need.Keys.Where(k => ids.Contains(k.PlanId)).ToList();
            var available = await ProductionStockOps.AvailableAsync(context, group.Key, keys.Select(k => k.MaterialId), ct);
            foreach (var planId in ids)
            {
                // Cùng NVL nhiều ĐVT: mỗi dòng (NVL, ĐVT) là một dòng ở tab Nhu cầu NVL → đếm theo dòng
                result[planId] = keys.Count(k => k.PlanId == planId
                    && Shortage(need[k], available.GetValueOrDefault(k.MaterialId)) > 0);
            }
        }
        return result;
    }

    /// <summary>
    /// Nhu cầu NVL dự kiến theo BOM đang áp dụng (UC-PP-03, BR-PP-14): tính từng dòng theo BR-31 rồi cộng dồn theo NVL.
    /// Cột "còn lại" = phần chưa xuất kho: phần chưa lập lệnh (theo BOM đang áp dụng) + <paramref name="openOrderOutstanding"/>
    /// (NVL lệnh đang mở chưa xuất). Không cộng phần lệnh thì kế hoạch đã lập lệnh 100% sẽ không còn báo thiếu dù lệnh chưa đủ NVL.
    /// Tồn lấy tại <paramref name="warehouseId"/> (handler đã kiểm quyền kho); tồn đã trừ phần đã xuất cho lệnh nên không bị trừ hai lần.
    /// Chưa trừ phần NVL lệnh của kế hoạch khác sẽ dùng (Q8).
    /// </summary>
    public static async Task<PlanMaterialRequirementsDto> MaterialRequirementsAsync(
        IStockFlowDbContext context, IReadOnlyList<(int ProductId, decimal Total, decimal Remaining)> lines,
        int? warehouseId, CancellationToken ct,
        IReadOnlyList<(int MaterialId, int UnitId, decimal Qty)>? openOrderOutstanding = null)
    {
        var productIds = lines.Select(l => l.ProductId).Distinct().ToList();
        var bomByProduct = await ActiveBomAsync(context, productIds, ct);

        var missingIds = productIds.Where(id => !bomByProduct.ContainsKey(id)).ToList();
        var missing = await context.MstProducts.AsNoTracking()
            .Where(p => missingIds.Contains(p.ProductId))
            .OrderBy(p => p.ProductCode)
            .Select(p => new PlanProductWithoutBomDto(p.ProductId, p.ProductCode ?? "", p.ProductName ?? ""))
            .ToListAsync(ct);

        var totals = new Dictionary<(int MaterialId, int UnitId), (string Code, string Name, string Unit, decimal Total, decimal Remaining)>();
        foreach (var line in lines)
        {
            if (!bomByProduct.TryGetValue(line.ProductId, out var bom)) continue;
            foreach (var b in bom)
            {
                var key = (b.MaterialId, b.UnitId);
                var total = ProductionPolicy.CalculateRequirement(line.Total, b.Norm, b.Rate);
                var remaining = ProductionPolicy.CalculateRequirement(Math.Max(0, line.Remaining), b.Norm, b.Rate);
                totals[key] = totals.TryGetValue(key, out var cur)
                    ? (cur.Code, cur.Name, cur.Unit, cur.Total + total, cur.Remaining + remaining)
                    : (b.Code, b.Name, b.Unit, total, remaining);
            }
        }

        // Phần lệnh đang mở chưa xuất kho; NVL không còn trong định mức đang áp dụng (lệnh lập theo phiên bản cũ) thì thêm dòng
        var extra = (openOrderOutstanding ?? Array.Empty<(int MaterialId, int UnitId, decimal Qty)>()).Where(o => o.Qty > 0).ToList();
        var newKeys = extra.Select(o => (o.MaterialId, o.UnitId)).Where(k => !totals.ContainsKey(k)).Distinct().ToList();
        if (newKeys.Count > 0)
        {
            var materialIds = newKeys.Select(k => k.MaterialId).Distinct().ToList();
            var unitIds = newKeys.Select(k => k.UnitId).Distinct().ToList();
            var products = await context.MstProducts.AsNoTracking()
                .Where(p => materialIds.Contains(p.ProductId))
                .ToDictionaryAsync(p => p.ProductId, p => (Code: p.ProductCode ?? "", Name: p.ProductName ?? ""), ct);
            var units = await context.MstUnits.AsNoTracking()
                .Where(u => unitIds.Contains(u.UnitId))
                .ToDictionaryAsync(u => u.UnitId, u => u.UnitName ?? "", ct);
            foreach (var k in newKeys)
            {
                var p = products.GetValueOrDefault(k.MaterialId);
                totals[k] = (p.Code ?? "", p.Name ?? "", units.GetValueOrDefault(k.UnitId) ?? "", 0, 0);
            }
        }
        foreach (var o in extra)
        {
            var key = (o.MaterialId, o.UnitId);
            var cur = totals[key];
            totals[key] = (cur.Code, cur.Name, cur.Unit, cur.Total, cur.Remaining + o.Qty);
        }

        var available = warehouseId.HasValue
            ? await ProductionStockOps.AvailableAsync(context, warehouseId.Value, totals.Keys.Select(k => k.MaterialId), ct)
            : null;

        var materials = totals
            .OrderBy(t => t.Value.Code)
            .Select(t =>
            {
                decimal? avail = available?.GetValueOrDefault(t.Key.MaterialId);
                return new PlanMaterialRequirementLineDto(
                    t.Key.MaterialId, t.Value.Code, t.Value.Name, t.Value.Unit, t.Value.Total, t.Value.Remaining, avail,
                    avail.HasValue ? Shortage(t.Value.Total, avail.Value) : null,
                    avail.HasValue ? Shortage(t.Value.Remaining, avail.Value) : null);
            })
            .ToList();

        return new PlanMaterialRequirementsDto(
            warehouseId,
            materials,
            missing,
            materials.Count(m => m.ShortageQty > 0),
            materials.Count(m => m.RemainingShortageQty > 0));
    }
}
