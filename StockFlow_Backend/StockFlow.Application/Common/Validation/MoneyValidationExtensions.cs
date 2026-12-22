using FluentValidation;

namespace StockFlow.Application.Common.Validation;

/// <summary>
/// Rule FluentValidation dùng chung để chặn trên độ lớn tiền/số lượng.
/// Không tự thêm GreaterThanOrEqualTo(0) — giữ nguyên rule âm/dương hiện có của từng field.
/// </summary>
public static class MoneyValidationExtensions
{
    public static IRuleBuilderOptions<T, decimal> MustBeValidUnitPrice<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.LessThanOrEqualTo(MoneyValidationConstants.MaxUnitPrice)
            .WithMessage($"Đơn giá không được vượt quá {MoneyValidationConstants.MaxUnitPrice:N0} VNĐ.");

    public static IRuleBuilderOptions<T, decimal> MustBeValidAggregateAmount<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.LessThanOrEqualTo(MoneyValidationConstants.MaxAggregateAmount)
            .WithMessage($"Tổng tiền không được vượt quá {MoneyValidationConstants.MaxAggregateAmount:N0} VNĐ.");

    public static IRuleBuilderOptions<T, decimal> MustBeValidDiscountAmount<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.LessThanOrEqualTo(MoneyValidationConstants.MaxDiscountAmount)
            .WithMessage($"Số tiền giảm giá không được vượt quá {MoneyValidationConstants.MaxDiscountAmount:N0} VNĐ.");

    public static IRuleBuilderOptions<T, decimal> MustBeValidPaymentAmount<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.LessThanOrEqualTo(MoneyValidationConstants.MaxPaymentAmount)
            .WithMessage($"Số tiền thanh toán không được vượt quá {MoneyValidationConstants.MaxPaymentAmount:N0} VNĐ.");

    /// <summary>Số lượng hàng hóa trên chứng từ kho / bán hàng: tối đa 2 chữ số thập phân (StockQuantity) và không vượt 10^12</summary>
    public static IRuleBuilderOptions<T, decimal> MustBeValidStockQuantity<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.Must(StockQuantity.HasValidScale).WithMessage($"Số lượng có {StockQuantity.ScaleMessage}.")
            .LessThanOrEqualTo(MoneyValidationConstants.MaxQuantity)
            .WithMessage($"Số lượng không được vượt quá {MoneyValidationConstants.MaxQuantity:N0}.");

    /// <summary>Số lượng phải nguyên (thành phẩm sản xuất) và không vượt 10^12</summary>
    public static IRuleBuilderOptions<T, decimal> MustBeValidQuantity<T>(this IRuleBuilder<T, decimal> rule) =>
        rule.Must(q => decimal.Truncate(q) == q).WithMessage("Số lượng phải là số nguyên.")
            .LessThanOrEqualTo(MoneyValidationConstants.MaxQuantity)
            .WithMessage($"Số lượng không được vượt quá {MoneyValidationConstants.MaxQuantity:N0}.");
}
