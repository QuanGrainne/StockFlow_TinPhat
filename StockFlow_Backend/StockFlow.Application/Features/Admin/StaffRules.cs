using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Domain.Entities;
using System.Text.RegularExpressions;

namespace StockFlow.Application.Features.Admin;

internal static class StaffRules
{
    /// <summary>
    /// Mật khẩu mặc định khi tạo nhân viên mà không nhập mật khẩu ban đầu (theo CLAUDE.md,
    /// trùng mật khẩu DatabaseSeeder gán cho tài khoản seed). Nhân viên đổi lại sau khi đăng nhập.
    /// </summary>
    public const string DefaultPassword = "TinPhat@2026";

    public static string NormalizeName(string? name) => Regex.Replace(name?.Trim() ?? "", @"\s+", " ");

    public static string? ProfileError(string? title, string? avatar)
    {
        if (title?.Trim().Length > 100 || title?.Any(char.IsControl) == true)
            return "Chức danh tối đa 100 ký tự và không chứa ký tự điều khiển.";
        if (string.IsNullOrEmpty(avatar)) return null;
        return IsStaffPhoto(avatar) ? null : "Ảnh đại diện không hợp lệ. Vui lòng chọn lại ảnh JPG, PNG hoặc WebP.";
    }

    // The client decodes the source and exports a JPEG thumbnail before submission.
    private static bool IsStaffPhoto(string value)
    {
        const string prefix = "data:image/jpeg;base64,";
        if (!value.StartsWith(prefix, StringComparison.Ordinal) || value.Length > 400_000) return false;
        var bytes = new byte[value.Length * 3 / 4];
        if (!Convert.TryFromBase64Chars(value.AsSpan(prefix.Length), bytes, out var length) || length < 20 ||
            bytes[0] != 255 || bytes[1] != 216 || bytes[length - 2] != 255 || bytes[length - 1] != 217) return false;

        bool hasFrame = false;
        for (int i = 2; i + 4 < length - 2;)
        {
            if (bytes[i++] != 255) return false;
            var marker = bytes[i++];
            var size = bytes[i] * 256 + bytes[i + 1];
            if (size < 2 || i + size >= length - 2) return false;
            if (marker is 0xC0 or 0xC2)
            {
                if (size < 11) return false;
                var height = bytes[i + 3] * 256 + bytes[i + 4];
                var width = bytes[i + 5] * 256 + bytes[i + 6];
                if (height is < 1 or > 256 || width is < 1 or > 256) return false;
                hasFrame = true;
            }
            if (marker == 0xDA) return hasFrame && size >= 8;
            i += size;
        }
        return false;
    }

    public static async Task<string?> ValidateAsync(IStockFlowDbContext db, int? except, string? name,
        string? username, string? phone, string? email, CancellationToken ct)
    {
        var login = username?.Trim().ToLowerInvariant() ?? "";
        var mail = email?.Trim().ToLowerInvariant() ?? "";
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100 || !name.Any(char.IsLetter))
            return "Họ tên cần có chữ cái và không quá 100 ký tự.";
        if (!Regex.IsMatch(NormalizeName(name), @"^\p{L}[\p{L}\p{M}]*(?:[ '’\-]\p{L}[\p{L}\p{M}]*)*$"))
            return "Họ tên chỉ gồm chữ cái, khoảng trắng, dấu nháy hoặc gạch nối giữa các từ.";
        if (Regex.IsMatch(login, @"^nv-nv[0-9]+$") || login == "nv-admin")
            return "Tên đăng nhập trùng định dạng mã nhân viên dành riêng cho hệ thống.";
        if (!Regex.IsMatch(login, @"^[a-z0-9._-]{4,50}$") || !login.Any(char.IsLetterOrDigit))
            return "Tên đăng nhập cần 4–50 ký tự, có chữ không dấu hoặc số, chỉ thêm dấu chấm, gạch ngang hoặc gạch dưới.";
        if (!PhoneRules.IsValid(phone) || phone!.Trim().Length > 20) return PhoneRules.InvalidMessage;
        if (mail.Length > 100 || (mail.Length > 0 && !Regex.IsMatch(mail, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")))
            return "Email không đúng định dạng hoặc vượt 100 ký tự.";
        var others = db.SecUsers.AsQueryable();
        if (except.HasValue) others = others.Where(u => u.UserId != except.Value);
        if (await others.AnyAsync(u => u.Username != null && u.Username.ToLower() == login, ct))
            return "Tên đăng nhập đã tồn tại trong hệ thống.";
        if (mail.Length > 0 && await others.AnyAsync(u => u.Email != null && u.Email.ToLower() == mail, ct))
            return "Email đã được sử dụng cho tài khoản khác.";
        return null;
    }

    public static async Task<List<MstWarehouse>?> WarehousesAsync(IStockFlowDbContext db,
        List<string>? codes, List<int>? ids, CancellationToken ct)
    {
        if (codes == null && ids == null || codes != null && ids != null) return null;
        if (ids != null)
        {
            if (ids.Any(id => id <= 0)) return null;
            if (ids.Count == 0) return new();
            var rows = await db.MstWarehouses.Where(w => ids.Contains(w.WarehouseId) && w.IsActive != false).ToListAsync(ct);
            return rows.Count == ids.Distinct().Count() ? rows : null;
        }
        if (codes == null || codes.Any(string.IsNullOrWhiteSpace)) return null;
        if (codes.Count == 0) return new();
        var keys = codes.Select(c => c.Trim().ToUpperInvariant()).Distinct().ToArray();
        var warehouses = await db.MstWarehouses.Where(w => w.IsActive != false && w.WarehouseCode != null &&
            keys.Contains(w.WarehouseCode.ToUpper())).ToListAsync(ct);
        return warehouses.Count == keys.Length && warehouses.Select(w => w.WarehouseCode).Distinct(StringComparer.OrdinalIgnoreCase).Count() == keys.Length
            ? warehouses : null;
    }

    public const string StaleAccess = "Phân quyền nhân viên đã thay đổi. Vui lòng tải lại trang trước khi lưu.";

    public static bool WarehousesUnchanged(SecUser user, List<string>? previous) =>
        previous == null || user.JncUserWarehouseAccesses
            .Where(i => i.Warehouse?.IsActive != false && i.Warehouse?.WarehouseCode != null)
            .Select(i => i.Warehouse!.WarehouseCode!).ToHashSet(StringComparer.OrdinalIgnoreCase).SetEquals(previous);

    public const string WarehouseError = "Danh sách kho bị thiếu, không hợp lệ hoặc có kho đã ngừng hoạt động. Vui lòng tải lại.";
}
