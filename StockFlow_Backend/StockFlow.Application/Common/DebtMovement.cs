namespace StockFlow.Application.Common;

/// <summary>
/// Một dòng phát sinh công nợ của đối tác (sổ nợ cần thu khách / nợ cần trả NCC).
/// Amount: + tăng nợ, − giảm nợ. Order / Seq dùng xếp các dòng trùng thời gian theo thứ tự nghiệp vụ / thứ tự tạo.
/// SortDate: thời điểm dùng để XẾP dòng nếu khác thời gian hiển thị (Date vẫn là thời gian thật của chứng từ,
/// báo cáo theo kỳ vẫn dùng Date). VD tiền trả trước NCC đã trừ vào phiếu nhập: xếp không muộn hơn phiếu nhập đó.
/// </summary>
public sealed record DebtMovement(
    int PartnerId, string Code, DateTime? Date, string Type, string Label, int? Ref, decimal Amount, int Order, int Seq,
    DateTime? SortDate = null)
{
    /// <summary>Thứ tự sổ: theo thời gian xếp (SortDate, không có thì Date; không có thời gian xếp đầu), rồi Order, rồi Seq.</summary>
    public static List<DebtMovement> Sort(IEnumerable<DebtMovement> movements) =>
        movements
            .OrderBy(m => m.SortDate ?? m.Date ?? DateTime.MinValue)
            .ThenBy(m => m.Order)
            .ThenBy(m => m.Seq)
            .ToList();
}
