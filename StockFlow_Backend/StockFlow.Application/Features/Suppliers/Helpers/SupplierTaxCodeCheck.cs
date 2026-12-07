using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;

namespace StockFlow.Application.Features.Suppliers.Helpers;

/// <summary>Mã số thuế không được trùng giữa các đối tác (so theo chữ số, bỏ dấu gạch).</summary>
public static class SupplierTaxCodeCheck
{
    /// <summary>Trả thông báo lỗi nếu mã số thuế đã thuộc đối tác khác; null nếu không trùng hoặc để trống.</summary>
    public static async Task<string?> DuplicateErrorAsync(
        IStockFlowDbContext context, string? taxCode, int? excludePartnerId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(taxCode)) return null;
        var digits = SupplierProfileRules.TaxCodeDigits(taxCode);

        // Số đối tác có mã số thuế ít, so trong bộ nhớ để bỏ qua khác biệt dấu gạch
        var others = await context.MstBusinessPartners.AsNoTracking()
            .Where(p => p.TaxCode != null && (!excludePartnerId.HasValue || p.PartnerId != excludePartnerId.Value))
            .Select(p => new { p.PartnerCode, p.PartnerName, p.TaxCode })
            .ToListAsync(ct);
        var owner = others.FirstOrDefault(p => SupplierProfileRules.TaxCodeDigits(p.TaxCode!) == digits);
        return owner == null
            ? null
            : $"Mã số thuế {taxCode.Trim()} đã được dùng cho {owner.PartnerName} ({owner.PartnerCode}).";
    }
}
