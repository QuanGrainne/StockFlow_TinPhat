using System;
using System.Linq;
using StockFlow.Application.Features.Transfers.DTOs;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;

namespace StockFlow.Application.Features.Transfers.Helpers;

public static class TransferHelper
{
    public static async Task<string?> ValidateWarehousesAsync(IStockFlowDbContext db, int source, int destination, CancellationToken ct)
    {
        if (source <= 0 || destination <= 0 || source == destination)
            return "Vui lòng chọn hai kho chuyển và nhận khác nhau.";
        var count = await db.MstWarehouses.CountAsync(w =>
            (w.WarehouseId == source || w.WarehouseId == destination) && w.IsActive != false, ct);
        return count == 2 ? null : "Kho chuyển hoặc kho nhận không tồn tại hoặc đã ngừng hoạt động.";
    }

    public static async Task<string?> ValidateDraftAsync(IStockFlowDbContext db, int source, int destination,
        string? notes, List<CreateTransferItemRequest> items, CancellationToken ct)
    {
        if (items.Any(i => i == null || i.ProductId <= 0))
            return "Dòng hàng chuyển không hợp lệ.";
        if (notes?.Trim().Length > 500 || items.Any(i => i.Notes?.Trim().Length > 500))
            return "Ghi chú phiếu và từng dòng hàng tối đa 500 ký tự.";
        var ids = items.Select(i => i.ProductId).Distinct().ToArray();
        if (ids.Length != items.Count)
            return "Hàng hóa bị trùng. Vui lòng gộp số lượng theo đơn vị cơ bản.";
        var error = await ValidateWarehousesAsync(db, source, destination, ct);
        if (error != null) return error;
        var count = await db.MstProducts.CountAsync(p => ids.Contains(p.ProductId) && p.IsActive != false, ct);
        return count == ids.Length ? null : "Có hàng hóa không tồn tại hoặc đã ngừng kinh doanh.";
    }

    /// <summary>
    /// Khóa theo phiếu chuyển (pg_advisory_xact_lock): xuất / nhận / hủy / sửa cùng một phiếu chạy tuần tự,
    /// request đến sau đọc lại trạng thái mới nên không nhận / xuất 2 lần, không vừa nhận vừa hủy (DEF-IT-01).
    /// </summary>
    public static string LockKey(int transferId) => $"stock-transfer:{transferId}";

    /// <summary>
    /// Mở transaction (nếu chưa có) rồi giữ khóa của phiếu chuyển tới khi transaction kết thúc.
    /// Trả về null khi handler được gọi lồng trong transaction của handler khác (VD Tạo phiếu + Hoàn thành):
    /// khi đó khóa nằm trong transaction ngoài và handler ngoài commit.
    /// </summary>
    public static async Task<Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction?> BeginLockedAsync(
        IStockFlowDbContext context, int transferId, CancellationToken ct)
    {
        var tx = context.HasActiveTransaction ? null : await context.BeginTransactionAsync(ct);
        await context.AcquireTransactionLockAsync(LockKey(transferId), ct);
        return tx;
    }

    private static readonly Regex CkRegex = new(@"^CK(\d+)$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    /// <summary>
    /// Tự động sinh mã phiếu chuyển hàng tiếp theo theo định dạng chuẩn hoặc thiết lập cài đặt hệ thống.
    /// </summary>
    public static async Task<string> GetPrefixAsync(IStockFlowDbContext context, CancellationToken ct)
    {
        var settings = await context.MstOrderSettings.FirstOrDefaultAsync(s => s.SettingId == 1, ct);
        return string.IsNullOrWhiteSpace(settings?.TransferCodePrefix) ? "CK" : settings.TransferCodePrefix.Trim();
    }

    public static async Task<string> GenerateNextTransferCodeAsync(
        IStockFlowDbContext context,
        CancellationToken cancellationToken = default)
    {
        var prefix = await GetPrefixAsync(context, cancellationToken);
        // Mã phiếu chuyển luôn theo số thứ tự (bỏ quy tắc theo ngày giờ / ngẫu nhiên 24/11/2026)
        // Bỏ qua các mã đã có (phiếu nhập mã tay / dữ liệu cũ không làm tăng sequence) để không trùng mã
        for (var attempt = 0; attempt < 10000; attempt++)
        {
            long seq = await context.GetNextSequenceValueAsync("stockflow.seq_transfer_code", cancellationToken);
            var code = $"{prefix}{seq:D6}";
            if (!await context.TrxStockTransfers.AnyAsync(t => t.TransferCode == code, cancellationToken))
            {
                return code;
            }
        }
        throw new InvalidOperationException("Không sinh được mã phiếu chuyển hàng mới.");
    }

    /// <summary>
    /// Chuẩn hóa thời gian sang giờ địa phương Việt Nam (UTC+7) không bị lệch múi giờ khi lưu trữ vào PostgreSQL (timestamp without time zone)
    /// </summary>
    public static DateTime GetVietnamTime(DateTime? inputDate = null)
        => StockFlow.Application.Common.VietnamTime.From(inputDate);
}
