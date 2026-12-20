using MediatR;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Products.Helpers;

namespace StockFlow.Application.Features.Products.Commands;

/// <summary>
/// Xóa một "Vị trí" / "Thương hiệu": để trống ô đó ở mọi hàng hóa đang dùng tên này (không phân biệt hoa / thường).
/// Không xóa hàng hóa, không đổi tồn kho.
/// </summary>
public record DeleteProductTextValueCommand(ProductTextField Field, string Name) : IRequest<Result<int>>;

public class DeleteProductTextValueCommandHandler : IRequestHandler<DeleteProductTextValueCommand, Result<int>>
{
    private readonly IStockFlowDbContext _context;

    public DeleteProductTextValueCommandHandler(IStockFlowDbContext context) => _context = context;

    public Task<Result<int>> Handle(DeleteProductTextValueCommand command, CancellationToken ct) =>
        ProductTextValues.DeleteAsync(_context, command.Field, command.Name, ct);
}
