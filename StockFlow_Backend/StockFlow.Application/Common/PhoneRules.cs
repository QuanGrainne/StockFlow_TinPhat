using System.Text.RegularExpressions;

namespace StockFlow.Application.Common;

/// <summary>
/// Định dạng số điện thoại Việt Nam dùng chung (khách hàng, nhà cung cấp): 10–11 số, bắt đầu 0 hoặc +84,
/// cho phép dấu cách / chấm / gạch ngang khi nhập (VD 0912 345 678). Trùng quy tắc VR-05 của khách hàng.
/// </summary>
public static class PhoneRules
{
    public const string InvalidMessage = "Số điện thoại không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678 hoặc +84912345678).";

    public static bool IsValid(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone)) return false;
        var clean = Regex.Replace(phone, @"[\s\-\.]+", "");
        return Regex.IsMatch(clean, @"^(?:\+84|0)[1-9]\d{8,9}$");
    }

    /// <summary>
    /// Khóa so sánh: bỏ khoảng trắng, dấu chấm, gạch ngang và đưa đầu số +84 về 0, nên
    /// "0912 345 678", "0912.345.678" và "+84912345678" ra cùng một khóa. Null nếu để trống.
    /// </summary>
    public static string? Key(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone)) return null;
        var clean = Regex.Replace(phone, @"[\s\-\.]+", "");
        if (clean.StartsWith("+84", StringComparison.Ordinal)) clean = "0" + clean[3..];
        return clean.Length == 0 ? null : clean;
    }

    /// <summary>Hai số điện thoại là một (sau khi chuẩn hóa). Hai ô cùng trống thì không tính là trùng.</summary>
    public static bool AreSame(string? a, string? b)
    {
        var ka = Key(a);
        return ka != null && ka == Key(b);
    }
}
