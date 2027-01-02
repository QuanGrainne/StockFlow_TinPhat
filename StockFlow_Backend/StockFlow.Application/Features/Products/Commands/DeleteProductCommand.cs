using System.Text.Json;
using System.Text.Json.Nodes;
using MediatR;
using StockFlow.Application.Features.Products.Helpers;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Inventory;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Products.Commands;

public record DeleteProductCommand(int ProductId) : IRequest<Result<bool>>;

/// <summary>
/// Xoá hàng hóa giống KiotViet:
/// - Chưa từng có chứng từ → xoá hẳn khỏi DB (như trước).
/// - Đã có chứng từ → xoá mềm: tồn các kho về 0 (ghi thẻ kho điều chỉnh), mã đổi thành "mã{DEL}" để chứng từ cũ
///   hiện "test{DEL}" và mã cũ dùng lại được, ngừng kinh doanh, ẩn khỏi danh mục, bỏ khỏi bảng giá.
/// - Còn nằm trong chứng từ chưa xong (đặt hàng, phiếu tạm, đang chuyển, đang kiểm, sản xuất, định mức đang dùng) → chặn.
/// </summary>
public class DeleteProductCommandHandler : IRequestHandler<DeleteProductCommand, Result<bool>>
{
    /// <summary>Hậu tố mã của hàng đã xoá (theo KiotViet).</summary>
    public const string DeletedSuffix = "{DEL}";
    /// <summary>Loại tham chiếu thẻ kho khi đưa tồn về 0 lúc xoá hàng.</summary>
    public const string ReferenceType = "PRODUCT_DELETE";
    private const int ProductCodeMaxLength = 30;
    private static readonly JsonNodeOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    private readonly IStockFlowDbContext _context;
    private readonly IInventoryLedger _ledger;
    private readonly ICurrentUserService _currentUser;

    public DeleteProductCommandHandler(IStockFlowDbContext context, IInventoryLedger ledger, ICurrentUserService currentUser)
    {
        _context = context;
        _ledger = ledger;
        _currentUser = currentUser;
    }

    public async Task<Result<bool>> Handle(DeleteProductCommand command, CancellationToken cancellationToken)
    {
        var product = await _context.MstProducts
            .FirstOrDefaultAsync(p => p.ProductId == command.ProductId && p.DeletedAt == null, cancellationToken);
        if (product == null)
        {
            return Result.Failure<bool>("Không tìm thấy thông tin hàng hóa.");
        }

        var id = product.ProductId;
        var pending = await PendingDocumentAsync(id, cancellationToken);
        if (pending != null)
        {
            return Result.Failure<bool>($"Hàng hóa đang có trong {pending} chưa hoàn thành. Hãy hoàn thành hoặc hủy chứng từ đó trước khi xóa.");
        }

        var priceBookItems = await _context.DtlPriceBookItems.Where(pb => pb.ProductId == id).ToListAsync(cancellationToken);
        if (!await HasHistoryAsync(id, cancellationToken))
        {
            // Chưa có chứng từ nào: tồn lúc này chỉ là tồn ban đầu (tạo hàng / import), không nằm trong sổ sách → xoá hẳn
            var balances = await _context.TrxInventoryBalances.Where(b => b.ProductId == id).ToListAsync(cancellationToken);
            _context.TrxInventoryBalances.RemoveRange(balances);
            _context.DtlPriceBookItems.RemoveRange(priceBookItems);
            try
            {
                _context.MstProducts.Remove(product);
                await _context.SaveChangesAsync(cancellationToken);
                return Result.Success(true);
            }
            catch (DbUpdateException)
            {
                return Result.Failure<bool>("Không thể xóa hàng hóa đang được tham chiếu. Vui lòng kiểm tra chứng từ liên quan.");
            }
        }

        // Xoá mềm: đưa tồn mọi kho về 0 → cần quyền trên các kho còn tồn
        var stockRows = await _context.TrxInventoryBalances
            .Where(b => b.ProductId == id && b.Quantity != null && b.Quantity != 0)
            .ToListAsync(cancellationToken);
        foreach (var warehouseId in stockRows.Select(b => b.WarehouseId).Distinct())
        {
            if (!await _currentUser.HasWarehouseAccessAsync(warehouseId, cancellationToken))
            {
                return Result.Failure<bool>("Hàng hóa còn tồn ở kho bạn không được phân quyền, không thể đưa tồn về 0 để xóa.");
            }
        }

        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);

