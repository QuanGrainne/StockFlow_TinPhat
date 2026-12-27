using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Products.DTOs;

namespace StockFlow.Application.Features.Products.Helpers;

internal static class ProductFormValidation
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    private sealed record Dimensions(decimal Width, decimal Length, string? Unit);
    private sealed record Config(List<ProductConversionUnitDto>? Units,
        List<ProductAttributeDto>? Attributes, List<ProductVariantItemDto>? Variants);

    public static async Task<string?> CheckStocksAsync(IStockFlowDbContext db, ICurrentUserService user,
        List<ProductWarehouseQuantity> stocks, decimal? initialStock, CancellationToken ct)
    {
        if (stocks.Count == 0) return null;
        if (initialStock.HasValue || stocks.Any(s => s == null || s.WarehouseId <= 0 ||
            s.Quantity is < 0 or > MoneyValidationConstants.MaxQuantity))
            return "Dữ liệu tồn kho không hợp lệ.";
        if (stocks.Any(s => !StockQuantity.HasValidScale(s.Quantity)))
            return $"Số lượng tồn từng kho có {StockQuantity.ScaleMessage}.";
        var ids = stocks.Select(s => s.WarehouseId).ToArray();
        if (ids.Distinct().Count() != ids.Length) return "Kho bị trùng.";
        if (await db.MstWarehouses.CountAsync(w => ids.Contains(w.WarehouseId) && w.IsActive != false, ct) != ids.Length)
            return "Kho không tồn tại hoặc đã ngừng hoạt động.";
        foreach (var id in ids)
            if (!await user.HasWarehouseAccessAsync(id, ct)) return $"Bạn không có quyền cập nhật tồn kho tại kho ID {id}.";
        return null;
    }

    public static async Task<string?> OtherReferenceAsync(IStockFlowDbContext db, int id, CancellationToken ct)
    {
        if (await db.DtlStockTransferItems.AnyAsync(i => i.ProductId == id, ct)) return "phiếu chuyển hàng";
        if (await db.DtlStocktakeItems.AnyAsync(i => i.ProductId == id, ct)) return "phiếu kiểm kho";
        if (await db.DtlPurchaseOrderItems.AnyAsync(i => i.ProductId == id, ct)) return "đơn mua hàng";
        if (await db.DtlPurchaseReturnItems.AnyAsync(i => i.ProductId == id, ct) ||
            await db.DtlReturnRequestItems.AnyAsync(i => i.ProductId == id, ct)) return "phiếu trả hàng";
        if (await db.MstBoms.AnyAsync(i => i.ProductId == id, ct) ||
            await db.DtlBomItems.AnyAsync(i => i.MaterialId == id, ct)) return "định mức nguyên vật liệu";
        if (await db.DtlProductionPlanItems.AnyAsync(i => i.ProductId == id, ct) ||
            await db.DtlProductionOrderItems.AnyAsync(i => i.ProductId == id, ct)) return "kế hoạch hoặc lệnh sản xuất";
        return null;
    }

    public static string NormalizeName(string name) =>
        string.Join(" ", name.Normalize().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    private static string? NameError(string name)
    {
        if (name.Length == 0) return "Tên hàng hóa không được để trống.";
        if (name.Length > 150) return "Tên hàng hóa tối đa 150 ký tự.";
        var hasLetterOrDigit = false;
        foreach (var rune in name.EnumerateRunes())
        {
            if (Rune.IsLetterOrDigit(rune)) hasLetterOrDigit = true;
            else if (!" -_.,/()+%&×".Contains(rune.ToString(), StringComparison.Ordinal))
                return "Tên hàng hóa chỉ cho phép chữ, số, khoảng trắng và các ký tự - _ . , / ( ) + % & ×.";
        }
        return hasLetterOrDigit ? null : "Tên hàng hóa phải có ít nhất một chữ cái hoặc chữ số.";
    }

    public static async Task<string?> CheckAsync(IStockFlowDbContext db, string? name, string? type,
        int? categoryId, string? category, int? unitId, string? unit, string? brand, string? location,
        string? description, string? dimensions, int? leadTime, string? image, CancellationToken ct)
    {
        if (name != null && NameError(name) is { } nameError) return nameError;
        if (type != null && type.Trim().ToUpperInvariant() is not ("FINISHED" or "RAW_MATERIAL"))
            return "Loại hàng hóa không hợp lệ.";
        if (category?.Trim().Length is 0 or > 100) return "Tên nhóm hàng cần từ 1 đến 100 ký tự.";
        if (unit?.Trim().Length is 0 or > 50) return "Tên đơn vị tính cần từ 1 đến 50 ký tự.";
        if (brand?.Trim().Length > 100) return "Thương hiệu tối đa 100 ký tự.";
        if (location?.Trim().Length > 100) return "Vị trí tối đa 100 ký tự.";
        if (description?.Trim().Length > 500) return "Mô tả tối đa 500 ký tự.";
        if (leadTime is < 0 or > ProductLeadTime.MaxDays) return ProductLeadTime.RangeMessage;
        if (image?.TrimStart().StartsWith("data:", StringComparison.OrdinalIgnoreCase) == true &&
            !new[] { "jpeg", "png", "webp" }.Any(t => image.TrimStart().StartsWith($"data:image/{t};base64,", StringComparison.OrdinalIgnoreCase)))
            return "Chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.";
        if (!string.IsNullOrWhiteSpace(dimensions))
        {
            const string error = "Nhập đủ chiều rộng và chiều dài dương, đơn vị m, cm, mm hoặc inch.";
            if (dimensions.Length > 100) return error;
            try
            {
                var d = JsonSerializer.Deserialize<Dimensions>(dimensions, Options);
                if (d == null || d.Unit is not ("m" or "cm" or "mm" or "inch") ||
                    d.Width is < 0 or > MoneyValidationConstants.MaxQuantity ||
                    d.Length is < 0 or > MoneyValidationConstants.MaxQuantity ||
                    (d.Width == 0) != (d.Length == 0)) return error;
            }
            catch (JsonException) { return error; }
        }
        if (categoryId is <= 0 && category == null) return "Nhóm hàng không hợp lệ.";
        if (unitId is <= 0 && unit == null) return "Đơn vị tính không hợp lệ.";
        if (categoryId is > 0 && !await db.MstProductCategories.AnyAsync(c => c.CategoryId == categoryId && c.IsActive != false, ct))
            return "Nhóm hàng không tồn tại hoặc đã ngừng hoạt động.";
        if (categoryId is not > 0 && category != null &&
            await db.MstProductCategories.AnyAsync(c => c.CategoryName != null && c.CategoryName.ToLower() == category.Trim().ToLower() && c.IsActive == false, ct))
            return "Nhóm hàng đã ngừng hoạt động.";
        if (unitId is > 0 && !await db.MstUnits.AnyAsync(u => u.UnitId == unitId, ct))
            return "Đơn vị tính không tồn tại.";
        return null;
    }

    public static string? CheckConfig(string? json, string? barcode, Func<string, bool> taken)
    {
        var barcodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string? CheckBarcode(string? value)
        {
            if (string.IsNullOrEmpty(value)) return null;
            if (value.Length > 50 || !value.All(char.IsAsciiLetterOrDigit))
                return "Mã vạch chỉ gồm chữ cái A-Z, a-z và số, tối đa 50 ký tự.";
            if (!barcodes.Add(value) || taken(value)) return $"Mã vạch {value} đã được sử dụng.";
            return null;
        }
        if (CheckBarcode(barcode) is { } error) return error;
        if (string.IsNullOrEmpty(json)) return null;

        Config? config;
        try { config = JsonSerializer.Deserialize<Config>(json, Options); }
        catch (JsonException) { return "Dữ liệu đơn vị hoặc biến thể không hợp lệ."; }
        if (config == null) return "Cấu hình hàng hóa không hợp lệ.";
        var units = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var attrs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var rows = config.Variants ?? new();
        if (rows.Count > 500 || config.Units?.Count > 500) return "Tối đa 500 biến thể.";
        int bases = 0;
        foreach (var u in config.Units ?? new())
        {
            if (u == null || string.IsNullOrWhiteSpace(u.Name) || u.Name.Trim().Length > 50 || !units.Add(u.Name.Trim()))
                return "Tên đơn vị phải có từ 1 đến 50 ký tự và không trùng nhau.";
            if (u.IsBase) bases++;
            if (u.ConversionRate is <= 0 or > MoneyValidationConstants.MaxQuantity || u.IsBase != (u.ConversionRate == 1) ||
                u.RefRate is <= 0 or > MoneyValidationConstants.MaxQuantity)
                return "Hệ số quy đổi phải dương, chỉ đơn vị cơ bản được có hệ số 1.";
        }
        if (units.Count > 0 && bases != 1) return "Cần đúng một đơn vị cơ bản.";
        long combinations = Math.Max(1, units.Count);
        foreach (var a in config.Attributes ?? new())
        {
            if (a == null || string.IsNullOrWhiteSpace(a.Name) || a.Name.Trim().Length > 50 || !attrs.Add(a.Name.Trim()))
                return "Tên thuộc tính phải có từ 1 đến 50 ký tự và không trùng nhau.";
            var values = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (a.Values == null || a.Values.Count == 0 || a.Values.Any(v => string.IsNullOrWhiteSpace(v) || v.Trim().Length > 100 || !values.Add(v.Trim())))
                return "Giá trị thuộc tính phải có từ 1 đến 100 ký tự và không trùng nhau.";
            combinations *= values.Count;
            if (combinations > 500) return "Tối đa 500 tổ hợp biến thể.";
        }
        bool seenBase = false;
        foreach (var row in rows)
        {
            if (row == null || row.ConversionRate is <= 0 or > MoneyValidationConstants.MaxQuantity)
                return "Hệ số quy đổi của biến thể không hợp lệ.";
            if (ProductNumericLimits.Validate(row.CostPrice, row.SalePrice, row.Stock, null, null, null, null) is { } issue)
                return $"Biến thể {row.UnitName}: {issue}";
            bool sameBase = !seenBase && row.ConversionRate == 1 && string.Equals(row.Barcode, barcode, StringComparison.OrdinalIgnoreCase);
            seenBase |= row.ConversionRate == 1;
            if (!sameBase && CheckBarcode(row.Barcode) is { } duplicate) return duplicate;
        }
        return null;
    }
}
