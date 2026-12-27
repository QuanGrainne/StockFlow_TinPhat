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
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Application.Features.PurchaseOrders.Helpers;
using StockFlow.Application.Features.Purchases.Helpers;
using StockFlow.Application.Features.Suppliers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Purchases.Commands;

public record CreatePurchaseCommand(CreatePurchaseRequest Request) : IRequest<Result<PurchaseDetailDto>>, IRetryOnConcurrencyConflict;

public class CreatePurchaseCommandValidator : AbstractValidator<CreatePurchaseCommand>
{
    public const int MaxNotesLength = 500;
    public const int MaxCodeLength = DocumentCode.MaxLength;
    public const int MaxExternalPoLength = 50;

    public CreatePurchaseCommandValidator()
    {
        RuleFor(x => x.Request.Notes)
            .Must(n => string.IsNullOrEmpty(n) || n.Trim().Length <= MaxNotesLength)
            .WithMessage($"Ghi chú không được vượt quá {MaxNotesLength} ký tự.");

        RuleFor(x => x.Request.ExternalPoNumber)
            .Must(s => string.IsNullOrEmpty(s) || s.Trim().Length <= MaxExternalPoLength)
            .WithMessage($"Mã đơn đặt hàng không được vượt quá {MaxExternalPoLength} ký tự.");

        RuleFor(x => x.Request.PurchaseCode)
            .Must(c => string.IsNullOrWhiteSpace(c)
                || c.Trim().Length <= MaxCodeLength)
            .WithMessage($"Mã phiếu nhập không được vượt quá {MaxCodeLength} ký tự.");
    }
}

