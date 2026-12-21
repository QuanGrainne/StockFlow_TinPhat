using StockFlow.Application.Common;
using Xunit;

namespace StockFlow.UnitTests.MasterData;

/// <summary>
/// Luật số điện thoại đối tác (VR-05, VR-05b) – hàm thuần, không chạm DB.
/// <see cref="PhoneRules.Key"/> là khóa so trùng dùng chung cho khách hàng và nhà cung cấp:
/// bỏ khoảng trắng / dấu chấm / gạch ngang và đưa đầu số +84 về 0.
/// </summary>
public class PhoneRulesTests
{
    private const string Function = "PhoneRules";

    [Theory(DisplayName = "PhoneRules.Key – các cách gõ khác nhau của cùng một số ra cùng một khóa")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID01")][Trait("Type", "N")]
    [InlineData("0912345678")]
    [InlineData("0912 345 678")]
    [InlineData("0912.345.678")]
    [InlineData("0912-345-678")]
    [InlineData(" 0912345678 ")]
    [InlineData("+84912345678")]
    [InlineData("+84 912 345 678")]
    public void UTCID01_SamePhoneDifferentFormats_SameKey(string phone) =>
        Assert.Equal("0912345678", PhoneRules.Key(phone));

    [Theory(DisplayName = "PhoneRules.Key – để trống trả null")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID02")][Trait("Type", "A")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void UTCID02_Blank_ReturnsNull(string? phone) =>
        Assert.Null(PhoneRules.Key(phone));

    [Fact(DisplayName = "PhoneRules.Key – hai số khác nhau ra hai khóa khác nhau")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID03")][Trait("Type", "A")]
    public void UTCID03_DifferentPhones_DifferentKeys() =>
        Assert.NotEqual(PhoneRules.Key("0912345678"), PhoneRules.Key("0912345679"));

    [Fact(DisplayName = "PhoneRules.Key – chỉ chuẩn hóa, KHÔNG kiểm định dạng (việc đó là của IsValid)")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID04")][Trait("Type", "B")]
    public void UTCID04_Key_DoesNotValidateFormat()
    {
        // Khóa so trùng cố tình nhận cả chuỗi sai định dạng: validator đã chặn trước khi tới bước so trùng,
        // nhưng dữ liệu cũ / nhập từ Excel có thể lệch chuẩn mà vẫn cần so được với nhau.
        Assert.Equal("abc", PhoneRules.Key("a b c"));
        Assert.False(PhoneRules.IsValid("a b c"));
    }

    [Theory(DisplayName = "PhoneRules.AreSame – cùng số dù khác cách gõ thì là một")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID05")][Trait("Type", "N")]
    [InlineData("0912345678", "0912 345 678")]
    [InlineData("0912345678", "+84912345678")]
    [InlineData("+84912345678", "0912.345.678")]
    public void UTCID05_SamePhone_AreSameTrue(string a, string b) =>
        Assert.True(PhoneRules.AreSame(a, b));

    [Theory(DisplayName = "PhoneRules.AreSame – khác số, hoặc có ô để trống thì không tính là trùng")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID06")][Trait("Type", "A")]
    [InlineData("0912345678", "0987654321")]
    [InlineData("0912345678", null)]
    [InlineData(null, "0912345678")]
    [InlineData(null, null)]
    [InlineData("", "")]
    public void UTCID06_DifferentOrBlank_AreSameFalse(string? a, string? b) =>
        Assert.False(PhoneRules.AreSame(a, b));

    [Theory(DisplayName = "PhoneRules.IsValid – định dạng hợp lệ / không hợp lệ")]
    [Trait("Function", Function)][Trait("UTCID", "PhoneRules/UTCID07")][Trait("Type", "B")]
    [InlineData("0912345678", true)]        // 10 số
    [InlineData("09123456789", true)]       // 11 số
    [InlineData("+84912345678", true)]
    [InlineData("0912 345 678", true)]
    [InlineData("12345", false)]            // quá ngắn
    [InlineData("091234567", false)]        // 9 số
    [InlineData("091234567890", false)]     // 12 số
    [InlineData("0012345678", false)]       // số thứ hai là 0
    [InlineData("abcdefghij", false)]
    public void UTCID07_IsValid(string phone, bool expected) =>
        Assert.Equal(expected, PhoneRules.IsValid(phone));
}
