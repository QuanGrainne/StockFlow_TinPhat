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
}
