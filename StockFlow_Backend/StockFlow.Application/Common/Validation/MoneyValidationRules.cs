namespace StockFlow.Application.Common.Validation;

/// <summary>
/// Kiểm tra tổng tiền tính từ nhiều dòng hàng (Σ SL × đơn giá) có nằm trong giới hạn không.
/// Gộp từ MoneyLimits.TotalIsWithin (bản trước) sang mốc dùng chung MoneyValidationConstants:
/// đơn giá từng dòng ≤ MaxUnitPrice, tổng cộng dồn ≤ MaxAggregateAmount.
/// Không ném OverflowException khi số quá lớn — coi như vượt giới hạn.
/// </summary>
public static class MoneyValidationRules
{
    public static bool TotalIsWithinAggregate(IEnumerable<(decimal Quantity, decimal UnitPrice)> lines)
    {
        decimal total = 0;
        try
        {
            foreach (var (quantity, unitPrice) in lines)
            {
                if (unitPrice > MoneyValidationConstants.MaxUnitPrice) return false;
                if (quantity > MoneyValidationConstants.MaxQuantity) return false;
                total += Math.Max(0, quantity) * Math.Max(0, unitPrice);
                if (total > MoneyValidationConstants.MaxAggregateAmount) return false;
            }
        }
        catch (OverflowException)
        {
            return false;
        }
        return true;
    }
}
