using FluentValidation;

namespace StockFlow.Application.Common;

/// <summary>
/// Rule FluentValidation dùng chung cho trường tiền (xem <see cref="MoneyLimits"/>).
/// Chỉ kiểm cận trên; cận dưới (âm / phải dương) giữ thông báo riêng của từng module vì có mã lỗi riêng (POS-011, AMT-005…).
/// </summary>
public static class MoneyValidationExtensions
{
    /// <summary>Đơn giá ≤ 10^12.</summary>
    public static IRuleBuilderOptions<T, decimal> WithinUnitPriceLimit<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.LessThanOrEqualTo(MoneyLimits.MaxUnitPrice).WithMessage(MoneyLimits.UnitPriceTooLargeMessage);

    /// <summary>Đơn giá (có thể bỏ trống) ≤ 10^12.</summary>
    public static IRuleBuilderOptions<T, decimal?> WithinUnitPriceLimit<T>(this IRuleBuilder<T, decimal?> rule) =>
        rule.LessThanOrEqualTo(MoneyLimits.MaxUnitPrice).WithMessage(MoneyLimits.UnitPriceTooLargeMessage);

    /// <summary>Khoản tiền (tổng, thanh toán, phí, công nợ…) ≤ 10^15.</summary>
    public static IRuleBuilderOptions<T, decimal> WithinAmountLimit<T>(this IRuleBuilder<T, decimal> rule, string fieldName) =>
        rule.LessThanOrEqualTo(MoneyLimits.MaxTotalAmount).WithMessage(MoneyLimits.AmountTooLargeMessage(fieldName));

    /// <summary>Khoản tiền (có thể bỏ trống) ≤ 10^15.</summary>
    public static IRuleBuilderOptions<T, decimal?> WithinAmountLimit<T>(this IRuleBuilder<T, decimal?> rule, string fieldName) =>
        rule.LessThanOrEqualTo(MoneyLimits.MaxTotalAmount).WithMessage(MoneyLimits.AmountTooLargeMessage(fieldName));
}
