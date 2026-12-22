namespace StockFlow.Application.Common.Validation;

/// <summary>
/// Số lượng hàng hóa trên chứng từ kho / bán hàng (nhập, đặt, trả, chuyển, kiểm, hủy, bán, tồn đầu, định mức tồn...)
/// được lẻ tối đa 2 chữ số thập phân (VD giao 4,5 Kg), khớp cột numeric(18,2) của tồn kho và chứng từ.
/// Số lượng thành phẩm sản xuất (kế hoạch, lệnh, nhập thành phẩm) vẫn là số nguyên (MustBeValidQuantity).
/// </summary>
public static class StockQuantity
{
    public const int Decimals = 2;

    public const string ScaleMessage = "tối đa 2 chữ số thập phân";

    public static bool HasValidScale(decimal quantity) => decimal.Round(quantity, Decimals) == quantity;

    public static bool HasValidScale(decimal? quantity) => quantity is null || HasValidScale(quantity.Value);
}
