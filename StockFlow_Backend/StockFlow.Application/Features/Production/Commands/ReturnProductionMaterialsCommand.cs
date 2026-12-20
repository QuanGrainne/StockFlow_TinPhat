using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;

namespace StockFlow.Application.Features.Production.Commands;

/// <summary>
/// Nhập lại NVL thừa của lệnh sản xuất đã hoàn thành (kết thúc lệnh / hoàn thành mà NVL xuất dư) về kho đã xuất.
/// Thừa = Đã xuất − Đã dùng (theo SL đã sản xuất đạt + lỗi) − Đã nhập lại. Mỗi kho một phiếu nhập lại mã PN.
/// Nhập ít hơn số thừa (NVL hỏng / mất) bắt buộc lý do. Quyền kho BR-04, chặn kiểm kho BR-42 (MaterialReturnRules).
/// </summary>
public record ReturnProductionMaterialsCommand(int ProductionOrderId, ReturnProductionMaterialsRequest Request)
    : IRequest<Result<ProductionOrderDetailDto>>;

public class ReturnProductionMaterialsCommandHandler
    : IRequestHandler<ReturnProductionMaterialsCommand, Result<ProductionOrderDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;
    private readonly IInventoryLedger _ledger;

    public ReturnProductionMaterialsCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUser, IInventoryLedger ledger)
    {
        _context = context;
        _currentUser = currentUser;
        _ledger = ledger;
    }

    public async Task<Result<ProductionOrderDetailDto>> Handle(ReturnProductionMaterialsCommand command, CancellationToken ct)
    {
        if (_currentUser.UserId is not int userId)
            return Result.Failure<ProductionOrderDetailDto>("Không xác định được người dùng đăng nhập.");

        await using var tx = await _context.BeginTransactionAsync(ct);
        await _context.AcquireTransactionLockAsync(ProductionOrderRules.LockKey(command.ProductionOrderId), ct);
        var order = await _context.TrxProductionOrders.FirstOrDefaultAsync(o => o.ProductionOrderId == command.ProductionOrderId, ct);
        if (order == null) return Result.Failure<ProductionOrderDetailDto>(ProductionMessages.OrderNotFound);

        var lines = (command.Request.Items ?? new List<ReturnMaterialLineInput>())
            .Select(i => new MaterialReturnRules.ReturnLine(i.RequirementId, i.Quantity))
            .ToList();

        var created = await MaterialReturnRules.CreateReturnsAsync(
            _context, _ledger, _currentUser, order, lines, command.Request.Reason, userId, VietnamTime.Now, ct);
        if (!created.IsSuccess) return Result.Failure<ProductionOrderDetailDto>(created.Error!);
        await tx.CommitAsync(ct);

        var detail = await ProductionReader.OrderDetailAsync(_context, _currentUser, order.ProductionOrderId, null, ct);
        return Result.Success(detail!);
    }
}
