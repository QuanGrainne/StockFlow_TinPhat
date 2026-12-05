namespace StockFlow.Application.Common;

/// <summary>
/// Giới hạn số lượng 1 dòng hàng ở các chứng từ kho (chuyển hàng, kiểm kho, xuất hủy, trả hàng).
/// Chặn số vô lý / tràn cột numeric trước khi ghi DB (nhận xét Hội đồng #6: validate lại hệ thống).
/// Bán hàng / đặt hàng giữ giới hạn riêng 100.000 (POS-008).
/// </summary>
public static class QuantityLimits
{
    public const decimal MaxLineQuantity = 10_000_000m;
    public const string MaxLineQuantityText = "10.000.000";
    public const string TooLargeMessage = "Số lượng mỗi dòng tối đa " + MaxLineQuantityText + ".";
}
