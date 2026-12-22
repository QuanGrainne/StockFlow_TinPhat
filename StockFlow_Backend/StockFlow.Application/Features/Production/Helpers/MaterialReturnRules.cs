using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Production.Helpers;

/// <summary>
/// Nhập lại NVL thừa của lệnh sản xuất đã Hoàn thành (kết thúc lệnh sớm, hoặc hoàn thành mà NVL xuất dư) về kho đã xuất:
/// - Đã dùng = Nhu cầu × SL đã sản xuất (đạt + lỗi) ÷ SL kế hoạch (ProductionPolicy.MaterialNeededFor, cùng công thức BR-37),
///   không vượt số đã xuất. Hàng lỗi cũng đã tiêu tốn NVL.
/// - Thừa = Đã xuất − Đã dùng − Đã chốt. Mỗi lần nhập lại chốt TOÀN BỘ số thừa lúc đó: phần nhập về kho ghi ở
///   ActualIssuedQty, phần không nhập lại (NVL hỏng / mất – hao hụt thực tế, bắt buộc lý do) = RequestedQty − ActualIssuedQty.
///   Nhờ vậy lệnh không còn báo thừa sau khi đã xử lý, mà không cần thêm cột.
/// - Phiếu nhập lại là TrxStockIssue loại PRODUCTION_RETURN (không thêm bảng), mỗi kho một phiếu, mã PN chung dãy số với
///   phiếu nhập hàng (GoodsReceiptHelper). Cộng tồn qua IInventoryLedger theo giá lúc xuất, ghi thẻ kho PRODUCTION_RETURN.
/// - Số đã xuất của nhu cầu (IssuedQty) giữ nguyên = tổng đã xuất; số đã nhập lại cộng từ các phiếu nhập lại.
/// </summary>
public static class MaterialReturnRules
{
    private const decimal Tolerance = 0.004m;

    /// <summary>Phần NVL đã xuất còn nằm ở xưởng theo kho xuất (đã trừ phần đã nhập lại về kho đó)</summary>
    public sealed record SourceWarehouse(int WarehouseId, string WarehouseName, decimal Qty, DateTime? LastIssuedAt);

    public sealed record Leftover(
        int RequirementId, int MaterialId, string Code, string Name, string Unit, string? FinishedProductCode,
        decimal Issued, decimal Consumed, decimal Returned, decimal WrittenOff, decimal LeftoverQty, List<SourceWarehouse> Sources);

    public sealed record ReturnLine(int RequirementId, decimal Quantity);

