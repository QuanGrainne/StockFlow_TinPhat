using System;
using StockFlow.Application.Common;

namespace StockFlow.Application.Features.PriceBooks.Services;

public static class PriceFormulaCalculator
{
    /// <summary>
    /// Giá tính theo công thức vượt 10^12 (vd giá gốc lớn + tăng nhiều %) → báo lỗi, không tự cắt giá.
    /// null = hợp lệ.
    /// </summary>
    public static string? LimitError(decimal calculatedPrice, string? productCode) =>
        calculatedPrice > MoneyLimits.MaxUnitPrice
            ? $"Giá tính theo công thức của hàng {productCode} vượt quá {MoneyLimits.MaxUnitPriceText}. Vui lòng kiểm tra lại công thức hoặc giá gốc."
            : null;

    public static decimal CalculatePrice(
        decimal basePrice,
        string? op,
        decimal? val,
        string? unit)
    {
        if (string.IsNullOrWhiteSpace(op) || !val.HasValue || val.Value <= 0)
        {
            return Math.Max(0, Math.Round(basePrice, 0));
        }

        var isPercent = string.Equals(unit, "PERCENT", StringComparison.OrdinalIgnoreCase);
        decimal newPrice;

        if (isPercent)
        {
            var delta = basePrice * (val.Value / 100m);
            newPrice = op == "-" ? (basePrice - delta) : (basePrice + delta);
        }
        else // VND
        {
            newPrice = op == "-" ? (basePrice - val.Value) : (basePrice + val.Value);
        }

        return Math.Max(0, Math.Round(newPrice, 0));
    }
}
