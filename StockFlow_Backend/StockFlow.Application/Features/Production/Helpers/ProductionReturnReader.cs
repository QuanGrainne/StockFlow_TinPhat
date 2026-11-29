using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Production.Helpers;

/// <summary>
/// Đọc phiếu nhập lại NVL thừa (trx_stock_issues loại PRODUCTION_RETURN, mã PN) để hiện ở màn Nhập hàng:
/// dòng danh sách (không có nhà cung cấp, không công nợ) và chi tiết (lệnh sản xuất, NVL chốt / nhập lại / hao hụt, giá lúc xuất).
/// </summary>
public static class ProductionReturnReader
{
    public sealed record Row(
        int StockIssueId, string Code, DateTime? Date, int WarehouseId, string? WarehouseCode, string? WarehouseName,
        int ProductionOrderId, string? ProductionOrderCode, int CreatedBy, string? CreatedByName, string? Reason,
        int LineCount, decimal TotalQuantity, decimal TotalAmount);

    private static IQueryable<TrxStockIssue> Returns(IStockFlowDbContext context) =>
        context.TrxStockIssues.AsNoTracking()
            .Where(i => i.IssueType == StockIssueType.ProductionReturn && i.ProductionOrderId != null && i.Status != "CANCELLED");

    /// <summary>Giá nhập lại theo (phiếu, NVL) = giá trên thẻ kho PRODUCTION_RETURN của phiếu</summary>
    private static async Task<Dictionary<(int IssueId, int ProductId), decimal>> PricesAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> issueIds, CancellationToken ct) =>
        (await context.TrxInventoryTransactions.AsNoTracking()
            .Where(t => t.TransactionType == ProductionStockOps.ReturnTransactionType
                        && t.ReferenceType == ProductionStockOps.IssueReferenceType
                        && t.ReferenceId != null && issueIds.Contains(t.ReferenceId.Value))
            .Select(t => new { IssueId = t.ReferenceId!.Value, t.ProductId, Qty = t.Quantity ?? 0, Price = t.TransactionPrice ?? 0 })
            .ToListAsync(ct))
        .GroupBy(t => (t.IssueId, t.ProductId))
        .ToDictionary(g => g.Key, g => g.Sum(t => t.Qty) > 0 ? g.Sum(t => t.Qty * t.Price) / g.Sum(t => t.Qty) : 0);

    /// <summary>Dòng danh sách Nhập hàng (cùng bộ lọc kho / ngày / từ khóa với phiếu nhập hàng)</summary>
    public static async Task<List<Row>> RowsAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> authorizedWarehouseIds, IReadOnlyCollection<int>? warehouseIds,
        DateTime? from, DateTime? to, string? search, CancellationToken ct)
    {
        var q = Returns(context).Where(i => authorizedWarehouseIds.Contains(i.WarehouseId));
        if (warehouseIds is { Count: > 0 }) q = q.Where(i => warehouseIds.Contains(i.WarehouseId));
        if (from.HasValue) q = q.Where(i => (i.ProcessedDate ?? i.RequestedDate) >= from.Value);
        if (to.HasValue) q = q.Where(i => (i.ProcessedDate ?? i.RequestedDate) <= to.Value);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            q = q.Where(i =>
                (i.IssueCode != null && i.IssueCode.ToLower().Contains(term)) ||
                (i.ProductionOrder!.ProductionOrderCode != null && i.ProductionOrder.ProductionOrderCode.ToLower().Contains(term)) ||
                i.DtlStockIssueItems.Any(d => d.MaterialRequirement != null &&
                    ((d.MaterialRequirement.Material.ProductCode != null && d.MaterialRequirement.Material.ProductCode.ToLower().Contains(term)) ||
                     (d.MaterialRequirement.Material.ProductName != null && d.MaterialRequirement.Material.ProductName.ToLower().Contains(term)))));
        }

        var headers = await q
            .Select(i => new
            {
                i.StockIssueId,
                i.IssueCode,
                Date = i.ProcessedDate ?? i.RequestedDate,
                i.WarehouseId,
                i.Warehouse.WarehouseCode,
                i.Warehouse.WarehouseName,
                ProductionOrderId = i.ProductionOrderId!.Value,
                i.ProductionOrder!.ProductionOrderCode,
                i.RequestedBy,
                FullName = i.RequestedByNavigation.FullName,
                i.RequestedByNavigation.Username,
                i.Reason,
                Lines = i.DtlStockIssueItems
                    .Where(d => d.MaterialRequirement != null)
                    .Select(d => new { d.MaterialRequirement!.MaterialId, Qty = d.ActualIssuedQty ?? 0 })
                    .ToList(),
            })
            .ToListAsync(ct);

        var prices = await PricesAsync(context, headers.Select(h => h.StockIssueId).ToList(), ct);
        return headers.Select(h => new Row(
                h.StockIssueId, h.IssueCode ?? $"PN{h.StockIssueId:D6}", h.Date, h.WarehouseId, h.WarehouseCode, h.WarehouseName,
                h.ProductionOrderId, h.ProductionOrderCode, h.RequestedBy,
                !string.IsNullOrWhiteSpace(h.FullName) ? h.FullName : h.Username, h.Reason,
                h.Lines.Count,
                h.Lines.Sum(l => l.Qty),
                Math.Round(h.Lines.Sum(l => l.Qty * prices.GetValueOrDefault((h.StockIssueId, l.MaterialId))), 0)))
            .ToList();
    }

    /// <summary>Chi tiết 1 phiếu nhập lại; null khi không có / không phải phiếu nhập lại NVL</summary>
    public static async Task<ProductionReturnDetailDto?> DetailAsync(IStockFlowDbContext context, int stockIssueId, CancellationToken ct)
    {
        var h = await Returns(context)
            .Where(i => i.StockIssueId == stockIssueId)
            .Select(i => new
            {
                i.StockIssueId,
                i.IssueCode,
                Date = i.ProcessedDate ?? i.RequestedDate,
                i.WarehouseId,
                i.Warehouse.WarehouseName,
                ProductionOrderId = i.ProductionOrderId!.Value,
                i.ProductionOrder!.ProductionOrderCode,
                OrderDate = i.ProductionOrder.StartDate,
                FinishedProductCode = i.ProductionOrder.Product.ProductCode,
                FinishedProductName = i.ProductionOrder.Product.ProductName,
                FullName = i.RequestedByNavigation.FullName,
                i.RequestedByNavigation.Username,
                i.Reason,
            })
            .FirstOrDefaultAsync(ct);
        if (h == null) return null;

        var lines = await context.DtlStockIssueItems.AsNoTracking()
            .Where(d => d.StockIssueId == stockIssueId && d.MaterialRequirement != null)
            .OrderBy(d => d.SiItemId)
            .Select(d => new
            {
                d.MaterialRequirement!.MaterialId,
                Code = d.MaterialRequirement.Material.ProductCode ?? "",
                Name = d.MaterialRequirement.Material.ProductName ?? "",
                Unit = d.MaterialRequirement.Unit.UnitName ?? "",
                Returned = d.ActualIssuedQty ?? 0,
                Settled = d.RequestedQty ?? d.ActualIssuedQty ?? 0,
            })
            .ToListAsync(ct);
        var prices = await PricesAsync(context, new[] { stockIssueId }, ct);

        var items = lines.Select(l =>
        {
            var price = prices.GetValueOrDefault((stockIssueId, l.MaterialId));
            return new ProductionReturnItemDto(
                l.MaterialId, l.Code, l.Name, l.Unit, l.Settled, l.Returned, Math.Max(0, l.Settled - l.Returned),
                price, Math.Round(l.Returned * price, 0));
        }).ToList();

        return new ProductionReturnDetailDto(
            h.StockIssueId, h.IssueCode ?? $"PN{h.StockIssueId:D6}", h.Date, h.WarehouseId, h.WarehouseName ?? "",
            h.ProductionOrderId, h.ProductionOrderCode ?? "", h.OrderDate, h.FinishedProductCode, h.FinishedProductName,
            (!string.IsNullOrWhiteSpace(h.FullName) ? h.FullName : h.Username) ?? "", h.Reason,
            items, items.Sum(i => i.ReturnedQty), items.Sum(i => i.Amount));
    }
}
