using StockFlow.Application.Common;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Finance;

/// <summary>
/// Đoạn máy đọc " [[minLimit=...]]" đính vào cuối câu chặn hạn mức của POS (lỗi 13/12/2026).
/// Con số phải đi trọn vòng POS → frontend → màn gửi yêu cầu duyệt mà không mất chính xác và
/// không phụ thuộc culture của tiến trình (API chạy culture nào cũng phải ra cùng chuỗi).
/// </summary>
public class CreditLimitMetaTests
{
    private const string Function = "CreditLimitMeta";

    [Fact(DisplayName = "CreditLimitMeta/UTCID01 – Tag ghi dấu chấm thập phân, không phân cách nghìn, không theo culture vi-VN")]
    [Trait("Function", Function)][Trait("UTCID", "CreditLimitMeta/UTCID01")][Trait("Type", "N")]
    public void UTCID01_Tag_UsesInvariantFormat()
    {
        using var _ = new VietnameseCulture();   // culture vi-VN dùng dấu phẩy thập phân → lộ ngay nếu ai đổi sang CurrentCulture

        Assert.Equal(" [[minLimit=10200000]]", CreditLimitMeta.Tag(10_200_000m));
        Assert.Equal(" [[minLimit=1234.56]]", CreditLimitMeta.Tag(1_234.56m));
    }

    [Theory(DisplayName = "CreditLimitMeta/UTCID02 – Parse đọc lại đúng số đã ghi (round-trip)")]
    [Trait("Function", Function)][Trait("UTCID", "CreditLimitMeta/UTCID02")][Trait("Type", "N")]
    [InlineData("0")]
    [InlineData("10200000")]
    [InlineData("1234.56")]
    [InlineData("9007199255040993")]                     // 2^53 + 1 + 300.000: double sẽ làm tròn, decimal thì không
    [InlineData("999999999999999999999999")]             // 10^24 − 1 (mốc tổng tiền)
    public void UTCID02_RoundTrip(string raw)
    {
        using var _ = new VietnameseCulture();

        var value = CreditLimitMeta.Parse(raw);

        Assert.NotNull(value);
        Assert.Equal(" [[minLimit=" + raw + "]]", CreditLimitMeta.Tag(value!.Value));
    }

    [Theory(DisplayName = "CreditLimitMeta/UTCID03 – chuỗi rỗng hoặc không phải số trả null (handler rơi về công thức cũ)")]
    [Trait("Function", Function)][Trait("UTCID", "CreditLimitMeta/UTCID03")][Trait("Type", "A")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("abc")]
    [InlineData("10.200.000")]      // kiểu Việt: Parse dùng InvariantCulture nên KHÔNG nhận, rơi về fallback
    [InlineData("1e9")]
    public void UTCID03_Invalid_ReturnsNull(string? raw) =>
        Assert.Null(CreditLimitMeta.Parse(raw));

    [Fact(DisplayName = "CreditLimitMeta/UTCID04 – mất chính xác nếu đi qua kiểu số thực (lý do tồn tại của đoạn máy đọc)")]
    [Trait("Function", Function)][Trait("UTCID", "CreditLimitMeta/UTCID04")][Trait("Type", "B")]
    public void UTCID04_DoubleLosesPrecision_DecimalDoesNot()
    {
        const decimal debt = 9_007_199_254_740_993m;   // 2^53 + 1
        const decimal outstanding = 300_000m;

        // Đường đi đúng: cộng bằng decimal rồi ghi chuỗi
        Assert.Equal(" [[minLimit=9007199255040993]]", CreditLimitMeta.Tag(debt + outstanding));

        // Đường đi sai mà frontend từng dùng: cộng bằng số thực (double) rồi mới ghi ra
        var viaDouble = (decimal)((double)debt + (double)outstanding);
        Assert.NotEqual(debt + outstanding, viaDouble);
    }
}
