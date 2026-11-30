namespace StockFlow.Domain.Entities;

public partial class TrxOrder
{
    /// <summary>
    /// Token khoá lạc quan: ánh xạ vào cột hệ thống xmin của PostgreSQL (không phải cột thật, không cần migration).
    /// Hai giao dịch cùng sửa 1 đơn (VD hai nhân viên cùng lập hóa đơn từ 1 đơn đặt hàng) → giao dịch sau nhận
    /// DbUpdateConcurrencyException; command có IRetryOnConcurrencyConflict chạy lại và thấy đơn đặt đã hoàn thành.
    /// </summary>
    public uint Version { get; set; }
}
