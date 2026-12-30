using System.Linq.Expressions;
using System.Text.Json;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.PriceBooks.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PriceBooks.Services;

/// <summary>Luật công thức giá dùng chung cho tạo và sửa bảng giá.</summary>
public static class PriceBookFormulaRules
{
    /// <summary>Giới hạn giá điều chỉnh theo VND — 10^12 (xem MoneyValidationConstants.MaxUnitPrice).</summary>
    public const decimal MaxPrice = MoneyValidationConstants.MaxUnitPrice;
    /// <summary>
    /// Giới hạn giá bán tính lại từ công thức — 10^12. Kết quả được lưu vào dtl_price_book_items.price,
    /// là cột ĐƠN GIÁ (NUMERIC(18,2)) nên phải dùng mốc đơn giá, không dùng mốc tổng tiền.
    /// </summary>
    public const decimal MaxResultPrice = MoneyValidationConstants.MaxUnitPrice;
    public const decimal MaxIncreasePercent = 1_000m;

    public static readonly string[] BaseTypes = { "COST", "LATEST_PURCHASE", "STANDARD", "PRICE_BOOK" };

    public static void Apply<T>(
        AbstractValidator<T> v,
        Expression<Func<T, string?>> baseType,
        Expression<Func<T, int?>> basePriceBookId,
        Expression<Func<T, string?>> op,
        Expression<Func<T, decimal?>> value,
        Expression<Func<T, string?>> unit)
    {
        var baseTypeFn = baseType.Compile();
        var baseIdFn = basePriceBookId.Compile();
        var opFn = op.Compile();
        var unitFn = unit.Compile();
        bool HasFormula(T x) => !string.IsNullOrWhiteSpace(baseTypeFn(x));

        v.RuleFor(baseType)
            .Must(t => t == null || BaseTypes.Contains(t))
            .WithMessage("Nguồn giá của công thức không hợp lệ.");

        v.RuleFor(x => x)
            .Must(x => baseTypeFn(x) != "PRICE_BOOK" || baseIdFn(x) is > 0)
            .WithMessage("Vui lòng chọn bảng giá nguồn cho công thức.");

        v.RuleFor(op).Must(o => o == null || o == "+" || o == "-")
            .When(HasFormula).WithMessage("Toán tử phải là '+' hoặc '-'.");

        v.RuleFor(unit).Must(u => u == null || u == "VND" || u == "PERCENT")
            .When(HasFormula).WithMessage("Đơn vị điều chỉnh phải là 'VND' hoặc 'PERCENT'.");

        v.RuleFor(value).Must(val => val == null || val >= 0)
            .When(HasFormula).WithMessage("Giá trị điều chỉnh không được âm.");

        v.RuleFor(value)
            .Must((x, val) => val == null || unitFn(x) != "PERCENT" || opFn(x) != "-" || val <= 100m)
            .When(HasFormula).WithMessage("Tỷ lệ giảm theo phần trăm không được vượt quá 100%.");

        v.RuleFor(value)
            .Must((x, val) => val == null || unitFn(x) != "PERCENT" || opFn(x) == "-" || val <= MaxIncreasePercent)
            .When(HasFormula).WithMessage($"Tỷ lệ tăng theo phần trăm không được vượt quá {MaxIncreasePercent:N0}%.");

        v.RuleFor(value)
            .Must((x, val) => val == null || unitFn(x) != "PERCENT" || decimal.Round(val.Value, 2) == val.Value)
            .When(HasFormula).WithMessage("Tỷ lệ phần trăm có tối đa 2 chữ số thập phân.");

        v.RuleFor(value)
            .Must((x, val) => val == null || unitFn(x) == "PERCENT" || val <= MaxPrice)
            .When(HasFormula).WithMessage($"Giá trị điều chỉnh theo VND không được vượt quá {MaxPrice:N0} đ.");
    }

    public static async Task<string?> ValidateUniqueNameAsync(
        IStockFlowDbContext context, string priceBookName, int? excludePriceBookId, CancellationToken ct)
    {
        var trimmed = priceBookName.Trim();
        var lower = trimmed.ToLowerInvariant();
        var exists = await context.MstPriceBooks.AsNoTracking()
            .AnyAsync(b => (!excludePriceBookId.HasValue || b.PriceBookId != excludePriceBookId.Value)
                           && b.PriceBookName != null
                           && b.PriceBookName.ToLower() == lower, ct);
        return exists ? $"Tên bảng giá '{trimmed}' đã tồn tại trong hệ thống." : null;
    }