    /// <summary>NVL thừa của các lệnh (mọi trạng thái; nơi gọi tự lọc lệnh Hoàn thành). Lệnh không có nhu cầu NVL → danh sách rỗng.</summary>
    public static async Task<Dictionary<int, List<Leftover>>> LeftoversAsync(
        IStockFlowDbContext context, IReadOnlyCollection<int> orderIds, CancellationToken ct)
    {
        var result = orderIds.Distinct().ToDictionary(id => id, _ => new List<Leftover>());
        if (result.Count == 0) return result;
        var ids = result.Keys.ToList();

        var orders = await context.TrxProductionOrders.AsNoTracking()
            .Where(o => ids.Contains(o.ProductionOrderId))
            .Select(o => new
            {
                o.ProductionOrderId,
                Planned = o.PlannedQuantity ?? 0,
                Items = o.DtlProductionOrderItems.Select(i => new { i.ProductionOrderItemId, i.PlannedQuantity }).ToList(),
            })
            .ToDictionaryAsync(o => o.ProductionOrderId, ct);

        var reqs = await context.TrxProductionMaterialRequirements.AsNoTracking()
            .Where(r => ids.Contains(r.ProductionOrderId))
            .OrderBy(r => r.RequirementId)
            .Select(r => new
            {
                r.RequirementId,
                r.ProductionOrderId,
                r.ProductionOrderItemId,
                r.MaterialId,
                Code = r.Material.ProductCode ?? "",
                Name = r.Material.ProductName ?? "",
                Unit = r.Unit.UnitName ?? "",
                Required = r.RequiredQty ?? 0,
                Issued = r.IssuedQty ?? 0,
                FinishedProductCode = r.ProductionOrderItem != null
                    ? r.ProductionOrderItem.Product.ProductCode
                    : r.ProductionOrder.Product.ProductCode,
            })
            .ToListAsync(ct);
        if (reqs.Count == 0) return result;

        // SL đã sản xuất (đạt + lỗi): theo dòng thành phẩm (phiếu nhập thành phẩm) hoặc cả lệnh (báo cáo sản xuất)
        var byItem = (await context.TrxFinishedGoodsReceipts.AsNoTracking()
                .Where(f => ids.Contains(f.ProductionOrderId) && f.ProductionOrderItemId != null)
                .Select(f => new { ItemId = f.ProductionOrderItemId!.Value, Qty = (f.Quantity ?? 0) + (f.Report.DefectQty ?? 0) })
                .ToListAsync(ct))
            .GroupBy(f => f.ItemId)
            .ToDictionary(g => g.Key, g => g.Sum(f => f.Qty));
        var byOrder = (await context.TrxProductionReports.AsNoTracking()
                .Where(r => ids.Contains(r.ProductionOrderId))
                .Select(r => new { r.ProductionOrderId, Qty = (r.ProducedQty ?? 0) + (r.DefectQty ?? 0) })
                .ToListAsync(ct))
            .GroupBy(r => r.ProductionOrderId)
            .ToDictionary(g => g.Key, g => g.Sum(r => r.Qty));

        // Dòng phiếu xuất / phiếu nhập lại theo nhu cầu và kho
        var moves = await context.DtlStockIssueItems.AsNoTracking()
            .Where(d => d.MaterialRequirementId != null && d.StockIssue.ProductionOrderId != null
                        && ids.Contains(d.StockIssue.ProductionOrderId.Value)
                        && (d.StockIssue.IssueType == StockIssueType.Production || d.StockIssue.IssueType == StockIssueType.ProductionReturn)
                        && d.StockIssue.Status != "CANCELLED")
            .Select(d => new
            {
                RequirementId = d.MaterialRequirementId!.Value,
                IsReturn = d.StockIssue.IssueType == StockIssueType.ProductionReturn,
                d.StockIssue.WarehouseId,
                WarehouseName = d.StockIssue.Warehouse.WarehouseName ?? "",
                Date = d.StockIssue.ProcessedDate ?? d.StockIssue.RequestedDate,
                Qty = d.ActualIssuedQty ?? 0,
                Settled = d.RequestedQty ?? d.ActualIssuedQty ?? 0,
            })
            .ToListAsync(ct);
        var movesByReq = moves.GroupBy(m => m.RequirementId).ToDictionary(g => g.Key, g => g.ToList());

        foreach (var r in reqs)
        {
            var order = orders[r.ProductionOrderId];
            decimal planned, produced;
            if (r.ProductionOrderItemId is int itemId && order.Items.Count > 1)
            {
                planned = order.Items.FirstOrDefault(i => i.ProductionOrderItemId == itemId)?.PlannedQuantity ?? 0;
                produced = byItem.GetValueOrDefault(itemId);
            }
            else
            {
                // Lệnh 1 thành phẩm / NVL dùng chung của lệnh: theo cả lệnh
                planned = order.Planned > 0 ? order.Planned : order.Items.Sum(i => i.PlannedQuantity);
                produced = byOrder.GetValueOrDefault(r.ProductionOrderId);
            }

            var lines = movesByReq.GetValueOrDefault(r.RequirementId) ?? [];
            var returned = lines.Where(m => m.IsReturn).Sum(m => m.Qty);
            var settled = Math.Max(returned, lines.Where(m => m.IsReturn).Sum(m => m.Settled));
            var consumed = Math.Min(r.Issued, ProductionPolicy.MaterialNeededFor(r.Required, planned, produced));
            var sources = lines
                .GroupBy(m => (m.WarehouseId, m.WarehouseName))
                .Select(g => new SourceWarehouse(
                    g.Key.WarehouseId, g.Key.WarehouseName,
                    g.Where(m => !m.IsReturn).Sum(m => m.Qty) - g.Where(m => m.IsReturn).Sum(m => m.Qty),
                    g.Where(m => !m.IsReturn).Max(m => m.Date)))
                .Where(s => s.Qty > 0)
                .OrderByDescending(s => s.LastIssuedAt)
                .ToList();
            var leftover = ProductionPolicy.RoundQuantity(Math.Max(0, r.Issued - consumed - settled));
            leftover = Math.Min(leftover, sources.Sum(s => s.Qty));

            result[r.ProductionOrderId].Add(new Leftover(
                r.RequirementId, r.MaterialId, r.Code, r.Name, r.Unit, r.FinishedProductCode,
                r.Issued, consumed, returned, settled - returned, leftover, sources));
        }
        return result;
    }

