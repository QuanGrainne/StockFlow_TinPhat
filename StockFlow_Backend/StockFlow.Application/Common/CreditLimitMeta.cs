using System.Globalization;

namespace StockFlow.Application.Common;

/// <summary>
/// Kèm hạn mức tối thiểu (tính bằng decimal nên chính xác tuyệt đối) vào cuối thông báo chặn hạn
/// mức của POS, dưới dạng máy đọc. Frontend KHÔNG tự tính con số này: số thực của JavaScript chỉ
/// đúng tới ~9×10^15, nên ở mức lớn phép trừ sai tới hàng chục triệu đồng — duyệt hạn mức theo số
/// sai thì hóa đơn vẫn bị chặn, mà màn gửi yêu cầu lại báo "đã đủ hạn mức" (hai bên dùng hai số).
///
/// apiClient bóc đoạn này ra khỏi câu hiển thị, giữ nguyên chuỗi và gửi lại khi tạo yêu cầu duyệt,
/// nên con số đi trọn vòng mà không qua phép tính nào ở phía client.
/// </summary>
public static class CreditLimitMeta
{
    /// <summary>Khóa của hạn mức tối thiểu trong đoạn máy đọc.</summary>
    public const string MinLimitKey = "minLimit";

    /// <summary>Hậu tố dạng " [[minLimit=123.45]]" (dấu chấm thập phân, không phân cách nghìn).</summary>
    public static string Tag(decimal minLimit) =>
        $" [[{MinLimitKey}={minLimit.ToString(CultureInfo.InvariantCulture)}]]";

    /// <summary>Đọc ngược chuỗi do frontend gửi lại; null nếu trống hoặc không phải số hợp lệ.</summary>
    public static decimal? Parse(string? raw) =>
        decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var value) ? value : null;
}
