namespace StockFlow.Domain.Entities;

public partial class MstBusinessPartner
{
    /// <summary>
    /// Token khoá lạc quan: ánh xạ vào cột hệ thống xmin của PostgreSQL (không phải cột thật, không cần migration).
    /// Hai giao dịch cùng sửa công nợ của 1 khách / NCC (VD hai nhân viên cùng thu nợ) → giao dịch sau nhận
    /// DbUpdateConcurrencyException thay vì ghi đè số nợ; command có IRetryOnConcurrencyConflict sẽ chạy lại và kiểm lại số nợ.
    /// </summary>
    public uint Version { get; set; }
}
