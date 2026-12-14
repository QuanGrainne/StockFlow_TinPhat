using StockFlow.Application.Common.Validation;

namespace StockFlow.Application.Common;

/// <summary>
/// Giới hạn số lượng 1 dòng hàng ở các chứng từ kho (chuyển hàng, kiểm kho, xuất hủy, trả hàng).
/// Chặn số vô lý / tràn cột numeric trước khi ghi DB (nhận xét Hội đồng #6: validate lại hệ thống).
/// Bán hàng / đặt hàng trước đây giữ giới hạn riêng 100.000 (POS-008); từ 11/12/2026 đã gom về
/// cùng mốc chung 10^12, bằng đúng trần của ô nhập số lượng ở màn POS.
///
/// T+: mốc đã gom về MoneyValidationConstants.MaxQuantity (10^12) để nhất quán toàn hệ thống;
/// lớp này giữ lại làm lớp bọc cho các chỗ gọi cũ.
/// </summary>
public static class QuantityLimits
{
    public const decimal MaxLineQuantity = MoneyValidationConstants.MaxQuantity;
    public static string MaxLineQuantityText => $"{MaxLineQuantity:N0}";
    public static string TooLargeMessage => $"Số lượng mỗi dòng tối đa {MaxLineQuantityText}.";
}
