namespace StockFlow.Application.Common.Validation;

/// <summary>
/// Giới hạn độ lớn dùng chung cho các trường tiền/số lượng toàn hệ thống.
/// Phân biệt 2 loại: đơn giá (unit-price-like) và tổng tiền/aggregate (thành tiền, tổng đơn, tổng công nợ...).
/// decimal (C#) chứa được 10^24 chính xác (decimal tối đa ~7.9×10^28) nên không có rủi ro mất độ chính xác.
/// </summary>
public static class MoneyValidationConstants
{
    /// <summary>Giới hạn tối đa cho đơn giá (giá nhập, giá bán, giá vốn...) — 10^12.</summary>
    public const decimal MaxUnitPrice = 1_000_000_000_000m;

    /// <summary>Giới hạn trị tuyệt đối khi lọc số tiền, độc lập với số dư lưu trữ.</summary>
    public const decimal MaxFilterAmount = 1_000_000_000_000m;

    /// <summary>Giới hạn tối đa cho tổng tiền/aggregate (thành tiền, tổng đơn, tổng công nợ...) — 10^24.</summary>
    public const decimal MaxAggregateAmount = 1_000_000_000_000_000_000_000_000m;

    /// <summary>
    /// Giới hạn tối đa cho số tiền GIẢM GIÁ (theo VND) — 10^12, cùng mốc với đơn giá và số lượng.
    /// Giảm giá là khoản trừ trên đơn giá / tổng tiền hàng nên không dùng mốc tổng tiền 10^24.
    /// </summary>
    public const decimal MaxDiscountAmount = MaxUnitPrice;

    /// <summary>
    /// Giới hạn tối đa cho số tiền THANH TOÁN nhập tay (khách trả, trả NCC) — 10^12.
    /// Công nợ luỹ kế vẫn dùng mốc tổng tiền 10^24; đây chỉ là giới hạn cho một lần nhập.
    /// </summary>
    public const decimal MaxPaymentAmount = MaxUnitPrice;

    /// <summary>
    /// Giới hạn số lượng dùng chung — 10^12, cùng mốc với đơn giá.
    /// Cột SL là NUMERIC(18,2) (tối đa ~10^16) và NUMERIC(18,4) cho định mức BOM (~10^13) nên chứa đủ.
    /// SL tối đa × đơn giá tối đa = 10^12 × 10^12 = 10^24, đúng bằng mốc tổng tiền MaxAggregateAmount.
    /// </summary>
    public const decimal MaxQuantity = 1_000_000_000_000m;
}