    public static string? ValidateResultPrice(decimal price, string productCode, string? bookName = null)
    {
        if (price > MaxResultPrice)
        {
            var target = string.IsNullOrWhiteSpace(bookName) ? "" : $" trong bảng giá '{bookName}'";
            return $"Giá bán tính lại của sản phẩm {productCode}{target} vượt quá giới hạn tối đa cho phép ({MaxResultPrice:N0} đ).";
        }
        return null;
    }

    /// <summary>
    /// Bảng giá nguồn phải tồn tại, khác chính nó và không tạo vòng (A lấy giá từ B, B lại lấy từ A).
    /// </summary>
    public static async Task<string?> ValidateBaseAsync(
        IStockFlowDbContext context, string? baseType, int? basePriceBookId, int? selfId, CancellationToken ct)
    {
        if (baseType != "PRICE_BOOK" || !basePriceBookId.HasValue) return null;
        if (selfId.HasValue && basePriceBookId.Value == selfId.Value)
            return "Bảng giá không thể lấy giá từ chính nó.";

        var visited = new HashSet<int>();
        int? current = basePriceBookId;
        while (current.HasValue)
        {
            if (!visited.Add(current.Value)) return "Công thức bảng giá nguồn có vòng lặp.";
            var next = await context.MstPriceBooks.AsNoTracking()
                .Where(b => b.PriceBookId == current.Value)
                .Select(b => new { b.PriceBookId, b.IsActive, b.FormulaBaseType, b.FormulaBasePriceBookId })
                .FirstOrDefaultAsync(ct);
            if (next == null) return "Không tìm thấy bảng giá nguồn.";
            if (!next.IsActive) return "Bảng giá nguồn đã ngừng hoạt động.";
            if (selfId.HasValue && next.FormulaBaseType == "PRICE_BOOK" && next.FormulaBasePriceBookId == selfId.Value)
                return "Công thức tạo vòng lặp: bảng giá nguồn đang lấy giá từ bảng giá này.";
            current = next.FormulaBaseType == "PRICE_BOOK" ? next.FormulaBasePriceBookId : null;
        }
        return null;
    }

    /// <summary>Bỏ hẳn công thức (giá đã nạp giữ nguyên).</summary>
    public static void Clear(MstPriceBook pb)
    {
        pb.FormulaBaseType = null;
        pb.FormulaBasePriceBookId = null;
        pb.FormulaOperator = null;
        pb.FormulaValue = null;
        pb.FormulaUnit = null;
        pb.UnlinkedFormulaJson = null;
    }

    /// <summary>
    /// Bỏ liên kết nhưng nhớ công thức đang có trên pb (để lần sửa sau hiện lại): các cột Formula* về rỗng
    /// nên LinkedPrices, ma trận giá và kiểm tra xoá / ngừng bảng nguồn coi bảng này như không có công thức.
    /// </summary>
    public static void Unlink(MstPriceBook pb)
    {
        var json = string.IsNullOrWhiteSpace(pb.FormulaBaseType)
            ? null
            : JsonSerializer.Serialize(new PriceBookFormulaDto(pb.FormulaBaseType!, pb.FormulaBasePriceBookId,
                pb.FormulaOperator ?? "+", pb.FormulaValue ?? 0, pb.FormulaUnit ?? "VND"));
        Clear(pb);
        pb.UnlinkedFormulaJson = json;
    }

    /// <summary>Đọc công thức đã nhớ khi bỏ liên kết; dữ liệu hỏng thì coi như không có.</summary>
    public static PriceBookFormulaDto? ReadUnlinked(MstPriceBook pb)
    {
        if (!string.IsNullOrWhiteSpace(pb.FormulaBaseType) || string.IsNullOrWhiteSpace(pb.UnlinkedFormulaJson)) return null;
        try
        {
            return JsonSerializer.Deserialize<PriceBookFormulaDto>(pb.UnlinkedFormulaJson);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
