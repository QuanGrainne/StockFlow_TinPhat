using Xunit;
using FluentValidation;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Orders.Commands;
using StockFlow.Application.Features.Orders.DTOs;
using StockFlow.Application.Features.Production.Commands;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Roles.Commands;
using StockFlow.Application.Features.Roles.DTOs;
using StockFlow.Application.Features.Stocktakes.Commands;
using StockFlow.Application.Features.Stocktakes.DTOs;
using StockFlow.Application.Features.Transfers.Commands;
using StockFlow.Application.Features.Transfers.DTOs;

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

    [Theory(DisplayName = "CreateTransferValidator – ghi chú phiếu và ghi chú dòng: 500 hợp lệ, 501 bị từ chối")]
    [InlineData(500, true)]
    [InlineData(501, false)]
    public void Transfer_Notes(int length, bool valid)
    {
        var header = new CreateTransferCommand(new CreateTransferRequest { Notes = $"  {Text(length)}  " }, 1);
        var line = new CreateTransferCommand(new CreateTransferRequest { Items = { new CreateTransferItemRequest { Notes = Text(length) } } }, 1);
        var validator = new CreateTransferCommandValidator();
        Assert.Equal(valid, !Errors(validator, header).Contains("Ghi chú tối đa 500 ký tự."));
        Assert.Equal(valid, !Errors(validator, line).Contains("Ghi chú dòng hàng tối đa 500 ký tự."));
    }

    [Fact(DisplayName = "CancelTransferValidator – lý do hủy dài nhất kèm nhãn vẫn vừa cột 500")]
    public void CancelTransfer_Reason_LeavesRoomForLabel()
    {
        var max = 500 - CancelTransferCommandHandler.ReasonLabel.Length;
        var validator = new CancelTransferCommandValidator();
        Assert.Empty(Errors(validator, new CancelTransferCommand(1, Text(max), 1)));
        Assert.Contains($"Lý do hủy tối đa {max} ký tự.", Errors(validator, new CancelTransferCommand(1, Text(max + 1), 1)));
    }

    [Fact(DisplayName = "CreateStocktakeValidator – ghi chú 501 ký tự bị từ chối")]
    public void Stocktake_Notes() =>
        Assert.Contains("Ghi chú tối đa 500 ký tự.",
            Errors(new CreateStocktakeCommandValidator(), new CreateStocktakeCommand(new SaveStocktakeRequest { Notes = Text(501) })));

    [Fact(DisplayName = "CreateCustomerValidator – địa chỉ 255 hợp lệ, 256 bị từ chối; ghi chú 501 bị từ chối")]
    public void Customer_AddressAndNotes()
    {
        var validator = new CreateCustomerCommandValidator();
        List<string> Run(string? address, string? notes) => Errors(validator, new CreateCustomerCommand(
            new CreateCustomerRequest { Name = "Khách A", Phone = "0912345678", Address = address, Notes = notes }));
        Assert.Empty(Run(Text(255), Text(500)));
        Assert.Contains("Địa chỉ tối đa 255 ký tự.", Run(Text(256), null));
        Assert.Contains("Ghi chú tối đa 500 ký tự.", Run(null, Text(501)));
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

    [Fact(DisplayName = "CreatePosOrderValidator – ghi chú chừa chỗ cho thẻ [REQ:…]: vừa khít 500 hợp lệ, dư 1 bị từ chối")]
    public void PosOrder_Notes_LeaveRoomForRequestTag()
    {
        const string requestId = "tab-1-2-50000";
        var max = 500 - $" [REQ:{requestId}]".Length;
        List<string> Run(int length) => Errors(new CreatePosOrderCommandValidator(),
            new CreatePosOrderCommand(new CreatePosOrderRequest { Notes = Text(length), ClientRequestId = requestId }));
        Assert.DoesNotContain(Run(max), e => e.StartsWith("Ghi chú đơn"));
        Assert.Contains(Run(max + 1), e => e.StartsWith("Ghi chú đơn") && e.EndsWith($"tối đa {max} ký tự."));
        Assert.Equal(500, CreatePosOrderCommandHandler.ComposeNotes(Text(max), requestId).Length);
    }

    [Theory(DisplayName = "ApproveProductionOrderValidator – ghi chú 500 hợp lệ; 501 hoặc 500 kèm vị trí bị từ chối")]
    [InlineData(500, null, true)]
    [InlineData(501, null, false)]
    [InlineData(500, "Kệ A", false)]
    public void ApproveProduction_Notes(int length, string? location, bool valid)
    {
        var errors = Errors(new ApproveProductionOrderCommandValidator(),
            new ApproveProductionOrderCommand(1, new ApproveProductionOrderRequest(3, null, null, null, Text(length), null, new(), LocationName: location)));
        Assert.Equal(valid, !errors.Any(e => e.StartsWith("Ghi chú tối đa 500")));
    }
}
