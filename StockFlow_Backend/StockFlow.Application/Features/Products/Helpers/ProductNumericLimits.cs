using StockFlow.Application.Common.Validation;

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
}
