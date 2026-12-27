using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Application.Features.PurchaseOrders.Helpers;
using StockFlow.Application.Features.PurchaseReturns.Helpers;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Application.Features.Suppliers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Purchases.Commands;

public record UpdatePurchaseCommand(int Id, UpdatePurchaseRequest Request) : IRequest<Result<PurchaseDetailDto>>, IRetryOnConcurrencyConflict;

public class UpdatePurchaseCommandValidator : AbstractValidator<UpdatePurchaseCommand>
{
    public UpdatePurchaseCommandValidator()
    {
        RuleFor(x => x.Request.Notes)
            .Must(n => string.IsNullOrEmpty(n) || n.Trim().Length <= CreatePurchaseCommandValidator.MaxNotesLength)
            .WithMessage($"Ghi chú không được vượt quá {CreatePurchaseCommandValidator.MaxNotesLength} ký tự.");

        RuleFor(x => x.Request.ExternalPoNumber)
            .Must(s => string.IsNullOrEmpty(s) || s.Trim().Length <= CreatePurchaseCommandValidator.MaxExternalPoLength)
            .WithMessage($"Mã đơn đặt hàng không được vượt quá {CreatePurchaseCommandValidator.MaxExternalPoLength} ký tự.");
    }
}

public class UpdatePurchaseCommandHandler : IRequestHandler<UpdatePurchaseCommand, Result<PurchaseDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;

    public UpdatePurchaseCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService)
    {
        _context = context;
        _currentUserService = currentUserService;
    }

    public async Task<Result<PurchaseDetailDto>> Handle(UpdatePurchaseCommand command, CancellationToken cancellationToken)
    {
        try
        {
            var req = command.Request;

            using var transaction = await _context.BeginTransactionAsync(cancellationToken);
            await _context.AcquireTransactionLockAsync($"goods-receipt:{command.Id}", cancellationToken);
            var receipt = await _context.TrxGoodsReceipts
                .Include(r => r.Warehouse)
                .Include(r => r.Partner)
                .Include(r => r.ReceivedByNavigation)
                .Include(r => r.DtlGoodsReceiptItems)
                    .ThenInclude(i => i.Product)
                        .ThenInclude(p => p.BaseUnit)
                .FirstOrDefaultAsync(r => r.GrId == command.Id, cancellationToken);

            if (receipt == null)
            {
                return Result.Failure<PurchaseDetailDto>($"Không tìm thấy phiếu nhập hàng #{command.Id}.");
            }

            // Cô lập dữ liệu kho: chỉ thao tác trên phiếu thuộc kho mình được phân quyền
            if (!await _currentUserService.HasWarehouseAccessAsync(receipt.WarehouseId, cancellationToken))
            {
                return Result.Failure<PurchaseDetailDto>("Bạn không có quyền truy cập phiếu nhập của kho này.");
            }

            var isCompleted = string.Equals(receipt.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase);
            if (!isCompleted && !string.Equals(receipt.Status, "DRAFT", StringComparison.OrdinalIgnoreCase))
            {
                return Result.Failure<PurchaseDetailDto>("Phiếu nhập đã hủy, không thể chỉnh sửa.");
            }
            // Phiếu nhập đã có phiếu trả hàng nhập → không sửa được (dòng hàng đang được phiếu trả tham chiếu)
            var returnCodes = await PurchaseReturnLogic.ActiveReturnCodesAsync(_context, receipt.GrId, cancellationToken);
            if (returnCodes.Count > 0)
            {
                return Result.Failure<PurchaseDetailDto>(
                    $"Phiếu nhập đã có phiếu trả hàng nhập {string.Join(", ", returnCodes)}. Vui lòng hủy phiếu trả hàng trước khi sửa.");
            }

            if (isCompleted && req.PartnerId != receipt.PartnerId)
            {
                return Result.Failure<PurchaseDetailDto>("Không thể đổi nhà cung cấp của phiếu đã nhập hàng. Vui lòng hủy phiếu và lập phiếu mới.");
            }
            if (isCompleted && !_currentUserService.UserId.HasValue)
            {
                return Result.Failure<PurchaseDetailDto>("Không xác định được người dùng đăng nhập.");
            }

            if (req.Items == null || req.Items.Count == 0)
            {
                return Result.Failure<PurchaseDetailDto>("Phiếu nhập hàng phải có ít nhất 1 mặt hàng.");
            }

            if (await PurchaseValidation.LotsAsync(_context, req.Items, cancellationToken) is string lotError)
                return Result.Failure<PurchaseDetailDto>(lotError);

            foreach (var item in req.Items)
            {
                var qtyError = PurchaseItemMapper.ValidateQuantities(item);
                if (qtyError != null) return Result.Failure<PurchaseDetailDto>(qtyError);
                if (item.UnitPrice < 0)
                {
                    return Result.Failure<PurchaseDetailDto>($"Đơn giá nhập của sản phẩm ID #{item.ProductId} không được âm.");
                }
                var limitError = PurchasePricing.ValidateLineLimits(item.ProductId, item.Quantity, item.DefectQuantity, item.UnitPrice);
                if (limitError != null) return Result.Failure<PurchaseDetailDto>(limitError);
            }
            // Tổng tiền lớn: báo rõ giới hạn (cột tiền numeric(18,2))
            if (!MoneyLimits.TotalIsWithin(req.Items.Select(i => (i.Quantity, i.UnitPrice))))
            {
                return Result.Failure<PurchaseDetailDto>(MoneyLimits.TotalTooLargeMessage("phiếu nhập hàng"));
            }

            var partner = await _context.MstBusinessPartners
                .FirstOrDefaultAsync(p => p.PartnerId == req.PartnerId, cancellationToken);
            if (partner == null)
            {
                return Result.Failure<PurchaseDetailDto>($"Không tìm thấy nhà cung cấp ID #{req.PartnerId}.");
            }
            // Chỉ nhập hàng từ nhà cung cấp (SUPPLIER / BOTH), không nhận khách hàng (ISS-01)
            if (!partner.IsSupplier())
            {
                return Result.Failure<PurchaseDetailDto>("Đối tác được chọn không phải nhà cung cấp.");
            }

            // Gồm cả sản phẩm của dòng cũ (để đảo nhập kho khi sửa phiếu đã nhập)
            var productIds = req.Items.Select(i => i.ProductId)
                .Concat(receipt.DtlGoodsReceiptItems.Select(i => i.ProductId))
                .Distinct().ToList();
            var products = await _context.MstProducts
                .Include(p => p.BaseUnit)
                .Where(p => productIds.Contains(p.ProductId))
                .ToDictionaryAsync(p => p.ProductId, cancellationToken);

            if (req.Items.Select(i => i.ProductId).Distinct().Any(id => !products.ContainsKey(id)))
            {
                return Result.Failure<PurchaseDetailDto>("Một số sản phẩm trong danh sách không tồn tại trong danh mục.");
            }

            if (PurchaseValidation.Active(receipt.Warehouse, partner,
                req.Items.Select(i => products[i.ProductId])) is string activeError)
                return Result.Failure<PurchaseDetailDto>(activeError);
            var receivedAt = req.ReceivedDate.HasValue ? VietnamTime.From(req.ReceivedDate) : receipt.ReceivedDate;
            if (VietnamTime.IsFuture(receivedAt))
                return Result.Failure<PurchaseDetailDto>("Thời gian nhập hàng không được ở tương lai.");

            // Phiếu nhập theo phiếu đặt: không thêm hàng / đổi giá / nhận vượt SL còn phải nhập (sửa phiếu đặt trước)
            if (receipt.PurchaseOrderId.HasValue)
            {
                await _context.AcquireTransactionLockAsync($"purchase-order:{receipt.PurchaseOrderId.Value}", cancellationToken);
                var orderedAt = await _context.TrxPurchaseOrders.Where(o => o.PoId == receipt.PurchaseOrderId.Value)
                    .Select(o => o.OrderDate).FirstOrDefaultAsync(cancellationToken);
                if (VietnamTime.Before(receivedAt, orderedAt))
                    return Result.Failure<PurchaseDetailDto>("Thời gian nhập không được trước lúc đặt hàng.");
                var poLineError = await PurchaseOrderHelper.ValidateReceiptLinesAsync(
                    _context, receipt.PurchaseOrderId.Value, receipt.ExternalPoNumber,
                    req.Items.Select(i => new ReceiptLineCheck(i.ProductId, i.Quantity, i.DefectQuantity, i.UnitPrice, i.DiscountPercent)).ToList(),
                    excludeGrId: receipt.GrId, currentLines: receipt.DtlGoodsReceiptItems.ToList(), cancellationToken);
                if (poLineError != null)
                {
                    return Result.Failure<PurchaseDetailDto>(poLineError);
                }
            }

            // Cập nhật thông tin phiếu
            receipt.PartnerId = partner.PartnerId;
            // Phiếu nhập theo phiếu đặt: luôn giữ mã phiếu đặt (không cho sửa / xoá liên kết)
            if (!receipt.PurchaseOrderId.HasValue)
            {
                receipt.ExternalPoNumber = req.ExternalPoNumber?.Trim();
            }
            receipt.ReceivedDate = receivedAt;
            receipt.Notes = req.Notes?.Trim();

            // Phiếu đã nhập: đảo nhập kho theo các dòng cũ trước khi thay bằng dòng mới
            var oldItems = receipt.DtlGoodsReceiptItems.ToList();
            var oldNetTotal = PurchaseItemMapper.NetTotal(oldItems);
            if (isCompleted)
            {
                foreach (var old in oldItems)
                {
                    await PurchaseStockOps.ReverseInboundAsync(
                        _context, receipt, old, products, "INBOUND_RECEIPT_EDIT_OUT", _currentUserService.UserId!.Value, cancellationToken);
                }
            }

            // Xóa các chi tiết cũ và tạo mới danh sách chi tiết
            _context.DtlGoodsReceiptItems.RemoveRange(oldItems);

            var pricing = PurchasePricing.Compute(req.Items, req.DiscountAmount);
            if (PurchaseValidation.Discount(req.DiscountAmount, pricing.GoodsTotal) is string discountError)
                return Result.Failure<PurchaseDetailDto>(discountError);
            var totalLimitError = PurchasePricing.ValidateTotalAmount(pricing.GoodsTotal, pricing.NetTotal);
            if (totalLimitError != null)
            {
                if (transaction != null) await transaction.RollbackAsync(cancellationToken);
                return Result.Failure<PurchaseDetailDto>(totalLimitError);
            }
            receipt.DiscountAmount = pricing.DiscountApplied;
            var newItems = new List<DtlGoodsReceiptItem>();
            // SL đặt từng mặt hàng nếu phiếu nhập theo phiếu đặt → ghi vào ordered_qty
            var orderedByProduct = await PurchaseOrderHelper.OrderedQtyByProductAsync(_context, receipt.PurchaseOrderId, cancellationToken);

            foreach (var line in pricing.Lines)
            {
                var dtl = PurchaseItemMapper.NewItem(line.Request, line.LandedCost,
                    receipt.PurchaseOrderId.HasValue ? orderedByProduct.GetValueOrDefault(line.Request.ProductId) : null);
                dtl.GrId = receipt.GrId;
                newItems.Add(dtl);
                _context.DtlGoodsReceiptItems.Add(dtl);
            }

            if (isCompleted)
            {
                // Nhập kho lại theo dòng mới + điều chỉnh công nợ NCC theo chênh lệch tổng tiền
                foreach (var dtl in newItems)
                {
                    await PurchaseStockOps.ApplyInboundAsync(
                        _context, receipt, dtl, products, "INBOUND_RECEIPT_EDIT_IN", _currentUserService.UserId!.Value, cancellationToken);
                }

                var newNetTotal = PurchaseItemMapper.NetTotal(newItems);
                var debtDelta = newNetTotal - oldNetTotal;
                var payableError = PurchasePricing.ValidatePayableIncrease(partner.CurrentPayable, debtDelta);
                if (payableError != null)
                {
                    if (transaction != null) await transaction.RollbackAsync(cancellationToken);
                    return Result.Failure<PurchaseDetailDto>(payableError);
                }
                partner.CurrentPayable = (partner.CurrentPayable ?? 0) + debtDelta;

                // Phiếu nhập theo phiếu đặt: tiền đã trả vượt tiền hàng mới → phần thừa quay về phiếu đặt làm tiền trả trước
                // (lần nhập sau tự trừ); tiền hàng tăng → trừ thêm tiền trả trước còn lại của phiếu đặt
                if (receipt.PurchaseOrderId.HasValue)
                {
                    await PurchaseOrderDeposit.RebalanceReceiptAsync(
                        _context, receipt.PurchaseOrderId.Value, receipt.GrId, newNetTotal, cancellationToken);
                }

                // Mặt hàng mới thêm vào phiếu đã nhập: ghi nhận NCC có bán mặt hàng đó (BUG-03)
                await ProductSupplierLinks.EnsureFromReceiptAsync(_context, partner.PartnerId,
                    newItems.Select(i => (i.ProductId, PurchaseStockOps.LinePrice(i))), cancellationToken);
            }

            await _context.SaveChangesAsync(cancellationToken);
            await PurchaseOrderHelper.RecalculateStatusAsync(_context, receipt.PurchaseOrderId, cancellationToken);
            if (isCompleted && receipt.PurchaseOrderId.HasValue)
            {
                // Phiếu đặt đã nhập đủ / đã đóng mà còn tiền trả trước: giữ làm khoản trả trước chung cho NCC
                var po = await _context.TrxPurchaseOrders.FirstOrDefaultAsync(p => p.PoId == receipt.PurchaseOrderId.Value, cancellationToken);
                if (po != null && po.Status != PurchaseOrderHelper.Ordered && po.Status != PurchaseOrderHelper.Partial
                    && await PurchaseOrderDeposit.ReleaseAsync(_context, po, keep: true, cancellationToken) > 0)
                {
                    await _context.SaveChangesAsync(cancellationToken);
                }
            }
            if (transaction != null) await transaction.CommitAsync(cancellationToken);

            var responseItems = newItems.Select(i =>
            {
                var p = products[i.ProductId];
                decimal qty = i.AcceptedQty ?? i.ReceivedQty ?? i.OrderedQty ?? 0;
                decimal price = i.UnitLandedCost ?? 0;
                return new PurchaseItemDto(
                    i.GrItemId,
                    i.ProductId,
                    p.ProductCode ?? $"SP{i.ProductId}",
                    p.ProductName ?? "Sản phẩm",
                    p.BaseUnit?.UnitName ?? "Cái",
                    qty,
                    price,
                    0,
                    qty * price,
                    i.LotId,
                    null
                );
            }).ToList();

            var totalAmount = PurchaseItemMapper.NetTotal(newItems);

            string receivedByName = receipt.ReceivedByNavigation?.FullName ??
                                    receipt.ReceivedByNavigation?.Username ??
                                    $"NV #{receipt.ReceivedBy}";

            var detail = new PurchaseDetailDto(
                receipt.GrId,
                receipt.GrCode ?? $"PN{receipt.GrId:D6}",
                receipt.ExternalPoNumber,
                receipt.WarehouseId,
                receipt.Warehouse?.WarehouseCode ?? $"K{receipt.WarehouseId}",
                receipt.Warehouse?.WarehouseName ?? $"Kho #{receipt.WarehouseId}",
                partner.PartnerId,
                partner.PartnerCode ?? $"NCC{partner.PartnerId}",
                partner.PartnerName ?? "Nhà cung cấp",
                partner.Phone,
                partner.Address,
                partner.CurrentPayable ?? 0,
                receipt.ReceivedDate,
                receipt.Status ?? "DRAFT",
                receipt.ReceivedBy,
                receivedByName,
                totalAmount,
                0,
                totalAmount,
                null,
                receipt.Notes,
                responseItems
            );

            return Result.Success(detail);
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not DbUpdateException)
        {
            return Result.Failure<PurchaseDetailDto>($"Lỗi khi cập nhật phiếu nhập: {ex.Message}");
        }
    }
}
