using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Application.Features.PurchaseOrders.Helpers;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Application.Features.Suppliers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Purchases.Commands;

public record CompletePurchaseCommand(int Id, CompletePurchaseRequest Request) : IRequest<Result<PurchaseDetailDto>>, IRetryOnConcurrencyConflict;

public class CompletePurchaseCommandHandler : IRequestHandler<CompletePurchaseCommand, Result<PurchaseDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;
    private readonly IInventoryLedger _inventoryLedger;

    public CompletePurchaseCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService, IInventoryLedger inventoryLedger)
    {
        _context = context;
        _currentUserService = currentUserService;
        _inventoryLedger = inventoryLedger;
    }

    public async Task<Result<PurchaseDetailDto>> Handle(CompletePurchaseCommand command, CancellationToken cancellationToken)
    {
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

        if (string.Equals(receipt.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure<PurchaseDetailDto>("Phiếu nhập hàng này đã ở trạng thái Hoàn thành trước đó.");
        }

        if (string.Equals(receipt.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure<PurchaseDetailDto>("Phiếu nhập hàng này đã bị hủy, không thể hoàn thành.");
        }

        if (!string.Equals(receipt.Status, "DRAFT", StringComparison.OrdinalIgnoreCase))
            return Result.Failure<PurchaseDetailDto>("Chỉ được hoàn thành phiếu nhập tạm.");
        if (PurchaseValidation.Payment(command.Request.PaidAmount, command.Request.PaymentMethod) is string paymentError)
            return Result.Failure<PurchaseDetailDto>(paymentError);
        if (receipt.Partner == null)
            return Result.Failure<PurchaseDetailDto>("Không tìm thấy nhà cung cấp.");
        if (PurchaseValidation.Active(receipt.Warehouse, receipt.Partner,
            receipt.DtlGoodsReceiptItems.Select(i => i.Product)) is string activeError)
            return Result.Failure<PurchaseDetailDto>(activeError);
        var lines = receipt.DtlGoodsReceiptItems.Select(i => new CreatePurchaseItemRequest(
            i.ProductId, PurchaseStockOps.Quantity(i), i.UnitPrice ?? 0, i.DiscountPercent ?? 0,
            LotId: i.LotId, DefectQuantity: i.DefectiveQty ?? 0)).ToList();
        foreach (var line in lines)
            if (PurchaseItemMapper.ValidateQuantities(line) is string quantityError)
                return Result.Failure<PurchaseDetailDto>(quantityError);
        if (await PurchaseValidation.LotsAsync(_context, lines, cancellationToken) is string lotError)
            return Result.Failure<PurchaseDetailDto>(lotError);
        if (receipt.DtlGoodsReceiptItems.Count == 0)
        {
            return Result.Failure<PurchaseDetailDto>("Phiếu nhập hàng không có mặt hàng nào để nhập kho.");
        }

        // Cô lập dữ liệu kho: chỉ hoàn thành phiếu nhập của kho mình được phân quyền
        if (!await _currentUserService.HasWarehouseAccessAsync(receipt.WarehouseId, cancellationToken))
        {
            return Result.Failure<PurchaseDetailDto>("Bạn không có quyền nhập hàng vào kho này.");
        }

        if (!_currentUserService.UserId.HasValue)
        {
            return Result.Failure<PurchaseDetailDto>("Không xác định được người dùng đăng nhập.");
        }
        int currentUserId = _currentUserService.UserId.Value;

        // Phiếu tạm theo phiếu đặt: trong lúc chờ, phiếu nhập khác có thể đã nhập phần còn lại → kiểm lại SL giao
        // (giá / mặt hàng đã kiểm lúc lưu phiếu tạm nên không kiểm lại)
        if (receipt.PurchaseOrderId.HasValue)
        {
            await _context.AcquireTransactionLockAsync($"purchase-order:{receipt.PurchaseOrderId.Value}", cancellationToken);
            var po = await _context.TrxPurchaseOrders.AsNoTracking()
                .FirstOrDefaultAsync(o => o.PoId == receipt.PurchaseOrderId.Value, cancellationToken);
            if (po == null || po.Status is not (PurchaseOrderHelper.Ordered or PurchaseOrderHelper.Partial))
                return Result.Failure<PurchaseDetailDto>("Phiếu đặt không còn ở trạng thái chờ nhập hàng.");
            var orderedAt = po.OrderDate;
            if (VietnamTime.Before(VietnamTime.Now, orderedAt))
                return Result.Failure<PurchaseDetailDto>("Thời gian nhập không được trước lúc đặt hàng.");
            var poLineError = await PurchaseOrderHelper.ValidateReceiptLinesAsync(
                _context, receipt.PurchaseOrderId.Value, receipt.ExternalPoNumber,
                receipt.DtlGoodsReceiptItems.Select(i => new ReceiptLineCheck(i.ProductId, PurchaseStockOps.Quantity(i), i.DefectiveQty ?? 0)).ToList(),
                excludeGrId: receipt.GrId, currentLines: receipt.DtlGoodsReceiptItems.ToList(), cancellationToken);
            if (poLineError != null)
            {
                return Result.Failure<PurchaseDetailDto>(poLineError);
            }
        }

        int warehouseId = receipt.WarehouseId;
        // Thời điểm xác nhận nhập kho theo giờ Việt Nam
        DateTime receivedDate = VietnamTime.Now;

        try
        {
            decimal totalAmount = 0;

            // Sản phẩm của phiếu (đã Include, EF theo dõi) để sổ tồn kho cập nhật giá vốn chung MstProduct.MovingAverageCost
            var products = receipt.DtlGoodsReceiptItems
                .Where(i => i.Product != null)
                .GroupBy(i => i.ProductId)
                .ToDictionary(g => g.Key, g => g.First().Product);

            // 1. Cập nhật tồn kho, tính giá vốn và ghi thẻ kho cho từng mặt hàng
            foreach (var item in receipt.DtlGoodsReceiptItems)
            {
                decimal incomingQty = item.AcceptedQty ?? item.ReceivedQty ?? item.OrderedQty ?? 0;
                decimal unitPrice = item.UnitLandedCost ?? 0;
                totalAmount += incomingQty * unitPrice;
                // Dòng toàn hàng lỗi (SL đạt = 0): không vào kho, không ghi thẻ kho
                if (incomingQty <= 0) continue;

                // Cộng tồn, tính giá vốn BQ gia quyền (cập nhật giá vốn chung MstProduct) và ghi thẻ kho
                // qua sổ tồn kho dùng chung
                await _inventoryLedger.InboundAsync(
                    new StockKey(warehouseId, item.ProductId, item.LocationId, item.LotId),
                    incomingQty, unitPrice, products,
                    new StockRef("INBOUND_RECEIPT", "GOODS_RECEIPT", receipt.GrId, currentUserId),
                    cancellationToken,
                    transactionPrice: PurchaseStockOps.LinePrice(item), // Giá GD = giá nhập trên phiếu (sau giảm giá dòng)
                    transactionDate: receivedDate);
            }

            totalAmount = SupplierDebtCalculator.RoundReceiptTotal(totalAmount);
            // 2. Xử lý thanh toán & Công nợ
            var totalLimitError = PurchasePricing.ValidateTotalAmount(totalAmount, totalAmount);
            if (totalLimitError != null)
            {
                if (transaction != null) await transaction.RollbackAsync(cancellationToken);
                return Result.Failure<PurchaseDetailDto>(totalLimitError);
            }

            // Tiền đã trả trước NCC theo phiếu đặt trừ vào phiếu nhập trước, tiền trả thêm lúc nhập tính sau
            // Tiền trả thừa ở phiếu nhập khác cùng phiếu đặt (VD phiếu đã sửa giảm SL) gom về phiếu đặt trước khi trừ
            if (receipt.PurchaseOrderId.HasValue)
                await PurchaseOrderDeposit.ReclaimExcessAsync(_context, receipt.PurchaseOrderId.Value, receipt.GrId, cancellationToken);
            decimal depositApplied = receipt.PurchaseOrderId.HasValue
                ? await PurchaseOrderDeposit.ApplyToReceiptAsync(_context, receipt.PurchaseOrderId.Value, receipt.GrId, totalAmount, cancellationToken)
                : 0;
            decimal paidNow = Math.Min(command.Request.PaidAmount, totalAmount - depositApplied);
            decimal paidAmount = depositApplied + paidNow;
            decimal debtAmount = Math.Max(0, totalAmount - paidAmount);

            if (paidNow > 0)
            {
                var finTx = new TrxFinancialTransaction
                {
                    PartnerId = receipt.PartnerId,
                    TxType = "SUPPLIER_PAYMENT",
                    Amount = paidNow,
                    PaymentMethod = string.IsNullOrWhiteSpace(command.Request.PaymentMethod) ? "CASH" : command.Request.PaymentMethod.Trim().ToUpperInvariant(),
                    ReferenceType = "GOODS_RECEIPT",
                    ReferenceId = receipt.GrId,
                    TransactionDate = receivedDate,
                    CreatedBy = currentUserId,
                    Status = "COMPLETED",
                    Description = $"Thanh toán tiền hàng phiếu nhập {receipt.GrCode}"
                };
                _context.TrxFinancialTransactions.Add(finTx);
            }

            // Phần trả trước đã trừ công nợ lúc trả nên cộng lại ở đây (nợ tăng = tiền hàng − tiền trả thêm lúc nhập)
            var payableError = PurchasePricing.ValidatePayableIncrease(receipt.Partner.CurrentPayable, totalAmount - command.Request.PaidAmount);
            if (payableError != null) return Result.Failure<PurchaseDetailDto>(payableError);
            receipt.Partner.CurrentPayable = (receipt.Partner.CurrentPayable ?? 0) + debtAmount + depositApplied;
            await SupplierExcessPayment.RecordAsync(_context, receipt.Partner, command.Request.PaidAmount - paidNow,
                command.Request.PaymentMethod, receivedDate, currentUserId, receipt.GrCode, receipt.GrId, cancellationToken);

            // Mặt hàng NCC chưa có trong danh sách "Mặt hàng cung cấp" thì thêm vào (gợi ý NCC khi đặt hàng, BUG-03)
            await ProductSupplierLinks.EnsureFromReceiptAsync(_context, receipt.PartnerId,
                receipt.DtlGoodsReceiptItems.Select(i => (i.ProductId, PurchaseStockOps.LinePrice(i))), cancellationToken);

            // 3. Đổi trạng thái sang COMPLETED và cập nhật người xác nhận
            receipt.Status = "COMPLETED";
            receipt.ReceivedDate = receivedDate;
            receipt.ReceivedBy = currentUserId;

            await _context.SaveChangesAsync(cancellationToken);
            await PurchaseOrderHelper.RecalculateStatusAsync(_context, receipt.PurchaseOrderId, cancellationToken);

            if (transaction != null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            // 4. Trả về DTO hoàn chỉnh
            var responseItems = receipt.DtlGoodsReceiptItems.Select(i =>
            {
                decimal qty = i.AcceptedQty ?? i.ReceivedQty ?? i.OrderedQty ?? 0;
                decimal price = i.UnitLandedCost ?? 0;
                return new PurchaseItemDto(
                    i.GrItemId,
                    i.ProductId,
                    i.Product?.ProductCode ?? $"SP{i.ProductId}",
                    i.Product?.ProductName ?? "Sản phẩm",
                    i.Product?.BaseUnit?.UnitName ?? "Cái",
                    qty,
                    price,
                    0,
                    qty * price,
                    i.LotId,
                    null
                );
            }).ToList();

            string receivedByName = (await _context.SecUsers
                .AsNoTracking()
                .Where(u => u.UserId == currentUserId)
                .Select(u => u.FullName ?? u.Username)
                .FirstOrDefaultAsync(cancellationToken)) ?? $"NV #{currentUserId}";

            var detail = new PurchaseDetailDto(
                receipt.GrId,
                receipt.GrCode ?? $"PN{receipt.GrId:D6}",
                receipt.ExternalPoNumber,
                receipt.WarehouseId,
                receipt.Warehouse?.WarehouseCode ?? $"K{receipt.WarehouseId}",
                receipt.Warehouse?.WarehouseName ?? $"Kho #{receipt.WarehouseId}",
                receipt.PartnerId,
                receipt.Partner?.PartnerCode ?? $"NCC{receipt.PartnerId}",
                receipt.Partner?.PartnerName ?? "Nhà cung cấp",
                receipt.Partner?.Phone,
                receipt.Partner?.Address,
                receipt.Partner?.CurrentPayable ?? 0,
                receipt.ReceivedDate,
                receipt.Status,
                receipt.ReceivedBy,
                receivedByName,
                totalAmount,
                paidAmount,
                debtAmount,
                command.Request.PaymentMethod,
                receipt.Notes,
                responseItems
            );

            return Result.Success(detail);
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException)
        {
            if (transaction != null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }
            return Result.Failure<PurchaseDetailDto>($"Lỗi khi hoàn thành phiếu nhập: {ex.Message}");
        }
    }
}
