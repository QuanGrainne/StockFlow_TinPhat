using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;

namespace StockFlow.Application.Features.Production.Queries;

/// <summary>
/// NVL thừa của lệnh sản xuất (để điền sẵn hộp thoại "Nhập lại NVL thừa"): Đã xuất, Đã dùng (theo SL đã sản xuất đạt + lỗi),
/// Đã nhập lại, Thừa và kho sẽ nhập lại. Chỉ các NVL còn thừa.
/// </summary>
public record GetMaterialLeftoversQuery(int ProductionOrderId) : IRequest<Result<List<MaterialLeftoverDto>>>;

public class GetMaterialLeftoversQueryHandler : IRequestHandler<GetMaterialLeftoversQuery, Result<List<MaterialLeftoverDto>>>
{
    private readonly IStockFlowDbContext _context;

    public GetMaterialLeftoversQueryHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<MaterialLeftoverDto>>> Handle(GetMaterialLeftoversQuery query, CancellationToken ct)
    {
        var exists = await _context.TrxProductionOrders.AnyAsync(o => o.ProductionOrderId == query.ProductionOrderId, ct);
        if (!exists) return Result.Failure<List<MaterialLeftoverDto>>(ProductionMessages.OrderNotFound);

        var leftovers = (await MaterialReturnRules.LeftoversAsync(_context, new[] { query.ProductionOrderId }, ct))[query.ProductionOrderId];
        var result = leftovers
            .Where(l => l.LeftoverQty > 0)
            .Select(l => new MaterialLeftoverDto(
                l.RequirementId, l.MaterialId, l.Code, l.Name, l.Unit, l.FinishedProductCode,
                l.Issued, l.Consumed, l.Returned, l.LeftoverQty,
                string.Join(", ", l.Sources.Select(s => s.WarehouseName).Distinct())))
            .ToList();
        return Result.Success(result);
    }
}
