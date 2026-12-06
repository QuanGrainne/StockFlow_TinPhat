using StockFlow.Application.Common;

namespace StockFlow.Application.Features.Products.Helpers;

/// <summary>
/// Kiểm giá bán (standard_price) và giá vốn (moving_average_cost) của hàng hóa: 0 ≤ giá ≤ 10^12 (MoneyLimits.MaxUnitPrice).
/// Dùng chung cho tạo, sửa và import hàng hóa.
/// </summary>
public static class ProductPriceRules
{
    /// <summary>Trả thông báo lỗi; null = hợp lệ (giá bỏ trống cũng hợp lệ).</summary>
    public static string? Validate(decimal? standardPrice, decimal? costPrice)
    {
        if (standardPrice is < 0) return "Giá bán không được âm.";
        if (standardPrice > MoneyLimits.MaxUnitPrice) return "Giá bán không được vượt quá " + MoneyLimits.MaxUnitPriceText + ".";
        if (costPrice is < 0) return "Giá vốn không được âm.";
        if (costPrice > MoneyLimits.MaxUnitPrice) return "Giá vốn không được vượt quá " + MoneyLimits.MaxUnitPriceText + ".";
        return null;
    }
}
