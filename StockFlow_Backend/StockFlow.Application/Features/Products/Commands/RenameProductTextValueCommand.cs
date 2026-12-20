using MediatR;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Products.Helpers;

namespace StockFlow.Application.Features.Products.Commands;

/// <summary>
/// Đổi tên một "Vị trí" / "Thương hiệu" (nút bút chì trong ô chọn ở form Hàng hóa): mọi hàng hóa đang dùng tên cũ
/// (không phân biệt hoa / thường) chuyển sang tên mới. Phiếu cũ đã lưu tên vị trí giữ nguyên vì là lịch sử.
/// </summary>
public record RenameProductTextValueCommand(ProductTextField Field, string OldName, string NewName) : IRequest<Result<int>>;

public class RenameProductTextValueCommandHandler : IRequestHandler<RenameProductTextValueCommand, Result<int>>
{
    private readonly IStockFlowDbContext _context;

    public RenameProductTextValueCommandHandler(IStockFlowDbContext context) => _context = context;

    public Task<Result<int>> Handle(RenameProductTextValueCommand command, CancellationToken ct) =>
        ProductTextValues.RenameAsync(_context, command.Field, command.OldName, command.NewName, ct);
}
