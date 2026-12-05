namespace StockFlow.Application.Common;

/// <summary>
/// Giới hạn số tiền của một chứng từ (đơn bán, đơn đặt, phiếu đặt nhập, phiếu nhập).
/// Cột tiền trong DB là numeric(18,2) (tối đa ~10^16): trước đây đơn vượt mức này lỗi 500
/// "lỗi máy chủ không mong muốn" thay vì báo cho người dùng (nhận xét Hội đồng sau Mock Defend).
/// Chọn 999.999.999.999 đ (dưới 1.000 tỷ) — trùng mức tối đa của hạn mức nợ khách hàng (CustomerCreditPolicy.MaxCreditLimit).
/// </summary>
public static class MoneyLimits
{
    public const decimal MaxAmount = 999_999_999_999m;
    public const string MaxAmountText = "999.999.999.999 đ";

    public static bool IsWithin(decimal amount) => amount >= 0 && amount <= MaxAmount;

    /// <summary>
    /// Tổng Σ SL × đơn giá có nằm trong giới hạn không (đơn giá từng dòng cũng phải trong giới hạn).
    /// Không ném OverflowException khi số quá lớn (coi như vượt giới hạn).
    /// </summary>
    public static bool TotalIsWithin(IEnumerable<(decimal Quantity, decimal UnitPrice)> lines)
    {
        decimal total = 0;
        try
        {
            foreach (var (qty, price) in lines)
            {
                if (price > MaxAmount) return false;
                total += Math.Max(0, qty) * Math.Max(0, price);
                if (total > MaxAmount) return false;
            }
        }
        catch (OverflowException)
        {
            return false;
        }
        return true;
    }

    public static string TotalTooLargeMessage(string documentName) =>
        $"Tổng tiền {documentName} vượt quá giới hạn {MaxAmountText}. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.";

    public const string UnitPriceTooLargeMessage = "Đơn giá vượt quá giới hạn " + MaxAmountText + ".";
}
