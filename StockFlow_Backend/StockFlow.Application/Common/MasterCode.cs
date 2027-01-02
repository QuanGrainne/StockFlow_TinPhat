using System.Text.RegularExpressions;

namespace StockFlow.Application.Common;

public enum CodeKind { Customer, Supplier, Product, Warehouse, Staff, Bom }

public static class MasterCode
{
    public static string? Validate(string? input, CodeKind kind)
    {
        if (string.IsNullOrWhiteSpace(input)) return null;
        // Mã hàng nhập gì cũng được (giống KiotViet: rbl0.5f, dctrắng, tcg20/10h, SP004685...), chỉ cần không trùng
        // (ProductCodes kiểm trùng) và vừa cột product_code (30 ký tự). Bộ sinh mã SP + 6 số bỏ qua mã đã có nên không đụng.
        if (kind == CodeKind.Product)
            return input.Trim().Length > 30 ? "Mã hàng tối đa 30 ký tự." : null;
        var (label, limit, reserved) = kind switch
        {
            CodeKind.Customer => ("Mã khách hàng", 30, @"^(?:KH[0-9]{5,}|NCC[0-9]{6,})$"),
            CodeKind.Supplier => ("Mã nhà cung cấp", 30, @"^(?:KH[0-9]{5,}|NCC[0-9]{6,})$"),
            CodeKind.Warehouse => ("Mã kho", 20, @"^K[0-9]{3,}$"),
            CodeKind.Staff => ("Mã nhân viên", 30, @"^NV-(NV[0-9]+|ADMIN)$"),
            CodeKind.Bom => ("Mã định mức", 100, @"^BOM-.+-V.+$"),
            _ => throw new ArgumentOutOfRangeException(nameof(kind))
        };
        if (input.Length > limit) return $"{label} tối đa {limit} ký tự.";
        if (!Regex.IsMatch(input, @"\A[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*\z"))
            return $"{label} chỉ gồm chữ không dấu và số, có thể ngăn cách bằng một dấu - hoặc _.";
        var code = input.ToUpperInvariant();
        if (code == "AUTO" || Regex.IsMatch(code, reserved))
            return $"{label} dành riêng cho hệ thống. Hãy nhập mã khác hoặc để trống.";
        return null;
    }
}
