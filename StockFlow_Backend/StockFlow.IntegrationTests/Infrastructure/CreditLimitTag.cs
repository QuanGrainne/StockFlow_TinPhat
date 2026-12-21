using System.Text.RegularExpressions;
using StockFlow.Application.Common;

namespace StockFlow.IntegrationTests.Infrastructure;

/// <summary>
/// Bóc đoạn máy đọc " [[minLimit=...]]" khỏi câu chặn hạn mức của POS, đúng cách apiClient của frontend làm.
///
/// So khớp theo GIÁ TRỊ chứ không theo chuỗi: con số đi ra từ cột numeric(18,2) của PostgreSQL nên giữ
/// phần thập phân ("10100000.00"), trong khi unit test chạy EF InMemory với số nguyên trong code ra
/// "10100000". Hai chuỗi khác nhau nhưng cùng một số; <see cref="CreditLimitMeta.Parse"/> đọc được cả hai.
/// </summary>
internal static class CreditLimitTag
{
    private static readonly Regex Pattern = new(@"\[\[minLimit=([^\]]+)\]\]", RegexOptions.Compiled);

    /// <summary>Chuỗi nguyên văn trong câu chặn (để chuyển tiếp lên API y như frontend); null nếu không có.</summary>
    public static string? RawFrom(string? message)
    {
        if (message == null) return null;
        var match = Pattern.Match(message);
        return match.Success ? match.Groups[1].Value : null;
    }

    /// <summary>Giá trị hạn mức tối thiểu đọc được từ câu chặn; null nếu không có hoặc không phải số.</summary>
    public static decimal? From(string? message) => CreditLimitMeta.Parse(RawFrom(message));
}
