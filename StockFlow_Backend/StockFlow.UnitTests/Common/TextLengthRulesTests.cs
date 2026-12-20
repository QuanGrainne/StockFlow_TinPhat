using Xunit;
using FluentValidation;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Roles.Commands;
using StockFlow.Application.Features.Roles.DTOs;

namespace StockFlow.UnitTests.Common;

/// <summary>Giới hạn độ dài ô chữ (500 / 255 ký tự) và cách nối ghi chú hệ thống không tràn cột.</summary>
public class TextLengthRulesTests
{
    private static List<string> Errors<T>(IValidator<T> validator, T command) =>
        validator.Validate(command).Errors.Select(e => e.ErrorMessage).ToList();

    private static string Text(int length) => new('ệ', length);

    [Fact(DisplayName = "AppendNote – tổng vừa 500 ký tự: giữ nguyên cả hai phần")]
    public void AppendNote_Fits_KeepsBoth()
    {
        Assert.Equal("cũ | mới", TextLengthRules.AppendNote("cũ", "mới"));
        Assert.Equal("mới", TextLengthRules.AppendNote("  ", "mới"));
    }

    [Fact(DisplayName = "AppendNote – ghi chú cũ 500 ký tự: cắt ghi chú cũ, giữ đủ phần mới, tổng đúng 500")]
    public void AppendNote_TooLong_TrimsOldPart()
    {
        var result = TextLengthRules.AppendNote(Text(500), "[Lý do hủy]: nhầm kho");
        Assert.Equal(500, result.Length);
        Assert.EndsWith(" | [Lý do hủy]: nhầm kho", result);
    }

    [Fact(DisplayName = "CreateCustomerValidator – địa chỉ 255 hợp lệ, 256 bị từ chối")]
    public void Customer_Address()
    {
        var validator = new CreateCustomerCommandValidator();
        List<string> Run(string? address) => Errors(validator, new CreateCustomerCommand(
            new CreateCustomerRequest { Name = "Khách A", Phone = "0912345678", Address = address }));
        Assert.Empty(Run(Text(255)));
        Assert.Contains("Địa chỉ tối đa 255 ký tự.", Run(Text(256)));
    }

    [Fact(DisplayName = "CreateRoleValidator – mô tả cộng thẻ [CODE:…] không vượt 255 ký tự")]
    public void Role_Description_CountsCodeTag()
    {
        var max = 255 - CreateRoleCommandHandler.CodeTag("ROLE_A").Length;
        List<string> Run(int length) => Errors(new CreateRoleCommandValidator(),
            new CreateRoleCommand(new CreateRoleRequest(Name: "Vai trò A", Code: "ROLE_A", Description: Text(length), Rank: null)));
        Assert.Empty(Run(max));
        Assert.Contains($"Mô tả vai trò tối đa {max} ký tự.", Run(max + 1));
    }
}
