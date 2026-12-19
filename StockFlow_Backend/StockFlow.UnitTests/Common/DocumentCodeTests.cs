using StockFlow.Application.Common;
using Xunit;

namespace StockFlow.UnitTests.Common;

public class DocumentCodeTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("   ")]
    [InlineData("  ncc_2026-01  ")]
    [InlineData("1")]
    [InlineData("123456789012345678901234567890")]
    public void AcceptsManualOrAutomaticCode(string? value) =>
        Assert.Null(DocumentCode.Validate(value, "PN", "Mã phiếu nhập"));

    [Theory]
    [InlineData("PN", "PN1")]
    [InlineData("PN", "pnk-999999")]
    [InlineData("PDN", "pdn000001")]
    [InlineData("THN", "THN000001")]
    [InlineData("KK", "KK000001")]
    [InlineData("XH", "XH000001")]
    [InlineData("CK", "CK000001")]
    [InlineData("MOVE", "move000001")]
    [InlineData("PN", " copy_ABC ")]
    [InlineData("PN", "PN 1")]
    [InlineData("PN", "PN@1")]
    [InlineData("PN", "phiếu")]
    [InlineData("PN", "-ABC")]
    [InlineData("PN", "ABC_")]
    [InlineData("PN", "AB-_C")]
    [InlineData("PN", "1234567890123456789012345678901")]
    public void RejectsInvalidOrReservedCode(string prefix, string value) =>
        Assert.NotNull(DocumentCode.Validate(value, prefix, "Mã phiếu"));

    [Fact]
    public void EditPreservesExistingCode()
    {
        Assert.False(DocumentCode.Changed(null, "KK000001"));
        Assert.False(DocumentCode.Changed(" kk000001 ", "KK000001"));
        Assert.True(DocumentCode.Changed("NEW", "KK000001"));
    }
}
