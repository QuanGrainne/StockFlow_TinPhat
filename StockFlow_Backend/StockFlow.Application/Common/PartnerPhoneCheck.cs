using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common.Interfaces;

namespace StockFlow.Application.Common;

/// <summary>
/// Một số điện thoại chỉ thuộc về một hồ sơ đối tác. So theo <see cref="PhoneRules.Key"/> nên khác
/// cách gõ dấu cách / dấu chấm hay đầu số +84 vẫn bắt được trùng, và soi cả hai ô điện thoại của
/// đối tác (phone, phone2).
///
/// Phạm vi tách theo loại đối tác (khách so với khách, NCC so với NCC) chứ không so chéo: hệ thống
/// hiện không tạo được đối tác <c>BOTH</c> ở bất kỳ màn hình nào, nên nếu chặn chéo thì người dùng
/// gặp lỗi sẽ không có cách nào xử lý — không gộp được hồ sơ, không đổi được loại.
/// Khác với mã số thuế (<c>SupplierTaxCodeCheck</c>) chặn trên toàn bộ đối tác, vì mã số thuế định
/// danh pháp nhân còn số điện thoại chỉ là phương thức liên hệ.
/// </summary>
public static class PartnerPhoneCheck
{
    /// <summary>Loại đối tác được coi là khách hàng.</summary>
    public static readonly string[] CustomerTypes = { "CUSTOMER", "BOTH" };

    /// <summary>Loại đối tác được coi là nhà cung cấp.</summary>
    public static readonly string[] SupplierTypes = { "SUPPLIER", "BOTH" };

    /// <summary>
    /// Trả thông báo lỗi nếu <paramref name="phone"/> đã thuộc một đối tác khác cùng loại;
    /// null nếu không trùng hoặc để trống. <paramref name="excludePartnerId"/> bỏ qua chính hồ sơ đang sửa.
    /// </summary>
    public static async Task<string?> DuplicateErrorAsync(
        IStockFlowDbContext context,
        string? phone,
        string[] partnerTypes,
        int? excludePartnerId,
        CancellationToken ct)
    {
        var key = PhoneRules.Key(phone);
        if (key == null) return null;

        // Dạng +84 tương đương, để bắt cả bản ghi cũ đang lưu theo kiểu này
        var candidates = key.StartsWith('0') && key.Length > 1
            ? new[] { key, "+84" + key[1..] }
            : new[] { key };

        var exists = await context.MstBusinessPartners.AsNoTracking()
            .Where(p => p.PartnerType != null && partnerTypes.Contains(p.PartnerType.ToUpper()))
            .Where(p => !excludePartnerId.HasValue || p.PartnerId != excludePartnerId.Value)
            .Select(p => new
            {
                Key1 = p.Phone == null ? null : p.Phone.Replace(" ", "").Replace("-", "").Replace(".", ""),
                Key2 = p.Phone2 == null ? null : p.Phone2.Replace(" ", "").Replace("-", "").Replace(".", ""),
            })
            .AnyAsync(x => (x.Key1 != null && candidates.Contains(x.Key1))
                           || (x.Key2 != null && candidates.Contains(x.Key2)), ct);

        return exists ? $"Số điện thoại '{phone!.Trim()}' đã tồn tại trong hệ thống." : null;
    }
}
