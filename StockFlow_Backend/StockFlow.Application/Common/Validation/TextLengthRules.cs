using FluentValidation;

namespace StockFlow.Application.Common.Validation;

/// <summary>
/// Giới hạn độ dài ô chữ tự do, trùng HasMaxLength của cột trong DB. Chặn ở validator để báo rõ ô nào quá dài,
/// thay vì để PostgreSQL báo lỗi 22001 (thông báo chung, người dùng không biết sửa ô nào).
/// </summary>
public static class TextLengthRules
{
    /// <summary>Ghi chú / lý do của chứng từ, ghi chú đối tác, mô tả hàng hóa, diễn giải phiếu thu chi: varchar(500)</summary>
    public const int Note = 500;

    /// <summary>Địa chỉ, mô tả vai trò / kho / nhóm hàng: varchar(255)</summary>
    public const int ShortText = 255;

    /// <summary>Độ dài sau khi bỏ khoảng trắng đầu cuối (đúng phần được lưu) không vượt max.</summary>
    public static IRuleBuilderOptions<T, string?> MustNotExceed<T>(this IRuleBuilder<T, string?> rule, int max, string label) =>
        rule.Must(v => v == null || v.Trim().Length <= max).WithMessage($"{label} tối đa {max} ký tự.");

    /// <summary>
    /// Nối thêm một đoạn do hệ thống ghi (lý do hủy, mã phiếu gộp...) vào cuối ghi chú đang có. Tổng vượt max thì
    /// cắt bớt ghi chú cũ và giữ nguyên đoạn mới, để thao tác hủy / gộp không bị chặn vì ghi chú cũ đã dài.
    /// </summary>
    public static string AppendNote(string? current, string addition, int max = Note)
    {
        const string separator = " | ";
        if (addition.Length >= max) return addition[..max];
        if (string.IsNullOrWhiteSpace(current)) return addition;
        var keep = max - separator.Length - addition.Length;
        if (keep <= 0) return addition;
        return $"{(current.Length > keep ? current[..keep] : current)}{separator}{addition}";
    }

    /// <summary>Cắt phần vượt quá max (chỉ dùng cho ghi chú hệ thống tự ghép, không dùng cho ô người dùng nhập).</summary>
    public static string Truncate(string value, int max = Note) => value.Length > max ? value[..max] : value;
}