        var products = new Dictionary<int, MstProduct> { [id] = product };
        var userId = _currentUser.UserId ?? 0;
        foreach (var row in stockRows)
        {
            var qty = row.Quantity ?? 0;
            var key = new StockKey(row.WarehouseId, id, row.LocationId, row.LotId);
            var (_, cost) = await _ledger.GetBalanceAsync(key, cancellationToken);
            if (qty > 0)
                await _ledger.OutboundAsync(key, qty, cost, products, new StockRef("ADJUSTMENT_OUT", ReferenceType, id, userId), cancellationToken);
            else
                await _ledger.InboundAsync(key, -qty, cost, products, new StockRef("ADJUSTMENT_IN", ReferenceType, id, userId), cancellationToken);
        }

        var oldCode = product.ProductCode ?? $"SP{id}";
        var suffix = await DeletedSuffixAsync(oldCode, cancellationToken);
        product.ProductCode = WithSuffix(oldCode, suffix);
        product.Barcode = null; // giải phóng mã vạch cho hàng khác
        product.VariantsJson = ReleaseUnitCodes(product.VariantsJson, suffix);
        product.IsActive = false;
        product.DeletedAt = VietnamTime.Now;
        _context.DtlPriceBookItems.RemoveRange(priceBookItems);

        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);
        return Result.Success(true);
    }

    /// <summary>Đã có chứng từ / thẻ kho / sản xuất nào dùng hàng này chưa (có thì chỉ xoá mềm được).</summary>
    private async Task<bool> HasHistoryAsync(int id, CancellationToken ct) =>
        await _context.DtlOrderItems.AnyAsync(o => o.ProductId == id, ct)
        || await _context.TrxInventoryTransactions.AnyAsync(t => t.ProductId == id, ct)
        || await _context.DtlGoodsReceiptItems.AnyAsync(r => r.ProductId == id, ct)
        || await _context.DtlInventoryDisposalItems.AnyAsync(i => i.ProductId == id, ct)
        || await _context.TrxProductionOrders.AnyAsync(o => o.ProductId == id, ct)
        || await ProductFormValidation.OtherReferenceAsync(_context, id, ct) != null;

    /// <summary>Tên loại chứng từ chưa xong còn chứa hàng này; null = không có.</summary>
    private async Task<string?> PendingDocumentAsync(int id, CancellationToken ct)
    {
        string[] orderDone = ["COMPLETED", "FINISHED", "CANCELLED"];
        string[] done = ["COMPLETED", "CANCELLED"];
        // Hóa đơn (INVOICE) đã xuất kho nên không chặn; chỉ đơn đặt hàng còn mở mới chặn
        if (await _context.DtlOrderItems.AnyAsync(i => i.ProductId == id && i.Order.OrderType != "INVOICE"
                && (i.Order.Status == null || !orderDone.Contains(i.Order.Status)), ct)) return "đơn đặt hàng";
        if (await _context.DtlGoodsReceiptItems.AnyAsync(i => i.ProductId == id
                && (i.Gr.Status == null || !done.Contains(i.Gr.Status)), ct)) return "phiếu nhập hàng";
        if (await _context.DtlPurchaseOrderItems.AnyAsync(i => i.ProductId == id
                && (i.Po.Status == null || !done.Contains(i.Po.Status)), ct)) return "đơn đặt hàng nhập";
        if (await _context.DtlStockTransferItems.AnyAsync(i => i.ProductId == id
                && (i.StockTransfer.Status == null || (i.StockTransfer.Status != TransferStatus.Received && i.StockTransfer.Status != TransferStatus.Cancelled)), ct))
            return "phiếu chuyển hàng";
        if (await _context.DtlStocktakeItems.AnyAsync(i => i.ProductId == id
                && (i.Stocktake.Status == null || (i.Stocktake.Status != "BALANCED" && i.Stocktake.Status != "CANCELLED")), ct))
            return "phiếu kiểm kho";
        if (await _context.DtlPurchaseReturnItems.AnyAsync(i => i.ProductId == id
                && (i.PurchaseReturn.Status == null || !done.Contains(i.PurchaseReturn.Status)), ct)) return "phiếu trả hàng nhập";
        if (await _context.DtlReturnRequestItems.AnyAsync(i => i.ProductId == id
                && (i.ReturnRequest.Status == null || !done.Contains(i.ReturnRequest.Status)), ct)) return "phiếu trả hàng";
        if (await _context.DtlInventoryDisposalItems.AnyAsync(i => i.ProductId == id
                && (i.Disposal.Status == null || (i.Disposal.Status != DisposalStatus.Completed && i.Disposal.Status != DisposalStatus.Cancelled)), ct))
            return "phiếu xuất hủy";
        if (await _context.TrxProductionOrders.AnyAsync(o => o.ProductId == id
                && (o.Status == null || (o.Status != ProductionOrderStatus.Completed && o.Status != ProductionOrderStatus.Cancelled)), ct)
            || await _context.DtlProductionOrderItems.AnyAsync(i => i.ProductId == id
                && (i.ProductionOrder.Status == null || (i.ProductionOrder.Status != ProductionOrderStatus.Completed && i.ProductionOrder.Status != ProductionOrderStatus.Cancelled)), ct))
            return "lệnh sản xuất";
        string[] planDone = [ProductionPlanStatus.Closed, ProductionPlanStatus.Cancelled, ProductionPlanStatus.Rejected];
        if (await _context.DtlProductionPlanItems.AnyAsync(i => i.ProductId == id && !planDone.Contains(i.ProductionPlan.Status), ct))
            return "kế hoạch sản xuất";
        if (await _context.MstBoms.AnyAsync(b => b.ProductId == id && b.IsActive != false, ct)
            || await _context.DtlBomItems.AnyAsync(i => i.MaterialId == id && i.Bom.IsActive != false, ct))
            return "định mức nguyên vật liệu đang dùng";
        return null;
    }

    /// <summary>Hậu tố chưa bị dùng: "{DEL}"; mã này đã từng bị xoá thì "{DEL2}", "{DEL3}"…</summary>
    private async Task<string> DeletedSuffixAsync(string code, CancellationToken ct)
    {
        for (var n = 1; ; n++)
        {
            var suffix = n == 1 ? DeletedSuffix : $"{{DEL{n}}}";
            var candidate = WithSuffix(code, suffix);
            if (!await _context.MstProducts.AnyAsync(p => p.ProductCode == candidate, ct)) return suffix;
        }
    }

    /// <summary>"test" + "{DEL}" → "test{DEL}"; cắt bớt mã để vừa 30 ký tự của cột product_code.</summary>
    private static string WithSuffix(string code, string suffix) =>
        (code.Length + suffix.Length > ProductCodeMaxLength ? code[..(ProductCodeMaxLength - suffix.Length)] : code) + suffix;

    /// <summary>Đổi mọi mã đơn vị quy đổi trong variants_json sang dạng {DEL}, xoá mã vạch, bỏ khỏi nhóm hàng cùng loại.</summary>
    private static string? ReleaseUnitCodes(string? json, string suffix)
    {
        if (string.IsNullOrWhiteSpace(json)) return json;
        try
        {
            if (JsonNode.Parse(json, JsonOptions) is not JsonObject root || root["variants"] is not JsonArray rows) return json;
            foreach (var row in rows.OfType<JsonObject>())
            {
                var code = row["Code"]?.ToString();
                if (!string.IsNullOrWhiteSpace(code)) row["Code"] = WithSuffix(code, suffix);
                if (row.ContainsKey("Barcode")) row["Barcode"] = "";
            }
            // Hàng đã xoá không còn thuộc nhóm "Hàng hóa cùng loại" của các hàng khác
            root.Remove("groupCode");
            return root.ToJsonString();
        }
        catch (JsonException)
        {
            return json; // dữ liệu cũ dạng chữ thường: giữ nguyên
        }
    }
}
