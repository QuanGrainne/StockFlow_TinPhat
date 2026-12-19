using System;
using System.Text.RegularExpressions;

namespace StockFlow.Application.Common;

public static class DocumentCode
{
    public const int MaxLength = 30;

    public static string? Validate(string? input, string prefix, string label)
    {
        var code = input?.Trim();
        if (string.IsNullOrEmpty(code)) return null;
        if (code.Length > MaxLength) return $"{label} không được vượt quá {MaxLength} ký tự.";
        if (code.StartsWith("COPY_", StringComparison.OrdinalIgnoreCase))
            return "Tiền tố Copy_ dành riêng cho chức năng sao chép.";
        if (!Regex.IsMatch(code, @"^[a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*$"))
            return $"{label} chỉ được gồm chữ không dấu và số, có thể ngăn cách bằng một dấu - hoặc _.";
        code = code.ToUpperInvariant();
        // PN and legacy PNK numbers both contribute to the next receipt number.
        var reserved = prefix == "PN"
            ? Regex.IsMatch(code, @"^PN[0-9]+$|^PNK.*[0-9]$")
            : code.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
              && Regex.IsMatch(code[prefix.Length..], @"^[0-9]{6,}$");
        return reserved ? $"{label} thuộc dãy mã tự động. Hãy nhập mã khác hoặc để trống." : null;
    }

    public static bool Changed(string? requested, string? original) =>
        !string.IsNullOrWhiteSpace(requested)
        && !string.Equals(requested.Trim(), original?.Trim(), StringComparison.OrdinalIgnoreCase);
}
