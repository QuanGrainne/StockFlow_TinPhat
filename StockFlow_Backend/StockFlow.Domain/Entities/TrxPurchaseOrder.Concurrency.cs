namespace StockFlow.Domain.Entities;

public partial class TrxPurchaseOrder
{
    /// <summary>
    /// Token khoá lạc quan (cột hệ thống xmin, không cần migration). Đổi mỗi khi phiếu đặt hàng nhập bị sửa / nhập hàng.
    /// Màn nhập hàng theo phiếu đặt gửi lại phiên bản lúc mở; khác phiên bản hiện tại = đã có người khác xử lý → chặn.
    /// </summary>
    public uint Version { get; set; }
}
