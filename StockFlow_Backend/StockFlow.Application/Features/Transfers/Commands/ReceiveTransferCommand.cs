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

public record ReceiveTransferCommand(
    int Id,
    ReceiveTransferRequest Request,
    int UserId
) : IRequest<Result<TransferDetailDto>>, IRetryOnConcurrencyConflict;

public class ReceiveTransferCommandHandler : IRequestHandler<ReceiveTransferCommand, Result<TransferDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;

    public ReceiveTransferCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService)
    {
        _context = context;
        _currentUserService = currentUserService;
    }

    public async Task<Result<TransferDetailDto>> Handle(ReceiveTransferCommand command, CancellationToken cancellationToken)
    {
        await using var tx = await TransferHelper.BeginLockedAsync(_context, command.Id, cancellationToken);

        var transfer = await _context.TrxStockTransfers
            .Include(t => t.DtlStockTransferItems)
            .FirstOrDefaultAsync(t => t.StockTransferId == command.Id, cancellationToken);

        if (transfer == null)
        {
            return Result.Failure<TransferDetailDto>("Không tìm thấy phiếu chuyển hàng.");
        }

        // Cô lập dữ liệu kho (UC-33): xác nhận nhận hàng cho kho nhận này
        if (!await _currentUserService.HasWarehouseAccessAsync(transfer.DestWarehouseId, cancellationToken))
        {
            return Result.Failure<TransferDetailDto>("Bạn không có quyền xác nhận nhận hàng cho kho nhận này.");
        }

        if (!transfer.CanReceive())
        {
            return Result.Failure<TransferDetailDto>($"Chỉ phiếu ở trạng thái 'Đang chuyển' mới có thể nhận hàng. Trạng thái hiện tại: {transfer.Status}.");
        }

        var lines = command.Request.Items;
        if (lines == null || lines.Count == 0 || lines.Count != transfer.DtlStockTransferItems.Count)
            return Result.Failure<TransferDetailDto>("Vui lòng gửi đủ từng dòng hàng nhận, kể cả dòng nhận 0.");
        if (lines.Any(i => i == null || i.TransferItemId is not > 0) ||
            lines.Select(i => i.TransferItemId).Distinct().Count() != lines.Count)
            return Result.Failure<TransferDetailDto>("Mã dòng hàng nhận bị thiếu hoặc trùng.");
        if (command.Request.Notes?.Trim().Length > 500 || lines.Any(i => i.Notes?.Trim().Length > 500))
            return Result.Failure<TransferDetailDto>("Ghi chú nhận và từng dòng hàng tối đa 500 ký tự.");
        var byId = lines.ToDictionary(i => i.TransferItemId!.Value);
        if (!await _context.MstWarehouses.AnyAsync(w => w.WarehouseId == transfer.DestWarehouseId && w.IsActive != false, cancellationToken))
            return Result.Failure<TransferDetailDto>("Kho nhận không tồn tại hoặc đã ngừng hoạt động.");

        var productIds = transfer.DtlStockTransferItems.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts
            .Where(p => productIds.Contains(p.ProductId))
            .ToDictionaryAsync(p => p.ProductId, cancellationToken);

        // 1. Kiểm tra số lượng nhận: không âm, không lớn hơn số lượng chuyển (24/11/2026), và đánh dấu nhận thiếu
        bool hasDiscrepancy = false;
        foreach (var item in transfer.DtlStockTransferItems)
        {
            if (!byId.TryGetValue(item.TransferItemId, out var reqItem) || reqItem.ProductId != item.ProductId ||
                !products.TryGetValue(item.ProductId, out var product))
                return Result.Failure<TransferDetailDto>("Dòng hàng nhận không khớp với phiếu chuyển.");

            var sent = item.Quantity ?? 0;
            var actualReceived = reqItem.ReceivedQuantity;
            var label = $"{product.ProductCode} - {product.ProductName}";
            if (!StockQuantity.HasValidScale(actualReceived))
                return Result.Failure<TransferDetailDto>($"Hàng {label}: số lượng nhận có {StockQuantity.ScaleMessage}.");
            if (actualReceived < 0)
                return Result.Failure<TransferDetailDto>($"Hàng {label}: số lượng nhận không được âm.");
            if (actualReceived > MoneyValidationConstants.MaxQuantity)
                return Result.Failure<TransferDetailDto>($"Hàng {label}: số lượng nhận vượt giới hạn cho phép.");
            if (actualReceived > sent)
                return Result.Failure<TransferDetailDto>($"Hàng {label}: số lượng nhận ({actualReceived:0.###}) không được lớn hơn số lượng chuyển ({sent:0.###}).");
            if (actualReceived < sent)
            {
                hasDiscrepancy = true;
            }
        }

        // Bắt buộc nhập ghi chú khi phát hiện nhận thiếu hàng
        // Ghi chú nhận: lấy ghi chú gửi kèm lúc nhận, nếu không có thì dùng ghi chú nhận đã lưu trước (lúc đang chuyển)
        if (hasDiscrepancy && string.IsNullOrWhiteSpace(command.Request.Notes) && string.IsNullOrWhiteSpace(transfer.ReceiveNotes))
        {
            return Result.Failure<TransferDetailDto>("Phát hiện nhận thiếu hàng! Bắt buộc phải nhập ghi chú lý do thiếu hàng trước khi xác nhận Nhận hàng.");
        }

        var receivedDate = TransferHelper.GetVietnamTime(command.Request.ReceivedDate);
        if (VietnamTime.IsFuture(receivedDate))
            return Result.Failure<TransferDetailDto>("Thời gian nhận hàng không được ở tương lai.");

        // Kiểm tra logic thời gian nhận hàng > thời gian chuyển hàng
        if (transfer.TransferDate.HasValue && receivedDate <= transfer.TransferDate.Value)
        {
            return Result.Failure<TransferDetailDto>(
                $"Thời gian nhận hàng ({receivedDate:dd/MM/yyyy HH:mm}) phải lớn hơn thời gian chuyển hàng ({transfer.TransferDate.Value:dd/MM/yyyy HH:mm})."
            );
        }

        // 2. CHỈ cộng đúng SL_Nhận vào kho nhận, theo giá vốn lúc xuất → giá vốn kho nhận tính lại bình quân
        foreach (var item in transfer.DtlStockTransferItems)
        {
            var reqItem = byId[item.TransferItemId];
            var actualReceived = reqItem.ReceivedQuantity;
            item.ReceivedQuantity = actualReceived;
            item.ReceiveNotes = string.IsNullOrWhiteSpace(reqItem.Notes) ? null : reqItem.Notes.Trim();

            var product = products[item.ProductId];
            var unitCost = item.UnitCost
                ?? (await TransferStockOps.WarehouseStockAsync(_context, transfer.SourceWarehouseId, product, cancellationToken)).UnitCost;
            if (unitCost > MoneyValidationConstants.MaxUnitPrice)
            {
                return Result.Failure<TransferDetailDto>(
                    $"Giá vốn của hàng {product.ProductCode} vượt quá giới hạn tối đa cho phép ({MoneyValidationConstants.MaxUnitPrice:N0} đ).");
            }
            item.UnitCost = unitCost;

            await TransferStockOps.InboundAsync(
                _context, transfer.DestWarehouseId, product, actualReceived, unitCost,
                "TRANSFER_IN", transfer.StockTransferId, command.UserId, cancellationToken);
        }

        transfer.MarkReceived();
        transfer.ReceivedDate = receivedDate;
        // Ghi chú nhận lưu riêng (không nối vào ghi chú chuyển như trước)
        if (!string.IsNullOrWhiteSpace(command.Request.Notes))
        {
            transfer.ReceiveNotes = command.Request.Notes.Trim();
        }

        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);

        return await new GetTransferByIdQueryHandler(_context).Handle(new GetTransferByIdQuery(transfer.StockTransferId), cancellationToken);
    }
}
