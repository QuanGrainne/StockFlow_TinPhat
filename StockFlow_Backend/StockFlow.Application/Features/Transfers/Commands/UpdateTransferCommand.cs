using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Transfers.DTOs;
using StockFlow.Application.Features.Transfers.Helpers;
using StockFlow.Application.Features.Transfers.Queries;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Transfers.Commands;

public record UpdateTransferCommand(
    int Id,
    UpdateTransferRequest Request,
    int UserId
) : IRequest<Result<TransferDetailDto>>;

public class UpdateTransferCommandHandler : IRequestHandler<UpdateTransferCommand, Result<TransferDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;

    public UpdateTransferCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService)
    {
        _context = context;
        _currentUserService = currentUserService;
    }

    public async Task<Result<TransferDetailDto>> Handle(UpdateTransferCommand command, CancellationToken cancellationToken)
    {
        await using var tx = await TransferHelper.BeginLockedAsync(_context, command.Id, cancellationToken);

        var req = command.Request;
        var transfer = await _context.TrxStockTransfers
            .Include(t => t.DtlStockTransferItems)
            .FirstOrDefaultAsync(t => t.StockTransferId == command.Id, cancellationToken);

        if (transfer == null)
        {
            return Result.Failure<TransferDetailDto>("Không tìm thấy phiếu chuyển hàng.");
        }

        // Cô lập dữ liệu kho (UC-33): sửa phiếu chuyển hàng của kho xuất này
        if (!await _currentUserService.HasWarehouseAccessAsync(transfer.SourceWarehouseId, cancellationToken))
        {
            return Result.Failure<TransferDetailDto>("Bạn không có quyền sửa phiếu chuyển hàng của kho xuất này.");
        }

        if (!transfer.CanEdit())
        {
            return Result.Failure<TransferDetailDto>($"Chỉ có thể sửa phiếu ở trạng thái 'Phiếu tạm'. Trạng thái hiện tại: {transfer.Status}.");
        }

        if (req.DestWarehouseId == transfer.SourceWarehouseId)
        {
            return Result.Failure<TransferDetailDto>("Chi nhánh nhận hàng phải khác chi nhánh chuyển đi.");
        }

        if (req.Items == null || req.Items.Count == 0)
        {
            return Result.Failure<TransferDetailDto>("Vui lòng chọn ít nhất 1 mặt hàng cần chuyển.");
        }

        var draftError = await TransferHelper.ValidateDraftAsync(_context, transfer.SourceWarehouseId,
            req.DestWarehouseId, req.Notes, req.Items, cancellationToken);
        if (draftError != null) return Result.Failure<TransferDetailDto>(draftError);

        if (req.Items.Any(it => it.TransferPrice < 0))
        {
            return Result.Failure<TransferDetailDto>("Giá chuyển không được âm.");
        }

        if (req.Items.Any(it => it.TransferPrice > MoneyValidationConstants.MaxUnitPrice))
        {
            return Result.Failure<TransferDetailDto>($"Giá chuyển không được vượt quá {MoneyValidationConstants.MaxUnitPrice:N0} đ.");
        }

        if (req.Items.Any(it => it.Quantity <= 0))
            return Result.Failure<TransferDetailDto>("Số lượng chuyển phải lớn hơn 0.");
        if (req.Items.Any(it => !StockQuantity.HasValidScale(it.Quantity)))
            return Result.Failure<TransferDetailDto>($"Số lượng chuyển có {StockQuantity.ScaleMessage}.");
        if (req.Items.Any(it => it.Quantity > MoneyValidationConstants.MaxQuantity))
        {
            return Result.Failure<TransferDetailDto>($"Số lượng chuyển không được vượt quá {MoneyValidationConstants.MaxQuantity:N0}.");
        }

        transfer.DestWarehouseId = req.DestWarehouseId;
        if (req.TransferDate.HasValue)
        {
            var transferDate = VietnamTime.From(req.TransferDate);
            if (VietnamTime.IsFuture(transferDate))
                return Result.Failure<TransferDetailDto>("Thời gian chuyển hàng không được ở tương lai.");
            transfer.TransferDate = transferDate;
        }
        transfer.Notes = req.Notes?.Trim();

        // Số lượng chuyển quá lớn (vô lý / tràn cột) → chặn trước khi xóa dòng cũ
        if (req.Items.Any(i => i.Quantity > QuantityLimits.MaxLineQuantity))
        {
            return Result.Failure<TransferDetailDto>($"Số lượng chuyển: {QuantityLimits.TooLargeMessage}");
        }

        // Xóa các mặt hàng cũ và thêm lại
        _context.DtlStockTransferItems.RemoveRange(transfer.DtlStockTransferItems);

        foreach (var it in req.Items)
        {
            if (it.Quantity <= 0) continue;
            var item = new DtlStockTransferItem
            {
                StockTransferId = transfer.StockTransferId,
                ProductId = it.ProductId,
                Quantity = it.Quantity,
                IssuedQuantity = 0,
                ReceivedQuantity = null,
                // Giá chuyển chỉ để theo dõi giá trị luân chuyển, không ảnh hưởng giá vốn
                TransferPrice = it.TransferPrice,
                Notes = string.IsNullOrWhiteSpace(it.Notes) ? null : it.Notes.Trim(),
            };
            await _context.DtlStockTransferItems.AddAsync(item, cancellationToken);
        }

        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);

        return await new GetTransferByIdQueryHandler(_context).Handle(new GetTransferByIdQuery(transfer.StockTransferId), cancellationToken);
    }
}
