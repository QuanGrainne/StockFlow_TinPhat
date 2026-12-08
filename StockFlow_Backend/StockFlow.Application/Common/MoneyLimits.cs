using StockFlow.Application.Common.Validation;

namespace StockFlow.Application.Common;

/// <summary>
/// Giới hạn số tiền của một chứng từ (đơn bán, đơn đặt, phiếu đặt nhập, phiếu nhập).
/// Mục đích ban đầu: chặn số quá lớn gây lỗi 500 "lỗi máy chủ không mong muốn" khi tràn cột
/// numeric (nhận xét Hội đồng sau Mock Defend).
///
/// T+: mốc giới hạn đã được gom về một nguồn duy nhất là <see cref="MoneyValidationConstants"/>
/// (đơn giá 10^12, tổng tiền 10^24) kèm migration mở rộng cột tổng tiền sang numeric(27,2),
/// nên lớp này chỉ còn là lớp bọc để các chỗ gọi cũ không phải sửa.
/// </summary>
public static class MoneyLimits
{
    /// <summary>Giới hạn tổng tiền một chứng từ — theo MoneyValidationConstants.MaxAggregateAmount.</summary>
    public const decimal MaxAmount = MoneyValidationConstants.MaxAggregateAmount;

    /// <summary>Giới hạn đơn giá một dòng — theo MoneyValidationConstants.MaxUnitPrice.</summary>
    public const decimal MaxUnitPrice = MoneyValidationConstants.MaxUnitPrice;

    public static string MaxAmountText => $"{MaxAmount:N0} đ";

    public static bool IsWithin(decimal amount) => amount >= 0 && amount <= MaxAmount;

    /// <summary>
    /// Tổng Σ SL × đơn giá có nằm trong giới hạn không (đơn giá từng dòng cũng phải trong giới hạn).
    /// Không ném OverflowException khi số quá lớn (coi như vượt giới hạn).
    /// </summary>
    public static bool TotalIsWithin(IEnumerable<(decimal Quantity, decimal UnitPrice)> lines) =>
        MoneyValidationRules.TotalIsWithinAggregate(lines);

    public static string TotalTooLargeMessage(string documentName) =>
        $"Tổng tiền {documentName} vượt quá giới hạn {MaxAmountText}. Vui lòng kiểm tra lại số lượng / đơn giá hoặc tách thành nhiều chứng từ.";

    public static string UnitPriceTooLargeMessage => $"Đơn giá vượt quá giới hạn {MaxUnitPrice:N0} đ.";
}