    /// <summary>
    /// Ghi phiếu nhập lại NVL thừa (mỗi kho xuất một phiếu PN), chốt toàn bộ số thừa của lệnh. SL mỗi dòng 0 ≤ SL ≤ phần thừa;
    /// NVL không gửi lên = 0. Nhập ít hơn phần thừa (NVL hỏng / mất) thì bắt buộc lý do — phần chênh ghi nhận là hao hụt thực tế.
    /// Không mở transaction: handler gọi tự mở.
    /// Trả về mã các phiếu đã tạo, hoặc thông báo lỗi.
    /// </summary>
    public static async Task<Result<List<string>>> CreateReturnsAsync(
        IStockFlowDbContext context, IInventoryLedger ledger, ICurrentUserService currentUser,
        TrxProductionOrder order, IReadOnlyList<ReturnLine> lines, string? reason, int userId, DateTime now, CancellationToken ct)
    {
        if (!order.IsCompleted())
            return Result.Failure<List<string>>("Chỉ nhập lại NVL thừa khi lệnh sản xuất đã hoàn thành / đã kết thúc.");

        var leftovers = (await LeftoversAsync(context, new[] { order.ProductionOrderId }, ct))[order.ProductionOrderId]
            .Where(l => l.LeftoverQty > 0)
            .ToDictionary(l => l.RequirementId);
        if (leftovers.Count == 0)
            return Result.Failure<List<string>>("Lệnh sản xuất không còn nguyên vật liệu thừa cần nhập lại.");

        var qtyByReq = new Dictionary<int, decimal>();
        foreach (var line in lines)
        {
            if (line.Quantity > MoneyValidationConstants.MaxQuantity)
                return Result.Failure<List<string>>("Số lượng nhập lại không được vượt quá 1.000.000.000.000.");
            // NVL theo Kg, mét... trả lẻ được (như xuất NVL): tối đa 2 chữ số thập phân
            if (line.Quantity < 0 || !StockQuantity.HasValidScale(line.Quantity))
                return Result.Failure<List<string>>($"Số lượng nhập lại phải ≥ 0, {StockQuantity.ScaleMessage}.");
            if (!leftovers.TryGetValue(line.RequirementId, out var l))
                return Result.Failure<List<string>>("Nguyên vật liệu không thuộc lệnh hoặc không còn thừa để nhập lại.");
            if (line.Quantity > l.LeftoverQty + Tolerance)
                return Result.Failure<List<string>>(
                    $"NVL {l.Code}: nhập lại tối đa {l.LeftoverQty:0.##} {l.Unit} (phần thừa = đã xuất − đã dùng − đã nhập lại).");
            if (!qtyByReq.TryAdd(line.RequirementId, line.Quantity))
                return Result.Failure<List<string>>($"NVL {l.Code} bị trùng dòng nhập lại.");
        }
        if (qtyByReq.Count != leftovers.Count)
            return Result.Failure<List<string>>("Vui lòng nhập đủ các dòng NVL thừa. Nhập 0 nếu ghi nhận hao hụt toàn bộ dòng.");
        var note = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        var lessThanLeftover = leftovers.Values.Any(l => qtyByReq.GetValueOrDefault(l.RequirementId) < l.LeftoverQty - Tolerance);
        if (lessThanLeftover && note == null)
            return Result.Failure<List<string>>(
                "Số nhập lại ít hơn số NVL thừa (phần chênh ghi nhận là hao hụt thực tế). Vui lòng nhập lý do.");

        // Chia SL nhập lại về các kho đã xuất: kho xuất gần nhất trước, không vượt phần còn ở xưởng của kho đó.
        // Phần hao hụt (không nhập lại) ghi vào dòng của kho đầu tiên (Settled = nhập lại + hao hụt).
        var byWarehouse = new Dictionary<int, List<(Leftover L, decimal Qty, decimal Settled)>>();
        void AddLine(int warehouseId, Leftover l, decimal qty, decimal settled)
        {
            if (!byWarehouse.TryGetValue(warehouseId, out var list)) byWarehouse[warehouseId] = list = new();
            list.Add((l, qty, settled));
        }
        foreach (var l in leftovers.Values)
        {
            var qty = Math.Min(qtyByReq.GetValueOrDefault(l.RequirementId), l.LeftoverQty);
            var loss = l.LeftoverQty - qty;
            var remaining = qty;
            var first = true;
            foreach (var s in l.Sources)
            {
                if (remaining <= 0) break;
                var take = Math.Min(remaining, s.Qty);
                AddLine(s.WarehouseId, l, take, take + (first ? loss : 0));
                first = false;
                remaining -= take;
            }
            if (l.Sources.Count == 0 || remaining > 0)
                return Result.Failure<List<string>>($"Không xác định đủ số lượng đã xuất theo kho cho NVL {l.Code}.");
            if (first) AddLine(l.Sources[0].WarehouseId, l, 0, loss);
        }

        foreach (var (warehouseId, list) in byWarehouse)
        {
            // BR-04: quyền kho nhận lại; BR-42: chặn khi NVL đang kiểm kho tại kho đó
            if (!await ProductionHelper.IsActiveWarehouseAsync(context, warehouseId, ct))
                return Result.Failure<List<string>>("Kho nhận lại nguyên vật liệu không tồn tại hoặc đã ngừng hoạt động.");
            if (!await currentUser.HasWarehouseAccessAsync(warehouseId, ct))
                return Result.Failure<List<string>>(ProductionMessages.NoWarehouseAccess);
            var stocktakeError = await StocktakeGuard.CheckAsync(
                context, warehouseId, list.Where(x => x.Qty > 0).Select(x => x.L.MaterialId).Distinct(), ct);
            if (stocktakeError != null) return Result.Failure<List<string>>(stocktakeError);
        }

        var materialIds = byWarehouse.Values.SelectMany(v => v).Select(x => x.L.MaterialId).Distinct().ToList();
        var materials = await context.MstProducts.Where(p => materialIds.Contains(p.ProductId)).ToDictionaryAsync(p => p.ProductId, ct);

        if (materials.Count != materialIds.Count || materials.Values.Any(m => m.IsActive == false))
            return Result.Failure<List<string>>("Có nguyên vật liệu không tồn tại hoặc đã ngừng hoạt động. Vui lòng kiểm tra trước khi nhập lại.");

        // Giá nhập lại = giá bình quân lúc xuất NVL cho lệnh này tại kho đó (thẻ kho PRODUCTION_ISSUE); không có thì giá vốn hiện tại
        var issueIds = await context.TrxStockIssues.AsNoTracking()
            .Where(i => i.ProductionOrderId == order.ProductionOrderId && i.IssueType == StockIssueType.Production)
            .Select(i => i.StockIssueId)
            .ToListAsync(ct);
        var issueCosts = (await context.TrxInventoryTransactions.AsNoTracking()
                .Where(t => t.ReferenceType == ProductionStockOps.IssueReferenceType && t.ReferenceId != null
                            && issueIds.Contains(t.ReferenceId.Value) && materialIds.Contains(t.ProductId))
                .Select(t => new { t.WarehouseId, t.ProductId, Qty = -(t.Quantity ?? 0), Price = t.TransactionPrice ?? t.UnitCost ?? 0 })
                .ToListAsync(ct))
            .Where(t => t.Qty > 0)
            .GroupBy(t => (t.WarehouseId, t.ProductId))
            .ToDictionary(g => g.Key, g => g.Sum(t => t.Qty * t.Price) / g.Sum(t => t.Qty));

        var codes = new List<string>();
        foreach (var (warehouseId, list) in byWarehouse.OrderBy(x => x.Key))
        {
            var code = await GoodsReceiptHelper.GenerateNextGoodsReceiptCodeAsync(context, ct);
            var doc = new TrxStockIssue
            {
                IssueCode = code,
                IssueType = StockIssueType.ProductionReturn,
                ProductionOrderId = order.ProductionOrderId,
                WarehouseId = warehouseId,
                RequestedBy = userId,
                ProcessedBy = userId,
                RequestedDate = now,
                ProcessedDate = now,
                Status = "COMPLETED",
                IsSupplementary = false,
                Reason = note,
            };
            context.TrxStockIssues.Add(doc);
            await context.SaveChangesAsync(ct);

            var reference = new StockRef(ProductionStockOps.ReturnTransactionType, ProductionStockOps.IssueReferenceType, doc.StockIssueId, userId);
            foreach (var (l, qty, settled) in list)
            {
                var product = materials[l.MaterialId];
                var cost = issueCosts.TryGetValue((warehouseId, l.MaterialId), out var c) && c > 0 ? c : product.MovingAverageCost ?? 0;
                await ProductionStockOps.ReturnAsync(ledger, warehouseId, product, qty, CostingPolicy.RoundCost(cost), reference, now, ct);
                context.DtlStockIssueItems.Add(new DtlStockIssueItem
                {
                    StockIssueId = doc.StockIssueId,
                    MaterialRequirementId = l.RequirementId,
                    // RequestedQty = phần thừa được chốt ở dòng này (nhập lại + hao hụt), ActualIssuedQty = thực nhập lại kho
                    RequestedQty = settled,
                    ActualIssuedQty = qty,
                });
            }
            await context.SaveChangesAsync(ct);
            codes.Add(code);
        }
        return Result.Success(codes);
    }
}
