namespace StockFlow.Application.Common;

/// <summary>
/// Giới hạn giá trị tiền tệ (VNĐ). Tách 2 nhóm:
/// <list type="bullet">
/// <item><b>Đơn giá</b> (giá bán, giá nhập, giá vốn, giá trong bảng giá, đơn giá dòng chứng từ): tối đa 10^12.</item>
/// <item><b>Thành tiền / tổng tiền</b> (thành tiền dòng, tổng chứng từ, tiền thanh toán, công nợ, phí, giảm giá): tối đa 10^15.</item>
/// </list>
/// Vì sao tổng tiền là 10^15 (phương án A, nhóm duyệt 07/12/2026):
/// - Cột tiền trong DB là numeric(18,2) (tối đa ~10^16) → không cần migration.
/// - Frontend nhận tiền qua JSON number; JS Number chỉ chính xác tới 2^53 (~9×10^15) → 10^15 vẫn hiển thị đúng.
/// - C# decimal (~7,9×10^28) đủ cho SL × đơn giá trước khi so giới hạn.
/// Trước đây dùng một mức chung 999.999.999.999 đ cho cả đơn giá lẫn tổng (nhận xét Hội đồng sau Mock Defend).
/// Hạn mức nợ khách hàng vẫn giữ mức riêng <c>CustomerCreditPolicy.MaxCreditLimit</c>.
/// Mọi hàm ở đây không ném OverflowException: số quá lớn được coi là vượt giới hạn.
/// </summary>
public static class MoneyLimits
{
    /// <summary>Đơn giá tối đa: 1.000.000.000.000 (10^12).</summary>
    public const decimal MaxUnitPrice = 1_000_000_000_000m;
    public const string MaxUnitPriceText = "1.000.000.000.000 VNĐ";

    /// <summary>Thành tiền / tổng tiền tối đa: 1.000.000.000.000.000 (10^15).</summary>
    public const decimal MaxTotalAmount = 1_000_000_000_000_000m;
    public const string MaxTotalAmountText = "1.000.000.000.000.000 VNĐ";

    public const string UnitPriceTooLargeMessage = "Đơn giá không được vượt quá " + MaxUnitPriceText + ".";
    public const string LineTotalTooLargeMessage = "Thành tiền vượt quá giới hạn cho phép.";
    public const string InvalidAmountMessage = "Vui lòng nhập số tiền hợp lệ.";

    /// <summary>Đơn giá hợp lệ: 0 ≤ giá ≤ 10^12 (giá 0 = hàng tặng/chưa có giá, nghiệp vụ hiện cho phép).</summary>
    public static bool IsValidUnitPrice(decimal price) => price >= 0 && price <= MaxUnitPrice;

    /// <summary>Số tiền tổng hợp hợp lệ: 0 ≤ số tiền ≤ 10^15.</summary>
    public static bool IsValidAmount(decimal amount) => amount >= 0 && amount <= MaxTotalAmount;

    /// <summary>Thành tiền = SL × đơn giá; false nếu tràn hoặc vượt 10^15.</summary>
    public static bool TryLineTotal(decimal quantity, decimal unitPrice, out decimal lineTotal)
    {
        lineTotal = 0;
        try
        {
            lineTotal = Math.Max(0, quantity) * Math.Max(0, unitPrice);
        }
        catch (OverflowException)
        {
            return false;
        }
        return lineTotal <= MaxTotalAmount;
    }

    /// <summary>
    /// Kiểm cả chứng từ: từng đơn giá ≤ 10^12, từng thành tiền ≤ 10^15 và Σ thành tiền ≤ 10^15.
    /// </summary>
    public static bool TotalIsWithin(IEnumerable<(decimal Quantity, decimal UnitPrice)> lines)
    {
        decimal total = 0;
        foreach (var (qty, price) in lines)
        {
            if (price > MaxUnitPrice) return false;
            if (!TryLineTotal(qty, price, out var line)) return false;
            total += line; // total, line ≤ 10^15 → không thể tràn decimal
            if (total > MaxTotalAmount) return false;
        }
        return true;
    }

    /// <summary>Cộng các khoản tiền (vd tổng + VAT + phí); false nếu tràn hoặc vượt 10^15.</summary>
    public static bool TrySum(out decimal sum, params decimal[] amounts)
    {
        sum = 0;
        try
        {
            foreach (var a in amounts) sum += a;
        }
        catch (OverflowException)
        {
            return false;
        }
        return sum <= MaxTotalAmount;
    }

    /// <summary>Thông báo khi tổng chứng từ vượt giới hạn.</summary>
    public static string TotalTooLargeMessage(string documentName) =>
        $"Tổng tiền {documentName} không được vượt quá {MaxTotalAmountText}. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.";

    /// <summary>Thông báo khi một khoản tiền (thanh toán, phí, giảm giá, công nợ…) vượt giới hạn.</summary>
    public static string AmountTooLargeMessage(string fieldName) =>
        $"{fieldName} không được vượt quá {MaxTotalAmountText}.";
}
