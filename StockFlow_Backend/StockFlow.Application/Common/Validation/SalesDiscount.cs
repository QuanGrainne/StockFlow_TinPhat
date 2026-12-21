namespace StockFlow.Application.Common.Validation;

internal static class SalesDiscount
{
    public static bool IsValid(decimal price, string? type, decimal value)
    {
        var percent = string.Equals(type, "PERCENT", StringComparison.OrdinalIgnoreCase);
        return value >= 0 && value <= (percent ? 100m : price)
            && decimal.Round(value, 2) == value;
    }

    // POS làm tròn tiền giảm tới đồng gần nhất trước khi nhân số lượng.
    public static decimal Percentage(decimal price, decimal percent) =>
        Math.Min(price, Math.Round(price * percent / 100m, 0, MidpointRounding.AwayFromZero));
}
