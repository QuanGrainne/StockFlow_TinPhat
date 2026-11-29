using MediatR;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;

namespace StockFlow.Application.Features.Production.Queries;

/// <summary>Chi tiết phiếu nhập lại NVL thừa (mã PN) – mở từ màn Nhập hàng hoặc từ lệnh sản xuất. Kiểm quyền kho (BR-04).</summary>
public record GetProductionReturnByIdQuery(int StockIssueId) : IRequest<Result<ProductionReturnDetailDto>>;

public class GetProductionReturnByIdQueryHandler : IRequestHandler<GetProductionReturnByIdQuery, Result<ProductionReturnDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public GetProductionReturnByIdQueryHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    public async Task<Result<ProductionReturnDetailDto>> Handle(GetProductionReturnByIdQuery query, CancellationToken ct)
    {
        var detail = await ProductionReturnReader.DetailAsync(_context, query.StockIssueId, ct);
        if (detail == null) return Result.Failure<ProductionReturnDetailDto>("Không tìm thấy phiếu nhập lại nguyên vật liệu.");
        if (!await _currentUser.HasWarehouseAccessAsync(detail.WarehouseId, ct))
            return Result.Failure<ProductionReturnDetailDto>(ProductionMessages.NoWarehouseAccess);
        return Result.Success(detail);
    }
}
