using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Products.Helpers;

/// <summary>Ô chữ tự do trên hàng hóa được sửa tên / xóa hàng loạt từ ô chọn ở form Hàng hóa.</summary>
public enum ProductTextField
{
    /// <summary>mst_products.location_name</summary>
    Location,
    /// <summary>mst_products.brand</summary>
    Brand,
}

/// <summary>
/// "Vị trí" và "Thương hiệu" là ô chữ trên từng hàng hóa, không có bảng danh mục riêng: một giá trị tồn tại
/// khi còn hàng hóa dùng nó. Hai tên chỉ khác hoa / thường hoặc khoảng trắng thừa được coi là một
/// (VD "Kho xưởng GIang" và "kho  xưởng giang"). Đổi tên = cập nhật mọi hàng hóa đang dùng; xóa = để trống ô đó.
/// </summary>
public static class ProductTextValues
{
    /// <summary>Trùng HasMaxLength(100) của cột location_name và brand</summary>
    public const int MaxLength = 100;

    public static string Normalize(string? name) =>
        string.Join(' ', (name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    public static string Key(string? name) => Normalize(name).ToLowerInvariant();

    public static string Label(ProductTextField field) => field == ProductTextField.Location ? "vị trí" : "thương hiệu";

    private static string? Get(MstProduct p, ProductTextField field) =>
        field == ProductTextField.Location ? p.LocationName : p.Brand;

    private static void Set(MstProduct p, ProductTextField field, string? value)
    {
        if (field == ProductTextField.Location) p.LocationName = value;
        else p.Brand = value;
    }

    /// <summary>Hàng hóa đang dùng giá trị có Key này: lọc thô ở DB (không phân biệt hoa / thường), so chính xác ở bộ nhớ</summary>
    private static async Task<List<MstProduct>> LoadByKeyAsync(
        IStockFlowDbContext context, ProductTextField field, string key, CancellationToken ct)
    {
        var firstWord = key.Split(' ')[0];
        var query = field == ProductTextField.Location
            ? context.MstProducts.Where(p => p.LocationName != null && p.LocationName.ToLower().Contains(firstWord))
            : context.MstProducts.Where(p => p.Brand != null && p.Brand.ToLower().Contains(firstWord));
        var candidates = await query.ToListAsync(ct);
        return candidates.Where(p => Key(Get(p, field)) == key).ToList();
    }

    /// <summary>Đổi tên; tên mới trùng giá trị đang có thì hai giá trị gộp làm một. Trả về số hàng hóa đã đổi.</summary>
    public static async Task<Result<int>> RenameAsync(
        IStockFlowDbContext context, ProductTextField field, string oldName, string newName, CancellationToken ct)
    {
        var label = Label(field);
        var oldKey = Key(oldName);
        var normalized = Normalize(newName);
        if (oldKey.Length == 0) return Result.Failure<int>($"Không xác định được {label} cần đổi tên.");
        if (normalized.Length == 0) return Result.Failure<int>($"Vui lòng nhập tên {label}.");
        if (normalized.Length > MaxLength) return Result.Failure<int>($"Tên {label} tối đa {MaxLength} ký tự.");

        var products = await LoadByKeyAsync(context, field, oldKey, ct);
        if (products.Count == 0) return Result.Failure<int>($"Không còn hàng hóa nào dùng {label} \"{oldName}\".");

        foreach (var p in products) Set(p, field, normalized);
        await context.SaveChangesAsync(ct);
        return Result.Success(products.Count);
    }

    /// <summary>Xóa: để trống ô ở mọi hàng hóa đang dùng (không xóa hàng hóa, không đổi tồn kho). Trả về số hàng hóa.</summary>
    public static async Task<Result<int>> DeleteAsync(
        IStockFlowDbContext context, ProductTextField field, string name, CancellationToken ct)
    {
        var label = Label(field);
        var key = Key(name);
        if (key.Length == 0) return Result.Failure<int>($"Không xác định được {label} cần xóa.");

        var products = await LoadByKeyAsync(context, field, key, ct);
        if (products.Count == 0) return Result.Failure<int>($"Không còn hàng hóa nào dùng {label} \"{name}\".");

        foreach (var p in products) Set(p, field, null);
        await context.SaveChangesAsync(ct);
        return Result.Success(products.Count);
    }
}