public class CreatePurchaseCommandHandler : IRequestHandler<CreatePurchaseCommand, Result<PurchaseDetailDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;
    private readonly IInventoryLedger _inventoryLedger;

    public CreatePurchaseCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService, IInventoryLedger inventoryLedger)
    {
        _context = context;
        _currentUserService = currentUserService;
        _inventoryLedger = inventoryLedger;
    }

    public async Task<Result<PurchaseDetailDto>> Handle(CreatePurchaseCommand command, CancellationToken cancellationToken)
    {
        var req = command.Request;
        var status = req.Status?.Trim().ToUpperInvariant();
        if (status is not ("DRAFT" or "COMPLETED"))
            return Result.Failure<PurchaseDetailDto>("Trạng thái phiếu nhập không hợp lệ.");
        if (status == "DRAFT" && req.PaidAmount != 0)
            return Result.Failure<PurchaseDetailDto>("Phiếu nhập tạm không ghi nhận thanh toán.");
        if (PurchaseValidation.Payment(req.PaidAmount, req.PaymentMethod) is string paymentError)
            return Result.Failure<PurchaseDetailDto>(paymentError);

        // 1. Kiểm tra tính hợp lệ của danh sách mặt hàng nhập
        if (req.Items == null || req.Items.Count == 0)
        {
            return Result.Failure<PurchaseDetailDto>("Phiếu nhập hàng phải có ít nhất 1 mặt hàng.");
        }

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
        // Tổng tiền lớn: báo rõ giới hạn (cột tiền numeric(18,2); trước đây không chặn gì)
        if (!MoneyLimits.TotalIsWithin(req.Items.Select(i => (i.Quantity, i.UnitPrice))))
        {
            return Result.Failure<PurchaseDetailDto>(MoneyLimits.TotalTooLargeMessage("phiếu nhập hàng"));
        }
        if (await PurchaseValidation.LotsAsync(_context, req.Items, cancellationToken) is string lotError)
            return Result.Failure<PurchaseDetailDto>(lotError);

        // 2. Xác định kho nhận hàng (nếu không truyền, lấy kho đầu tiên được phân quyền của user)
        int warehouseId;
        if (req.WarehouseId.HasValue && req.WarehouseId.Value > 0)
        {
            warehouseId = req.WarehouseId.Value;
        }
        else
        {
            var authWarehouses = await _currentUserService.GetAuthorizedWarehouseIdsAsync(cancellationToken);
            if (authWarehouses.Count == 0)
            {
                return Result.Failure<PurchaseDetailDto>("Bạn chưa được phân quyền kho nào để nhập hàng.");
            }
            warehouseId = authWarehouses[0];
        }

        // Cô lập dữ liệu kho: chỉ được nhập hàng vào kho mình được phân quyền
        if (!await _currentUserService.HasWarehouseAccessAsync(warehouseId, cancellationToken))
        {
            return Result.Failure<PurchaseDetailDto>("Bạn không có quyền nhập hàng vào kho này.");
        }

        var warehouse = await _context.MstWarehouses
            .FirstOrDefaultAsync(w => w.WarehouseId == warehouseId, cancellationToken);
        if (warehouse == null)
        {
            return Result.Failure<PurchaseDetailDto>($"Không tìm thấy kho hàng ID #{warehouseId}.");
        }

        // 3. Kiểm tra Nhà cung cấp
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

        // Nhập hàng theo phiếu đặt hàng nhập: phải đúng NCC, đúng kho và phiếu còn đang chờ nhập
        TrxPurchaseOrder? purchaseOrder = null;
        if (req.PurchaseOrderId is > 0)
        {
            purchaseOrder = await _context.TrxPurchaseOrders
                .FirstOrDefaultAsync(p => p.PoId == req.PurchaseOrderId.Value, cancellationToken);
            if (purchaseOrder == null)
            {
                return Result.Failure<PurchaseDetailDto>("Không tìm thấy phiếu đặt hàng nhập.");
            }
            if (purchaseOrder.Status != PurchaseOrderHelper.Ordered && purchaseOrder.Status != PurchaseOrderHelper.Partial)
            {
                return Result.Failure<PurchaseDetailDto>($"Phiếu đặt hàng nhập {purchaseOrder.PoCode} không ở trạng thái chờ nhập hàng.");
            }
            // Hai nhân viên cùng mở 1 phiếu đặt và cùng bấm nhập hàng: chỉ người đầu tiên được. Người sau (kể cả lưu tạm)
            // thấy phiên bản phiếu đặt đã đổi. Bấm đồng thời thật: người sau lỗi xung đột xmin → chạy lại → tới đây thì bị chặn.
            if (req.PurchaseOrderVersion is uint openedVersion && openedVersion != purchaseOrder.Version)
            {
                return Result.Failure<PurchaseDetailDto>(
                    $"Phiếu đặt hàng nhập {purchaseOrder.PoCode} vừa được người khác xử lý (nhập hàng hoặc sửa phiếu). Vui lòng tải lại phiếu đặt để xem tình trạng mới nhất.");
            }
            if (purchaseOrder.PartnerId != partner.PartnerId || purchaseOrder.WarehouseId != warehouseId)
            {
                return Result.Failure<PurchaseDetailDto>($"Nhà cung cấp và kho nhập phải trùng với phiếu đặt hàng nhập {purchaseOrder.PoCode}.");
            }
        }

        // 4. Kiểm tra các sản phẩm
        var productIds = req.Items.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts
            .Include(p => p.BaseUnit)
            .Where(p => productIds.Contains(p.ProductId))
            .ToDictionaryAsync(p => p.ProductId, cancellationToken);

        if (products.Count != productIds.Count)
        {
            return Result.Failure<PurchaseDetailDto>("Một số sản phẩm trong phiếu nhập không tồn tại trong danh mục.");
        }

        if (PurchaseValidation.Active(warehouse, partner, products.Values) is string activeError)
            return Result.Failure<PurchaseDetailDto>(activeError);

        // 5. Sinh mã phiếu nhập: PN000001, PN000002... hoặc sử dụng mã người dùng nhập
        string grCode;
        if (DocumentCode.Validate(req.PurchaseCode, "PN", "Mã phiếu nhập") is { } codeError)
            return Result.Failure<PurchaseDetailDto>(codeError);
        if (string.IsNullOrWhiteSpace(req.PurchaseCode))
        {
            grCode = await GoodsReceiptHelper.GenerateNextGoodsReceiptCodeAsync(_context, cancellationToken);
        }
        else
        {
            grCode = req.PurchaseCode.Trim().ToUpperInvariant();
            var exists = await _context.TrxGoodsReceipts
                .AnyAsync(r => r.GrCode!.Trim().ToUpper() == grCode, cancellationToken)
                || await _context.TrxStockIssues.AnyAsync(i => i.IssueType == StockIssueType.ProductionReturn
                    && i.IssueCode!.Trim().ToUpper() == grCode, cancellationToken);
            if (exists)
            {
                return Result.Failure<PurchaseDetailDto>($"Mã phiếu nhập '{grCode}' đã tồn tại trong hệ thống.");
            }
        }

        if (!_currentUserService.UserId.HasValue)
        {
            return Result.Failure<PurchaseDetailDto>("Không xác định được người dùng đăng nhập.");
        }
        int currentUserId = _currentUserService.UserId.Value;

        // Client gửi ISO UTC (toISOString) → đổi về giờ Việt Nam trước khi lưu
        DateTime receivedDate = VietnamTime.From(req.ReceivedDate);
        if (VietnamTime.IsFuture(receivedDate) || VietnamTime.Before(receivedDate, purchaseOrder?.OrderDate))
            return Result.Failure<PurchaseDetailDto>("Thời gian nhập không được trước lúc đặt hàng hoặc sau hiện tại.");

        // Đánh dấu phiếu đặt đang được xử lý (đổi phiên bản xmin) để lần nhập hàng khác mở cùng lúc bị chặn
        if (purchaseOrder != null)
        {
            purchaseOrder.UpdatedAt = VietnamTime.Now;
            purchaseOrder.UpdatedBy = currentUserId;
        }

        // Thực hiện lưu trữ trong Database Transaction đảm bảo tính toàn vẹn tuyệt đối
        using var transaction = await _context.BeginTransactionAsync(cancellationToken);

        if (purchaseOrder != null)
        {
            // Hai nhân viên cùng nhập hàng 1 phiếu đặt: khoá phiếu đặt tới hết transaction → người sau chờ người trước xong,
            // rồi đọc lại phiên bản / trạng thái mới nhất và bị chặn bằng thông báo rõ ràng (không đụng lỗi trùng mã phiếu).
            await _context.AcquireTransactionLockAsync($"purchase-order:{purchaseOrder.PoId}", cancellationToken);
            var current = await _context.TrxPurchaseOrders.AsNoTracking()
                .Where(p => p.PoId == purchaseOrder.PoId)
                .Select(p => new { p.Version, p.Status })
                .FirstAsync(cancellationToken);
            if (req.PurchaseOrderVersion is uint openedVersion && openedVersion != current.Version)
            {
                return Result.Failure<PurchaseDetailDto>(
                    $"Phiếu đặt hàng nhập {purchaseOrder.PoCode} vừa được người khác xử lý (nhập hàng hoặc sửa phiếu). Vui lòng tải lại phiếu đặt để xem tình trạng mới nhất.");
            }
            if (current.Status != PurchaseOrderHelper.Ordered && current.Status != PurchaseOrderHelper.Partial)
            {
                return Result.Failure<PurchaseDetailDto>($"Phiếu đặt hàng nhập {purchaseOrder.PoCode} không ở trạng thái chờ nhập hàng.");
            }
            // Mã tự sinh lấy lại sau khi đã khoá: người trước đã lưu xong nên không cấp trùng mã PN
            if (string.IsNullOrWhiteSpace(req.PurchaseCode))
            {
                grCode = await GoodsReceiptHelper.GenerateNextGoodsReceiptCodeAsync(_context, cancellationToken);
            }

            // Nhập theo phiếu đặt: chỉ hàng trong phiếu đặt, đúng giá đặt, SL giao không vượt SL còn phải nhập
            // (kiểm sau khi khoá phiếu đặt để SL đã nhập là số mới nhất)
            var poLineError = await PurchaseOrderHelper.ValidateReceiptLinesAsync(
                _context, purchaseOrder.PoId, purchaseOrder.PoCode,
                req.Items.Select(i => new ReceiptLineCheck(i.ProductId, i.Quantity, i.DefectQuantity, i.UnitPrice, i.DiscountPercent)).ToList(),
                excludeGrId: null, currentLines: null, cancellationToken);
            if (poLineError != null)
            {
                return Result.Failure<PurchaseDetailDto>(poLineError);
            }
        }

        try
        {
            // 6. Tạo thực thể TrxGoodsReceipt
            var goodsReceipt = new TrxGoodsReceipt
            {
                GrCode = grCode,
                ExternalPoNumber = purchaseOrder?.PoCode ?? req.ExternalPoNumber?.Trim(),
                PurchaseOrderId = purchaseOrder?.PoId,
                PartnerId = partner.PartnerId,
                WarehouseId = warehouse.WarehouseId,
                ReceivedBy = currentUserId,
                ReceivedDate = receivedDate,
                Status = status,
                Notes = req.Notes?.Trim()
            };

            // Tính tiền: phân bổ giảm giá phiếu vào giá vốn từng dòng
            var pricing = PurchasePricing.Compute(req.Items, req.DiscountAmount);
            if (PurchaseValidation.Discount(req.DiscountAmount, pricing.GoodsTotal) is string discountError)
                return Result.Failure<PurchaseDetailDto>(discountError);
            decimal totalAmount = Math.Round(pricing.NetTotal, 0, MidpointRounding.AwayFromZero);
            var totalLimitError = PurchasePricing.ValidateTotalAmount(pricing.GoodsTotal, totalAmount);
            if (totalLimitError != null)
            {
                if (transaction != null) await transaction.RollbackAsync(cancellationToken);
                return Result.Failure<PurchaseDetailDto>(totalLimitError);
            }

            decimal paidAmount = 0;
            decimal debtAmount = 0;
            if (status == "COMPLETED")
            {
                var payableError = PurchasePricing.ValidatePayableIncrease(partner.CurrentPayable, totalAmount - req.PaidAmount);
                if (payableError != null)
                {
                    if (transaction != null) await transaction.RollbackAsync(cancellationToken);
                    return Result.Failure<PurchaseDetailDto>(payableError);
                }
            }

            goodsReceipt.DiscountAmount = pricing.DiscountApplied;

            _context.TrxGoodsReceipts.Add(goodsReceipt);

            // 7. Tạo danh sách mặt hàng DtlGoodsReceiptItem
            var receiptItems = new List<DtlGoodsReceiptItem>();

            // SL đặt từng mặt hàng (nhập theo phiếu đặt) → ghi vào ordered_qty của dòng phiếu nhập
            var orderedByProduct = await PurchaseOrderHelper.OrderedQtyByProductAsync(_context, purchaseOrder?.PoId, cancellationToken);

            foreach (var line in pricing.Lines)
            {
                // SL đạt vào kho + tính tiền; SL lỗi chỉ ghi nhận trên phiếu
                var dtl = PurchaseItemMapper.NewItem(line.Request, line.LandedCost,
                    purchaseOrder != null ? orderedByProduct.GetValueOrDefault(line.Request.ProductId) : null);
                dtl.Gr = goodsReceipt;

                receiptItems.Add(dtl);
                _context.DtlGoodsReceiptItems.Add(dtl);
            }

            // Lưu trước phiếu nhập và chi tiết để DB sinh mã khóa chính GrId
            await _context.SaveChangesAsync(cancellationToken);

            // 8. Nếu Hoàn thành (COMPLETED): Cập nhật Tồn kho, Giá vốn BQ gia quyền, Thẻ kho và Công nợ
            if (status == "COMPLETED")
            {
                foreach (var item in receiptItems)
                {
                    decimal incomingQty = item.AcceptedQty ?? item.ReceivedQty ?? item.OrderedQty ?? 0;
                    decimal unitPrice = item.UnitLandedCost ?? 0;
                    // Dòng toàn hàng lỗi (SL đạt = 0): không vào kho, không ghi thẻ kho
                    if (incomingQty <= 0) continue;

                    // A–C. Cộng tồn tại kho nhận, tính giá vốn BQ gia quyền (cập nhật MstProduct.MovingAverageCost)
                    //      và ghi thẻ kho (ReferenceId = GrId thật vừa sinh) qua sổ tồn kho dùng chung
                    await _inventoryLedger.InboundAsync(
                        new StockKey(warehouseId, item.ProductId, item.LocationId, item.LotId),
                        incomingQty, unitPrice, products,
                        new StockRef("INBOUND_RECEIPT", "GOODS_RECEIPT", goodsReceipt.GrId, currentUserId),
                        cancellationToken,
                        transactionPrice: PurchaseStockOps.LinePrice(item), // Giá GD = giá nhập trên phiếu (sau giảm giá dòng)
                        transactionDate: receivedDate);
                }

                // D. Thanh toán & Công nợ Nhà cung cấp
                // Tiền đã trả trước NCC theo phiếu đặt trừ vào phiếu nhập trước, tiền trả thêm lúc nhập tính sau
                // Tiền trả thừa ở phiếu nhập khác cùng phiếu đặt (VD phiếu đã sửa giảm SL) gom về phiếu đặt trước khi trừ
                if (purchaseOrder != null)
                    await PurchaseOrderDeposit.ReclaimExcessAsync(_context, purchaseOrder.PoId, goodsReceipt.GrId, cancellationToken);
                var depositApplied = purchaseOrder != null
                    ? await PurchaseOrderDeposit.ApplyToReceiptAsync(_context, purchaseOrder.PoId, goodsReceipt.GrId, totalAmount, cancellationToken)
                    : 0;
                var paidNow = Math.Min(req.PaidAmount, totalAmount - depositApplied);
                paidAmount = depositApplied + paidNow;
                debtAmount = Math.Max(0, totalAmount - paidAmount);

                if (paidNow > 0)
                {
                    var finTx = new TrxFinancialTransaction
                    {
                        PartnerId = partner.PartnerId,
                        TxType = "SUPPLIER_PAYMENT",
                        Amount = paidNow,
                        PaymentMethod = string.IsNullOrWhiteSpace(req.PaymentMethod) ? "CASH" : req.PaymentMethod.Trim().ToUpperInvariant(),
                        ReferenceType = "GOODS_RECEIPT",
                        ReferenceId = goodsReceipt.GrId,
                        TransactionDate = receivedDate,
                        CreatedBy = currentUserId,
                        Status = "COMPLETED",
                        Description = $"Thanh toán tiền hàng phiếu nhập {grCode}"
                    };
                    _context.TrxFinancialTransactions.Add(finTx);
                }

                // Ghi nhận số nợ chưa trả vào tổng công nợ của Nhà cung cấp.
                // Phần trả trước đã trừ công nợ lúc trả nên cộng lại ở đây (nợ tăng = tiền hàng − tiền trả thêm lúc nhập)
                if (debtAmount + depositApplied > 0)
                {
                    partner.CurrentPayable = (partner.CurrentPayable ?? 0) + debtAmount + depositApplied;
                }
                await SupplierExcessPayment.RecordAsync(_context, partner, req.PaidAmount - paidNow,
                    req.PaymentMethod, receivedDate, currentUserId, grCode, goodsReceipt.GrId, cancellationToken);

                // Mặt hàng NCC chưa có trong danh sách "Mặt hàng cung cấp" thì thêm vào (gợi ý NCC khi đặt hàng, BUG-03)
                await ProductSupplierLinks.EnsureFromReceiptAsync(_context, partner.PartnerId,
                    receiptItems.Select(i => (i.ProductId, PurchaseStockOps.LinePrice(i))), cancellationToken);

                // Lưu các thay đổi về tồn kho, thẻ kho và giao dịch tài chính
                await _context.SaveChangesAsync(cancellationToken);
            }

            if (status == "COMPLETED")
            {
                await PurchaseOrderHelper.RecalculateStatusAsync(_context, goodsReceipt.PurchaseOrderId, cancellationToken);
            }

            if (transaction != null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            // 9. Chuẩn bị DTO phản hồi chi tiết
            var responseItems = receiptItems.Select(i =>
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
                    null,
                    i.DefectiveQty ?? 0
                );
            }).ToList();

            string userFullName = (await _context.SecUsers
                .AsNoTracking()
                .Where(u => u.UserId == currentUserId)
                .Select(u => u.FullName ?? u.Username)
                .FirstOrDefaultAsync(cancellationToken)) ?? $"NV #{currentUserId}";

            var detail = new PurchaseDetailDto(
                goodsReceipt.GrId,
                goodsReceipt.GrCode ?? grCode,
                goodsReceipt.ExternalPoNumber,
                warehouse.WarehouseId,
                warehouse.WarehouseCode ?? $"K{warehouse.WarehouseId}",
                warehouse.WarehouseName ?? $"Kho #{warehouse.WarehouseId}",
                partner.PartnerId,
                partner.PartnerCode ?? $"NCC{partner.PartnerId}",
                partner.PartnerName ?? "Nhà cung cấp",
                partner.Phone,
                partner.Address,
                partner.CurrentPayable ?? 0,
                goodsReceipt.ReceivedDate,
                goodsReceipt.Status ?? status,
                currentUserId,
                userFullName,
                totalAmount,
                paidAmount,
                debtAmount,
                req.PaymentMethod,
                goodsReceipt.Notes,
                responseItems
            );

            return Result.Success(detail);
        }
        catch (Exception ex) when (ex is not DbUpdateConcurrencyException and not DbUpdateException)
        {
            if (transaction != null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }
            return Result.Failure<PurchaseDetailDto>($"Lỗi khi tạo phiếu nhập hàng: {ex.Message}");
        }
    }
}
