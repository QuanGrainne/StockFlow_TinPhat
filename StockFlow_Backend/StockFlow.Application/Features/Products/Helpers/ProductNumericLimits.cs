using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Products.DTOs;

namespace StockFlow.Application.Features.Products.Helpers;

/// <summary>
/// Chặn số vô lý / tràn cột numeric cho các trường số của hàng hóa (giá, tồn kho, định mức, trọng lượng).
/// Dùng chung cho cả tạo mới và cập nhật để hai đường không lệch luật.
/// </summary>
public static class ProductNumericLimits
{
    /// <summary>Trả về thông báo lỗi tiếng Việt nếu có trường vượt giới hạn; null = hợp lệ.</summary>
    public static string? Validate(
        decimal? costPrice,
        decimal? standardPrice,
        decimal? initialStock,
        decimal? minSafeStock,
        decimal? maxSafeStock,
        decimal? reorderPoint,
        decimal? weight)
    {
        if (costPrice is > MoneyValidationConstants.MaxUnitPrice)
            return $"Giá vốn không được vượt quá {MoneyValidationConstants.MaxUnitPrice:N0} VNĐ.";
        if (standardPrice is > MoneyValidationConstants.MaxUnitPrice)
            return $"Giá bán không được vượt quá {MoneyValidationConstants.MaxUnitPrice:N0} VNĐ.";

        // Tồn kho âm không chặn ở đây: file danh mục KiotViet có thể chứa hàng đang âm tồn
        if (costPrice is < 0) return "Giá vốn không được âm.";
        if (standardPrice is < 0) return "Giá bán không được âm.";
        if (minSafeStock is < 0 || reorderPoint is < 0) return "Định mức tồn thấp nhất không được âm.";
        if (maxSafeStock is < 0) return "Định mức tồn cao nhất không được âm.";
        if (weight is < 0) return "Trọng lượng không được âm.";

        var max = MoneyValidationConstants.MaxQuantity;
        if (initialStock is > MoneyValidationConstants.MaxQuantity)
            return $"Tồn kho không được vượt quá {max:N0}.";
        if (minSafeStock is > MoneyValidationConstants.MaxQuantity)
            return $"Định mức tồn thấp nhất không được vượt quá {max:N0}.";
        if (maxSafeStock is > MoneyValidationConstants.MaxQuantity)
            return $"Định mức tồn cao nhất không được vượt quá {max:N0}.";
        if (reorderPoint is > MoneyValidationConstants.MaxQuantity)
            return $"Định mức tồn không được vượt quá {max:N0}.";
        if (weight is > MoneyValidationConstants.MaxQuantity)
            return $"Trọng lượng không được vượt quá {max:N0}.";

        return null;
    }

    /// <summary>Đơn vị quy đổi và hàng cùng loại: hệ số quy đổi phải dương, giá / tồn trong giới hạn chung.</summary>
    public static string? ValidateUnitsAndVariants(
        IEnumerable<ProductConversionUnitDto>? units,
        IEnumerable<ProductVariantItemDto>? variants)
    {
        var max = MoneyValidationConstants.MaxQuantity;
        foreach (var u in units ?? [])
        {
            if (u.ConversionRate <= 0) return $"Số lượng quy đổi của đơn vị \"{u.Name}\" phải lớn hơn 0.";
            if (u.ConversionRate > max) return $"Số lượng quy đổi của đơn vị \"{u.Name}\" không được vượt quá {max:N0}.";
        }
        foreach (var v in variants ?? [])
        {
            var error = Validate(v.CostPrice, v.SalePrice, v.Stock, null, null, null, null);
            if (error != null) return $"Hàng cùng loại {v.Code ?? v.UnitName}: {error}";
        }
        return null;
    }
}
