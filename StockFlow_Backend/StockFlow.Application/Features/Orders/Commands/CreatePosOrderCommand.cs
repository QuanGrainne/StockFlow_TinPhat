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
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Customers.Helpers;
using StockFlow.Application.Features.Orders.DTOs;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Application.Features.SalesBookings.Common;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Orders.Commands;

public record CreatePosOrderCommand(CreatePosOrderRequest Request) : IRequest<Result<PosOrderResultDto>>, IRetryOnConcurrencyConflict;

public class CreatePosOrderCommandValidator : AbstractValidator<CreatePosOrderCommand>
{
    private static readonly string[] AllowedPaymentMethods = { "CASH", "VIETQR", "DEBT" };

    public CreatePosOrderCommandValidator()
    {
        // PartnerId = 0 (không chọn khách) → bán cho "Khách lẻ" (KH00000), xử lý trong handler
        RuleFor(x => x.Request.PartnerId)
            .GreaterThanOrEqualTo(0).WithMessage("Khách hàng không hợp lệ (CUS-001).");

        RuleFor(x => x.Request.WarehouseId)
            .GreaterThan(0).WithMessage("Vui lòng chọn kho xuất hàng hợp lệ (INV-001).");

        RuleFor(x => x.Request.PaymentMethod)
            .Must(m => AllowedPaymentMethods.Contains(m?.ToUpper()))
            .WithMessage("Phương thức thanh toán không hợp lệ (PAY-001). Chỉ chấp nhận: Tiền mặt, Chuyển khoản (VietQR) hoặc Ghi công nợ.");

        RuleFor(x => x.Request.Items)
            .NotEmpty().WithMessage("Đơn hàng phải có ít nhất 1 sản phẩm (AMT-001).");

        RuleForEach(x => x.Request.Items).ChildRules(item =>
        {
            item.RuleFor(i => i.ProductId)
                .GreaterThan(0).WithMessage("Mã sản phẩm không hợp lệ (POS-001).");

            // Mốc số lượng chung của hệ thống (10^12), bằng đúng trần ô nhập ở màn POS;
            // số trong thông báo khớp MoneyValidationConstants.MaxQuantity
            item.RuleFor(i => i.Quantity)
                .GreaterThan(0).WithMessage("Số lượng sản phẩm phải lớn hơn 0 (POS-005, POS-006).")
                .Must(StockQuantity.HasValidScale).WithMessage($"Số lượng có {StockQuantity.ScaleMessage}.")
                .LessThanOrEqualTo(MoneyValidationConstants.MaxQuantity)
                .WithMessage("Số lượng sản phẩm vượt quá giới hạn 1.000.000.000.000 (POS-008).");

            item.RuleFor(i => i.OriginalPrice)
                .GreaterThanOrEqualTo(0).WithMessage("Đơn giá gốc không được âm (POS-011).")
                .MustBeValidUnitPrice();

            item.RuleFor(i => i.UnitPrice)
                .GreaterThanOrEqualTo(0).WithMessage("Đơn giá không được âm (POS-011).")
                .MustBeValidUnitPrice();
        });

        // Tổng tiền lớn: trước đây vượt cột numeric(18,2) → lỗi 500; nay báo rõ giới hạn
        RuleFor(x => x.Request)
            .Must(r => r.Items == null || MoneyLimits.TotalIsWithin(r.Items.Select(i => (i.Quantity, Math.Max(i.UnitPrice, i.OriginalPrice)))))
            .WithMessage(MoneyLimits.TotalTooLargeMessage("đơn hàng"));
        RuleFor(x => x.Request.TotalAmount)
            .LessThanOrEqualTo(MoneyLimits.MaxAmount).WithMessage(MoneyLimits.TotalTooLargeMessage("đơn hàng"));

        RuleFor(x => x.Request.DiscountAmount)
            .GreaterThanOrEqualTo(0).WithMessage("Số tiền giảm giá đơn hàng không được âm (AMT-005).")
            .MustBeValidDiscountAmount();

        RuleFor(x => x.Request.PaidAmount)
            .GreaterThanOrEqualTo(0).WithMessage("Số tiền thanh toán trước không được âm (PAY-005).")
            .MustBeValidPaymentAmount();

        RuleFor(x => x.Request.DeliveryFee)
            .GreaterThanOrEqualTo(0).WithMessage("Phí giao hàng không được âm.")
            .MustBeValidAggregateAmount();
    }
}

public class CreatePosOrderCommandHandler : IRequestHandler<CreatePosOrderCommand, Result<PosOrderResultDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ITransactionCodeGenerator _codeGenerator;
    private readonly ICurrentUserService _currentUserService;
    private readonly IInventoryLedger _ledger;

    public CreatePosOrderCommandHandler(
        IStockFlowDbContext context,
        ITransactionCodeGenerator codeGenerator,
        ICurrentUserService currentUserService,
        IInventoryLedger ledger)
    {
        _context = context;
        _codeGenerator = codeGenerator;
        _currentUserService = currentUserService;
        _ledger = ledger;
    }

    /// <summary>
    /// Hàng chưa có dòng tồn nào mang giá vốn tại kho xuất (chưa từng nhập, bán âm): tạo/gán dòng tồn chung với giá vốn
    /// của hàng hóa trước khi trừ, để sổ tồn kho không coi giá vốn = 0 rồi ghi đè giá vốn hàng hóa về 0.
    /// </summary>
    private async Task SeedCostAsync(StockKey key, MstProduct product, CancellationToken ct)
    {
        var cost = product.MovingAverageCost ?? 0;
        if (cost <= 0) return;
        var rows = await InventoryCosting.ProductRowsAsync(_context, key.ProductId, ct);
        var warehouseRows = rows.Where(b => b.WarehouseId == key.WarehouseId).ToList();
        if (warehouseRows.Any(b => (b.UnitCost ?? 0) > 0)) return;

        var row = warehouseRows.FirstOrDefault(b => b.LocationId == null && b.LotId == null);
        if (row == null)
        {
            _context.TrxInventoryBalances.Add(new TrxInventoryBalance
            {
                WarehouseId = key.WarehouseId,
                ProductId = key.ProductId,
                Quantity = 0,
                UnitCost = cost,
                LastUpdated = VietnamTime.Now,
            });
        }
        else
        {
            row.UnitCost = cost;
        }
    }

    public async Task<Result<PosOrderResultDto>> Handle(CreatePosOrderCommand request, CancellationToken cancellationToken)
    {
        var req = request.Request;

        // Tải cấu hình thiết lập đơn hàng & quy tắc giao dịch (Singleton ID = 1)
        var settings = await _context.MstOrderSettings
            .FirstOrDefaultAsync(s => s.SettingId == 1, cancellationToken)
            ?? new MstOrderSetting();

        // Luôn nhận đơn đặt hàng (bỏ tuỳ chọn "nhận đơn đặt hàng" 24/11/2026).
        // Thời gian bán người dùng chọn không được ở tương lai (kiểm tra trước khi sinh mã để không bỏ số hóa đơn)
        if (req.OrderDate.HasValue)
        {
            // DB lưu giờ Việt Nam (timestamp without time zone) — so sánh theo giờ Việt Nam
            var requested = VietnamTime.From(req.OrderDate);
            if (VietnamTime.IsFuture(requested))
                return Result<PosOrderResultDto>.Failure("Không được bán hàng với thời gian trong tương lai.");
        }

        // 1. Chống gửi trùng đơn (Idempotency - AMT-015, PAY-016)
        if (!string.IsNullOrWhiteSpace(req.ClientRequestId))
        {
            var existingWithReq = await _context.TrxOrders
                .Include(o => o.Partner)
                .Where(o => o.Notes != null && o.Notes.Contains($"[REQ:{req.ClientRequestId}]"))
                .FirstOrDefaultAsync(cancellationToken);

            if (existingWithReq != null)
            {
                return Result<PosOrderResultDto>.Success(new PosOrderResultDto
                {
                    OrderId = existingWithReq.OrderId,
                    OrderCode = existingWithReq.OrderCode ?? "",
                    PartnerId = existingWithReq.PartnerId,
                    PartnerName = existingWithReq.Partner?.PartnerName ?? "",
                    SubTotal = existingWithReq.SubTotal,
                    DiscountType = existingWithReq.DiscountType ?? "AMOUNT",
                    DiscountValue = existingWithReq.DiscountValue,
                    DiscountAmount = existingWithReq.DiscountAmount,
                    TotalAmount = existingWithReq.TotalAmount ?? 0,
                    PaidAmount = existingWithReq.PaidAmount ?? 0,
                    ChangeAmount = 0,
                    OutstandingAmount = existingWithReq.OutstandingAmount ?? 0,
                    PaymentStatus = existingWithReq.PaymentStatus ?? "",
                    Status = existingWithReq.Status ?? "",
                    OrderDate = existingWithReq.OrderDate ?? VietnamTime.Now,
                    Message = "Đơn hàng đã được ghi nhận trước đó (Idempotent response)."
                });
            }
        }

        // Chống nhấp đúp tạo đơn trùng trong vòng 3 giây
        var duplicateRecent = await _context.TrxOrders
            .Where(o => (req.PartnerId <= 0 || o.PartnerId == req.PartnerId)
                     && o.TotalAmount == req.TotalAmount
                     && o.OrderDate >= VietnamTime.Now.AddSeconds(-3))
            .FirstOrDefaultAsync(cancellationToken);

        if (duplicateRecent != null)
        {
            return Result<PosOrderResultDto>.Failure("Giao dịch đang được xử lý, vui lòng không nhấn thanh toán nhiều lần liên tiếp (PAY-016).");
        }

        // 2. Kiểm tra kho xuất hàng (INV-001 -> INV-004)
        if (req.WarehouseId <= 0)
        {
            return Result<PosOrderResultDto>.Failure("Vui lòng chọn kho xuất hàng (chi nhánh làm việc).");
        }
        var warehouse = await _context.MstWarehouses
            .FirstOrDefaultAsync(w => w.WarehouseId == req.WarehouseId, cancellationToken);

        if (warehouse == null)
        {
            return Result<PosOrderResultDto>.Failure($"Kho xuất hàng (ID: {req.WarehouseId}) không tồn tại trong hệ thống (INV-002).");
        }

        if (warehouse.IsActive == false)
        {
            return Result<PosOrderResultDto>.Failure($"Kho xuất '{warehouse.WarehouseName}' đang tạm ngừng hoạt động, không thể xuất hàng (INV-003).");
        }

        // Cô lập dữ liệu kho: chỉ được bán/xuất hàng từ kho mình được phân quyền
        if (!await _currentUserService.HasWarehouseAccessAsync(req.WarehouseId, cancellationToken))
        {
            return Result<PosOrderResultDto>.Failure($"Bạn không có quyền xuất hàng từ kho '{warehouse.WarehouseName}' (AUTH-WH).");
        }

        if (!_currentUserService.UserId.HasValue)
        {
            return Result<PosOrderResultDto>.Failure("Không xác định được người dùng đăng nhập.");
        }
        var currentUserId = _currentUserService.UserId.Value;

        // 3. Kiểm tra khách hàng (CUS-001 -> CUS-003)
        // Không chọn khách → dùng hồ sơ "Khách lẻ" (KH00000), tự tạo nếu chưa có
        var customer = req.PartnerId > 0
            ? await _context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerId == req.PartnerId, cancellationToken)
            : await GetOrCreateWalkInCustomerAsync(cancellationToken);

        if (customer == null)
        {
            return Result<PosOrderResultDto>.Failure("Không tìm thấy thông tin khách hàng trong hệ thống (CUS-002).");
        }

        if (customer.IsActive == false)
        {
            return Result<PosOrderResultDto>.Failure($"Khách hàng '{customer.PartnerName}' đang trong trạng thái ngừng hoạt động, từ chối giao dịch (CUS-003).");
        }

        // 3b. Tạo hóa đơn từ đơn đặt hàng: cùng khách, cùng chi nhánh, đơn còn đang giao
        TrxOrder? booking = null;
        if (req.BookingOrderId is > 0)
        {
            booking = await _context.TrxOrders.Include(o => o.DtlOrderItems)
                .FirstOrDefaultAsync(o => o.OrderId == req.BookingOrderId.Value && o.OrderType == SalesBookingOps.OrderType, cancellationToken);
            if (booking == null)
                return Result<PosOrderResultDto>.Failure("Không tìm thấy đơn đặt hàng để tạo hóa đơn.");
            if (!SalesBookingOps.IsOpen(booking.Status))
                return Result<PosOrderResultDto>.Failure($"Đơn đặt hàng {booking.OrderCode} đã hoàn thành hoặc đã hủy.");
            if (booking.PartnerId != customer.PartnerId)
                return Result<PosOrderResultDto>.Failure($"Hóa đơn phải cùng khách hàng với đơn đặt hàng {booking.OrderCode}.");
            if (booking.WarehouseId.HasValue && booking.WarehouseId.Value != req.WarehouseId)
                return Result<PosOrderResultDto>.Failure($"Đơn đặt hàng {booking.OrderCode} thuộc chi nhánh khác — hóa đơn phải xuất từ chi nhánh xử lý của đơn.");
        }

        // 4. Kiểm tra sản phẩm và trạng thái kinh doanh (POS-001 -> POS-008, POS-011)
        var productIds = req.Items.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts
            .Include(p => p.BaseUnit)
            .Where(p => productIds.Contains(p.ProductId))
            .ToDictionaryAsync(p => p.ProductId, cancellationToken);

        // Đơn vị bán của từng dòng (theo thứ tự req.Items): hệ số quy đổi lấy từ thiết lập đơn vị của hàng
        var lineUnits = new List<(int UnitId, decimal Rate)>();
        var unitIdCache = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in req.Items)
        {
            if (!products.TryGetValue(item.ProductId, out var prod))
            {
                return Result<PosOrderResultDto>.Failure($"Sản phẩm với ID {item.ProductId} không tồn tại trên hệ thống (POS-002).");
            }

            if (prod.IsActive == false)
            {
                return Result<PosOrderResultDto>.Failure($"Sản phẩm '{prod.ProductName}' ({prod.ProductCode}) đã ngừng kinh doanh/ngừng hoạt động (POS-003).");
            }

            var saleUnit = ProductSaleUnits.Find(prod, item.UnitName);
            if (saleUnit == null)
            {
                return Result<PosOrderResultDto>.Failure(
                    $"Sản phẩm '{prod.ProductName}' ({prod.ProductCode}) không có đơn vị \"{item.UnitName}\" trong thiết lập đơn vị tính.");
            }
            lineUnits.Add((await ProductSaleUnits.UnitIdAsync(_context, prod, saleUnit, unitIdCache, cancellationToken), saleUnit.Rate));
        }

        // 4b. Hóa đơn từ đơn đặt hàng: chỉ giao hàng có trong đơn, đúng đơn vị đã đặt, SL không vượt SL đặt.
        // Muốn thêm hàng / lấy nhiều hơn thì sửa đơn đặt trước (trước đây SettleWithInvoice tự ghi thêm vào đơn cho khớp hóa đơn).
        // Lấy ít hơn vẫn được: phần còn lại tách sang đơn chờ như cũ (CreateRemainderBooking).
        if (booking != null)
        {
            var bookedQty = booking.DtlOrderItems
                .GroupBy(i => (i.ProductId, i.ConversionRate))
                .ToDictionary(g => g.Key, g => g.Sum(i => i.Quantity ?? 0));
            var invoiceQty = req.Items
                .Select((item, idx) => (item.ProductId, Rate: lineUnits[idx].Rate, item.Quantity, item.UnitName))
                .GroupBy(x => (x.ProductId, x.Rate));
            foreach (var g in invoiceQty)
            {
                var prod = products[g.Key.ProductId];
                var unitLabel = g.First().UnitName is { Length: > 0 } un ? un : prod.BaseUnit?.UnitName ?? "đơn vị cơ bản";
                if (!bookedQty.TryGetValue(g.Key, out var ordered))
                {
                    return Result<PosOrderResultDto>.Failure(
                        $"Hàng {prod.ProductCode} ({unitLabel}) không có trong đơn đặt hàng {booking.OrderCode}. Muốn thêm hàng hoặc đổi đơn vị, vui lòng sửa đơn đặt hàng trước.");
                }
                var qty = g.Sum(x => x.Quantity);
                if (qty > ordered)
                {
                    return Result<PosOrderResultDto>.Failure(
                        $"Số lượng {prod.ProductCode} trên hóa đơn ({qty:0.##} {unitLabel}) vượt số lượng đặt trong đơn {booking.OrderCode} ({ordered:0.##} {unitLabel}). Muốn giao thêm, vui lòng sửa đơn đặt hàng trước.");
                }
            }
        }

        // 5. Tính toán giảm giá từng mặt hàng (Cấp dòng) và tổng tiền hàng SubTotal
        // Hỗ trợ chiết khấu từng mặt hàng theo % hoặc VNĐ
        var calculatedItems = new List<(
            PosOrderItemRequest RequestItem,
            MstProduct Product,
            decimal OriginalPrice,
            string DiscountType,
            decimal DiscountValue,
            decimal DiscountAmount,
            decimal UnitPrice,
            decimal LineTotal,
            int UnitId,
            decimal Rate
        )>();

        for (var lineIndex = 0; lineIndex < req.Items.Count; lineIndex++)
        {
            var item = req.Items[lineIndex];
            var prod = products[item.ProductId];
            decimal origPrice = item.OriginalPrice > 0 ? item.OriginalPrice : (item.UnitPrice > 0 ? item.UnitPrice : (prod.StandardPrice ?? 0));
            string itemDiscType = string.Equals(item.DiscountType, "PERCENT", StringComparison.OrdinalIgnoreCase) ? "PERCENT" : "AMOUNT";
            decimal itemDiscValue = item.DiscountValue > 0 ? item.DiscountValue : item.DiscountPercent;
            if (item.DiscountValue < 0 || item.DiscountPercent is < 0 or > 100 ||
                item.DiscountAmount < 0 || item.DiscountAmount > origPrice * item.Quantity ||
                !SalesDiscount.IsValid(origPrice, itemDiscType, itemDiscValue))
                return Result<PosOrderResultDto>.Failure($"Giảm giá của {prod.ProductCode} phải từ 0 đến 100% hoặc không vượt đơn giá, tối đa 2 chữ số thập phân.");

            decimal discPerUnit = 0;
            if (itemDiscType == "PERCENT")
            {
                discPerUnit = SalesDiscount.Percentage(origPrice, itemDiscValue);
            }
            else
            {
                discPerUnit = Math.Min(origPrice, itemDiscValue);
            }

            decimal itemTotalDiscount = discPerUnit * item.Quantity;
            if (itemDiscValue == 0 && item.DiscountAmount > 0)
            {
                itemTotalDiscount = Math.Min(origPrice * item.Quantity, item.DiscountAmount);
                discPerUnit = item.Quantity > 0 ? itemTotalDiscount / item.Quantity : 0;
            }

            decimal unitPrice = Math.Max(0, origPrice - discPerUnit);
            decimal lineTotal = Math.Round(unitPrice * item.Quantity, 2);

            calculatedItems.Add((item, prod, origPrice, itemDiscType, itemDiscValue, itemTotalDiscount, unitPrice, lineTotal,
                lineUnits[lineIndex].UnitId, lineUnits[lineIndex].Rate));
        }

        // 5b. Hóa đơn từ đơn đặt hàng: đơn giá / giảm giá theo đơn đặt (khóa như nhập hàng theo phiếu đặt).
        // Muốn đổi giá thì sửa đơn đặt hàng trước. Sai lệch ≤ 1 đ do làm tròn giảm giá % được chấp nhận.
        if (booking != null)
        {
            foreach (var c in calculatedItems)
            {
                var priceOk = booking.DtlOrderItems.Any(l =>
                    l.ProductId == c.RequestItem.ProductId && l.ConversionRate == c.Rate
                    && Math.Abs(l.OriginalPrice - c.OriginalPrice) <= 1m
                    && Math.Abs((l.UnitPrice ?? l.OriginalPrice) - c.UnitPrice) <= 1m);
                if (!priceOk)
                {
                    return Result<PosOrderResultDto>.Failure(
                        $"Đơn giá / giảm giá của {c.Product.ProductCode} phải theo đơn đặt hàng {booking.OrderCode}. Muốn đổi giá, vui lòng sửa đơn đặt hàng trước.");
                }
            }
        }

        decimal serverSubTotal = calculatedItems.Sum(c => c.LineTotal);

        // Tính toán giảm giá toàn bộ hóa đơn (Cấp đơn hàng theo % hoặc VNĐ)
        string orderDiscountType = string.Equals(req.DiscountType, "PERCENT", StringComparison.OrdinalIgnoreCase) ? "PERCENT" : "AMOUNT";
        decimal orderDiscountValue = req.DiscountValue;
        if (!SalesDiscount.IsValid(serverSubTotal, orderDiscountType, orderDiscountValue) ||
            req.DiscountAmount < 0 || req.DiscountAmount > serverSubTotal)
            return Result<PosOrderResultDto>.Failure("Giảm giá hóa đơn phải từ 0 đến 100% hoặc không vượt tổng tiền hàng, tối đa 2 chữ số thập phân.");
        decimal orderDiscountAmount = 0;

        if (orderDiscountType == "PERCENT")
        {
            orderDiscountAmount = SalesDiscount.Percentage(serverSubTotal, orderDiscountValue);
        }
        else
        {
            orderDiscountAmount = orderDiscountValue > 0 ? orderDiscountValue : Math.Max(0, req.DiscountAmount);
        }

        orderDiscountAmount = Math.Min(serverSubTotal, orderDiscountAmount);

        decimal vatAmount = Math.Max(0, req.VatAmount);
        decimal deliveryFee = Math.Max(0, req.DeliveryFee);
        decimal finalTotal = Math.Max(0, serverSubTotal - orderDiscountAmount + vatAmount + deliveryFee);

        if (finalTotal == 0 && req.Status.ToUpper() != "DRAFT" && serverSubTotal > 0 && orderDiscountAmount == 0)
        {
            return Result<PosOrderResultDto>.Failure("Tổng giá trị đơn hàng không hợp lệ (AMT-013).");
        }

        // Chặn trên tổng tiền hóa đơn sau khi tính server-side (AMT-013), tránh tràn số khi lưu TrxOrder.
        if (serverSubTotal > MoneyValidationConstants.MaxAggregateAmount || finalTotal > MoneyValidationConstants.MaxAggregateAmount)
        {
            return Result<PosOrderResultDto>.Failure(
                $"Tổng giá trị đơn hàng vượt quá giới hạn tối đa cho phép ({MoneyValidationConstants.MaxAggregateAmount:N0} đ).");
        }

        // 6. Kiểm tra tồn kho thực tế tại kho xuất (POS-014, POS-017, INV-005 -> INV-010)
        bool isCompleted = string.Equals(req.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
                           (!string.Equals(req.Status, "DRAFT", StringComparison.OrdinalIgnoreCase) &&
                            !string.Equals(req.Status, "PENDING", StringComparison.OrdinalIgnoreCase));
        bool isPendingBooking = string.Equals(req.Status, "PENDING", StringComparison.OrdinalIgnoreCase);

        var balances = await _context.TrxInventoryBalances
            .Where(b => productIds.Contains(b.ProductId) && b.WarehouseId == req.WarehouseId)
            .ToListAsync(cancellationToken);

        // Một hàng có thể có nhiều dòng tồn (vị trí / lô): tồn của hàng tại kho = TỔNG mọi dòng
        // (trước đây chỉ lấy dòng "không lô" nên hàng có tồn theo lô bị báo thiếu tồn / thẻ kho sai tồn cuối)
        var warehouseStock = balances
            .GroupBy(b => b.ProductId)
            .ToDictionary(g => g.Key, g => g.Sum(b => b.Quantity ?? 0));

        // Gom số lượng yêu cầu theo từng sản phẩm (xử lý tình huống quét nhiều dòng cùng mã - POS-004),
        // quy về đơn vị cơ bản (1 túi = 10 bịch) để so với tồn kho
        var productQuantitySummary = calculatedItems
            .GroupBy(c => c.RequestItem.ProductId)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.RequestItem.Quantity * x.Rate));

        // Đơn đặt hàng luôn nhận kể cả khi hết hàng (bỏ tuỳ chọn A2).
        // Đơn đặt KHÔNG giữ hàng (Report 3 V1.1, BR-08/BR-16): hóa đơn chỉ so với tồn thực tế, hàng khách đặt
        // vẫn bán được cho khách khác; phần đơn đặt bị thiếu do sản xuất / nhập thêm (Quản lý báo trực tiếp).

        // Group B1: Kiểm tra khi xuất kho ngay
        if (req.IssueStockNow && isCompleted)
        {
            foreach (var (pId, requestedQty) in productQuantitySummary)
            {
                var prod = products[pId];
                decimal currentStock = warehouseStock.GetValueOrDefault(pId);

                // Nếu không cho phép bán âm (B1 = false)
                if (!settings.AllowNegativeStockSale && currentStock < requestedQty)
                {
                    return Result<PosOrderResultDto>.Failure(
                        $"Sản phẩm '{prod.ProductName}' (Mã: {prod.ProductCode}) không đủ tồn kho tại {warehouse.WarehouseName}. Tồn hiện tại: {currentStock:N0} {prod.BaseUnit?.UnitName ?? "Cái"}, Số lượng yêu cầu xuất: {requestedQty:N0}. Không thể xuất âm kho (B1, POS-014, INV-006).");
                }
            }
        }

        // 7. Tính toán thanh toán, tiền thừa và công nợ (PAY-001 -> PAY-020, CUS-006 -> CUS-010)
        bool isWalkIn = customer.PartnerCode == "KH00000"
                     || (customer.PartnerName != null && customer.PartnerName.Contains("Khách lẻ"));

        // Hóa đơn từ đơn đặt hàng: tiền khách đã trả trước (còn dư) được trừ vào hóa đơn
        decimal depositBefore = booking != null
            ? await SalesBookingOps.RemainingDepositAsync(_context, booking, cancellationToken)
            : 0;
        decimal depositApplied = Math.Min(finalTotal, depositBefore);
        decimal dueNow = finalTotal - depositApplied;

        bool isRecordDebtExcess = !isWalkIn && string.Equals(req.ExcessAction, "RECORD_DEBT", StringComparison.OrdinalIgnoreCase);
        decimal rawChangeAmount = Math.Max(0, req.PaidAmount - dueNow);
        decimal actualReceived;
        decimal changeAmount;
        decimal outstanding;
        // "Tính vào công nợ": phần khách trả thừa dùng trả nợ cũ trước (như màn Thu nợ), tối đa bằng nợ cũ;
        // nợ cũ tính cả tiền trả trước của đơn đặt sắp trừ vào hóa đơn này (phần đó cộng lại vào nợ ở bước 11).
        // Còn thừa sau khi trả hết nợ cũ (hoặc khách không có nợ cũ) → ghi có cho khách (dư nợ âm),
        // phiếu thu của hóa đơn bằng đúng số tiền khách đưa (như KiotViet).
        decimal oldDebt = Math.Max(0, (customer.CurrentDebt ?? 0) + depositApplied);
        decimal debtPayment = 0;
        decimal creditAmount = 0;

        if (req.PaidAmount >= dueNow)
        {
            if (isRecordDebtExcess && rawChangeAmount > 0 && isCompleted)
            {
                debtPayment = Math.Min(rawChangeAmount, oldDebt);
                creditAmount = rawChangeAmount - debtPayment; // Thừa sau khi trả hết nợ cũ: khách được ghi có
                actualReceived = dueNow + creditAmount; // Phiếu thu hóa đơn = tiền hóa đơn + phần ghi có
                changeAmount = 0; // Không thối tiền: toàn bộ tiền thừa đã tính vào công nợ
                outstanding = 0;
            }
            else
            {
                actualReceived = dueNow;
                changeAmount = rawChangeAmount; // Thối tiền thừa cho khách tại quầy
                outstanding = 0;
            }
        }
        else
        {
            actualReceived = req.PaidAmount;
            changeAmount = 0;
            outstanding = dueNow - actualReceived;
        }

        if (isWalkIn && outstanding > 0)
        {
            return Result<PosOrderResultDto>.Failure(
                "Khách lẻ tại quầy bắt buộc phải thanh toán đủ 100% (Tiền mặt, VietQR, Thẻ POS). Không áp dụng hình thức ghi nợ cho khách lẻ (PAY-009).");
        }

        // Kiểm tra hạn mức tín dụng nếu có phát sinh công nợ.
        // Vượt hạn mức → Sales gửi yêu cầu, Manager duyệt NÂNG HẠN MỨC (UC-27/UC-64); không còn "ngoại lệ một lần".
        if (outstanding > 0 && isCompleted)
        {
            decimal currentDebt = customer.CurrentDebt ?? 0;
            decimal creditLimit = customer.CreditLimit ?? 0;

            // Hạn mức = 0: vẫn chặn cứng, kể cả khi có yêu cầu (SRS chưa đặc tả)
            if (creditLimit <= 0)
            {
                return Result<PosOrderResultDto>.Failure(
                    $"Khách hàng '{customer.PartnerName}' không có hạn mức tín dụng (Hạn mức: 0 đ). Không thể thực hiện ghi công nợ (CUS-007).");
            }

            // Tiền trả trước của đơn đặt đã giảm dư nợ từ trước → cộng lại khi so hạn mức (BR-10)
            currentDebt += depositApplied;
            decimal remainingCredit = Math.Max(0, creditLimit - currentDebt);

            if (await _context.MstDebtWarningSettings.AsNoTracking()
                         .AnyAsync(s => s.SettingId == 1 && s.AllowDebtOverLimit, cancellationToken))
            {
                // Thiết lập cảnh báo công nợ: "Cho phép khách hàng nợ thêm khi vượt quá hạn mức"
                // → chỉ cảnh báo ở POS, không chặn CUS-008/009, không cần yêu cầu duyệt.
            }
            // Hạn mức tối thiểu để hóa đơn này đi qua được, tính bằng decimal nên chính xác tuyệt đối.
            // Đính kèm dạng máy đọc để màn gửi yêu cầu duyệt dùng lại ĐÚNG con số này: frontend tính
            // bằng số thực của JS sẽ sai ở mức lớn (10^24 − 10^12 lệch tới 73 triệu), dẫn tới duyệt xong
            // vẫn bị chặn. apiClient bóc phần này ra khỏi câu hiển thị.
            var minLimitTag = CreditLimitMeta.Tag(currentDebt + outstanding);

            if (currentDebt >= creditLimit)
            {
                return Result<PosOrderResultDto>.Failure(
                    $"Khách hàng '{customer.PartnerName}' đã sử dụng hết hạn mức tín dụng (Hạn mức: {creditLimit:N0} đ, Dư nợ hiện tại: {currentDebt:N0} đ). Không thể phát sinh thêm nợ {outstanding:N0} đ (CUS-008).{minLimitTag}");
            }
            else if (currentDebt + outstanding > creditLimit)
            {
                decimal excess = (currentDebt + outstanding) - creditLimit;
                return Result<PosOrderResultDto>.Failure(
                    // Trước đây in "hạn mức còn lại {excess}" — excess là phần VƯỢT, không phải phần còn lại → câu báo mâu thuẫn số
                    $"Khoản nợ {outstanding:N0} đ vượt quá hạn mức tín dụng còn lại của khách hàng ({remainingCredit:N0} đ), vượt {excess:N0} đ. (Hạn mức tín dụng: {creditLimit:N0} đ, Dư nợ hiện tại: {currentDebt:N0} đ). Khách cần trả thêm ít nhất {excess:N0} đ hoặc gửi yêu cầu duyệt vượt hạn mức (CUS-009).{minLimitTag}");
            }
        }

        // 8. Sinh mã chứng từ theo cấu hình hệ thống (Group E1)
        string docType = isPendingBooking ? "BOOKING" : "ORDER";
        string orderCode = await _codeGenerator.GenerateCodeAsync(docType, settings, cancellationToken);

        // Thời gian giao dịch: luôn cho chọn (bỏ tuỳ chọn khoá thời gian), không chọn thì lấy giờ hiện tại
        DateTime finalOrderDate;
        if (!req.OrderDate.HasValue)
        {
            finalOrderDate = VietnamTime.Now;
        }
        else
        {
            // Giờ người dùng chọn (ISO UTC từ trình duyệt) → giờ Việt Nam để lưu DB
            finalOrderDate = VietnamTime.From(req.OrderDate);

            // Không cho bán với thời gian trong tương lai
            if (VietnamTime.IsFuture(finalOrderDate))
            {
                return Result<PosOrderResultDto>.Failure("Không được bán hàng với thời gian trong tương lai.");
            }
        }

        if (VietnamTime.Before(finalOrderDate, booking?.OrderDate))
            return Result<PosOrderResultDto>.Failure("Thời gian bán hàng không được trước thời gian đặt hàng.");

        decimal totalPaid = actualReceived + depositApplied;
        string paymentStatus = finalTotal == 0
            ? "PAID"
            : (totalPaid >= finalTotal ? "PAID" : (totalPaid > 0 ? "PARTIAL" : "DEBT"));

        string clientReqTag = !string.IsNullOrWhiteSpace(req.ClientRequestId) ? $" [REQ:{req.ClientRequestId}]" : "";
        string finalNotes = $"{req.Notes?.Trim()}{clientReqTag}".Trim();
        if (finalNotes.Length > 500)
            return Result<PosOrderResultDto>.Failure("Ghi chú hóa đơn và mã yêu cầu cộng lại vượt quá 500 ký tự.");

        using var transaction = await _context.BeginTransactionAsync(cancellationToken);

        try
        {
            var order = new TrxOrder
            {
                OrderCode = orderCode,
                PartnerId = customer.PartnerId,
                Status = isCompleted ? "COMPLETED" : (isPendingBooking ? SalesBookingOps.Draft : "DRAFT"),
                SubTotal = serverSubTotal,
                DiscountType = orderDiscountType,
                DiscountValue = orderDiscountValue,
                DiscountAmount = orderDiscountAmount,
                TotalAmount = finalTotal,
                PaidAmount = totalPaid,
                OutstandingAmount = outstanding,
                PaymentStatus = paymentStatus,
                CreatedBy = currentUserId,
                OrderDate = finalOrderDate,
                Notes = string.IsNullOrWhiteSpace(finalNotes) ? null : finalNotes,
                OrderType = isPendingBooking ? SalesBookingOps.OrderType : SalesBookingOps.InvoiceType,
                WarehouseId = req.WarehouseId,
                BookingOrderId = booking?.OrderId,
                DepositAmount = depositApplied,
            };

            _context.TrxOrders.Add(order);
            await _context.SaveChangesAsync(cancellationToken);

            // 9. Thêm chi tiết đơn hàng DtlOrderItems kèm chiết khấu cấp dòng
            var addedOrderItems = new List<(DtlOrderItem OrderItem, PosOrderItemRequest RequestItem, MstProduct Product, decimal Rate)>();
            foreach (var c in calculatedItems)
            {
                var item = c.RequestItem;
                var prod = c.Product;
                var orderItem = new DtlOrderItem
                {
                    OrderId = order.OrderId,
                    ProductId = item.ProductId,
                    // Số lượng / đơn giá theo đơn vị bán; hệ số quy đổi để trừ tồn, trả hàng, báo cáo
                    Quantity = item.Quantity,
                    UnitId = c.UnitId,
                    ConversionRate = c.Rate,
                    OriginalPrice = c.OriginalPrice,
                    DiscountType = c.DiscountType,
                    DiscountValue = c.DiscountValue,
                    DiscountAmount = c.DiscountAmount,
                    UnitPrice = c.UnitPrice,
                    LineTotal = c.LineTotal
                };
                _context.DtlOrderItems.Add(orderItem);
                addedOrderItems.Add((orderItem, item, prod, c.Rate));
            }

            await _context.SaveChangesAsync(cancellationToken);

            // 10. Tạo Phiếu xuất kho chính thức (TrxStockIssue) và chi tiết xuất kho (DtlStockIssueItem)
            TrxStockIssue? stockIssue = null;
            if (req.IssueStockNow && isCompleted)
            {
                string stockIssueCode = await _codeGenerator.GenerateCodeAsync("STOCK_ISSUE", settings, cancellationToken);
                stockIssue = new TrxStockIssue
                {
                    IssueCode = stockIssueCode,
                    IssueType = "SALES",
                    SalesOrderId = order.OrderId,
                    WarehouseId = req.WarehouseId,
                    RequestedBy = currentUserId,
                    ProcessedBy = currentUserId,
                    RequestedDate = finalOrderDate,
                    ProcessedDate = finalOrderDate,
                    Status = "COMPLETED"
                };
                _context.TrxStockIssues.Add(stockIssue);
                await _context.SaveChangesAsync(cancellationToken);

                foreach (var (orderItem, item, prod, rate) in addedOrderItems)
                {
                    // Phiếu xuất, tồn kho, thẻ kho luôn theo đơn vị cơ bản (1 túi = 10 bịch → xuất 10)
                    var baseQty = item.Quantity * rate;
                    var stockIssueItem = new DtlStockIssueItem
                    {
                        StockIssueId = stockIssue.StockIssueId,
                        OrderItemId = orderItem.OrderItemId,
                        RequestedQty = baseQty,
                        ActualIssuedQty = baseQty
                    };
                    _context.DtlStockIssueItems.Add(stockIssueItem);

                    // Trừ tồn + ghi thẻ kho qua sổ tồn kho dùng chung (như nhập hàng, chuyển hàng, hủy hóa đơn):
                    // trừ vào dòng tồn chung (không vị trí, không lô) của kho xuất, tồn cuối trên thẻ kho = TỔNG tồn
                    // của hàng trong kho. Xuất đúng giá vốn của kho nên bán hàng không đổi giá vốn.
                    var key = new StockKey(req.WarehouseId, item.ProductId, null, null);
                    await SeedCostAsync(key, prod, cancellationToken);
                    var (_, warehouseCost) = await _ledger.GetBalanceAsync(key, cancellationToken);
                    await _ledger.OutboundAsync(
                        key, baseQty, warehouseCost, products,
                        new StockRef("ISSUE_SALE", "STOCK_ISSUE", stockIssue.StockIssueId, currentUserId),
                        cancellationToken,
                        // Giá GD trên thẻ kho = giá bán theo đơn vị cơ bản
                        transactionPrice: rate > 0 ? Math.Round((orderItem.UnitPrice ?? 0) / rate, 2) : orderItem.UnitPrice ?? 0,
                        transactionDate: VietnamTime.From(finalOrderDate));
                }
            }

            // 11. Cập nhật dư nợ khách hàng
            if (isCompleted)
            {
                // Tiền trả trước của đơn đặt đã giảm nợ lúc thu → nay trừ vào hóa đơn thì cộng lại phần đó
                decimal debtDelta = depositApplied;
                if (outstanding > 0)
                {
                    // Khách trả thiếu -> Ghi nợ phát sinh
                    debtDelta += outstanding;
                }
                // Khách trả thừa và chọn "Tính vào công nợ": phần trả nợ cũ và phần ghi có đều làm giảm dư nợ
                debtDelta -= debtPayment + creditAmount;
                if (debtDelta != 0) customer.CurrentDebt = (customer.CurrentDebt ?? 0) + debtDelta;
            }

            // 12. Ghi nhận giao dịch tài chính (Phiếu thu)
            if (actualReceived > 0 && isCompleted)
            {
                _context.TrxFinancialTransactions.Add(new TrxFinancialTransaction
                {
                    PartnerId = customer.PartnerId,
                    TxType = "RECEIPT",
                    // Mã phiếu thu theo hóa đơn: TTHD000085 (lần thu sau: TTHD000085-1, -2...)
                    TxCode = $"TT{order.OrderCode}",
                    Amount = actualReceived,
                    PaymentMethod = req.PaymentMethod,
                    ReferenceType = "SALES_ORDER",
                    ReferenceId = order.OrderId,
                    TransactionDate = finalOrderDate,
CreatedBy = currentUserId,
                    Status = "COMPLETED",
                    // Ghi chú phiếu thu để trống: người dùng tự nhập khi sửa phiếu thu
                    Description = null
                });
            }

            // 12b. Tiền thừa "Tính vào công nợ": phiếu thu trả nợ cũ (hóa đơn còn nợ cũ nhất trước, phần còn lại phiếu PT)
            var debtPaymentCodes = new List<string>();
            if (debtPayment > 0 && isCompleted)
            {
                debtPaymentCodes = await CustomerDebtPaymentOps.ApplyAsync(
                    _context, customer.PartnerId, debtPayment, order.OrderId, req.PaymentMethod, finalOrderDate,
                    currentUserId, cancellationToken, $"Tiền thừa từ {order.OrderCode}");
            }

            await _context.SaveChangesAsync(cancellationToken);

            // Đơn đặt hàng: chốt SL đơn = SL hóa đơn → Hoàn thành; khách lấy thiếu thì (nếu chọn) tách đơn chờ cho phần còn lại
            TrxOrder? remainderBooking = null;
            if (booking != null && isCompleted)
            {
                var sourceDiscountBefore = booking.DiscountAmount;
                var remainder = SalesBookingOps.SettleWithInvoice(
                    _context,
                    booking,
                    calculatedItems.Select(c => new SalesBookingOps.InvoiceLine(
                        c.RequestItem.ProductId,
                        c.UnitId,
                        c.RequestItem.Quantity,
                        c.OriginalPrice,
                        c.DiscountType,
                        c.DiscountValue,
                        c.UnitPrice,
                        c.Rate)).ToList(),
                    new SalesBookingOps.InvoiceMoney(serverSubTotal, orderDiscountType, orderDiscountValue, orderDiscountAmount, finalTotal),
                    currentUserId);

                if (req.CreateRemainderBooking && remainder.Count > 0)
                {
                    // Tiền trả trước chưa trừ vào hóa đơn → chuyển sang đơn chờ (công nợ khách không đổi)
                    var leftoverDeposit = Math.Max(0, depositBefore - depositApplied);
                    remainderBooking = SalesBookingOps.BuildRemainderBooking(
                        booking, remainder, sourceDiscountBefore, orderDiscountAmount, leftoverDeposit,
                        await _codeGenerator.GenerateCodeAsync("BOOKING", settings, cancellationToken), currentUserId);
                    _context.TrxOrders.Add(remainderBooking);
                    if (leftoverDeposit > 0) booking.PaidAmount = Math.Max(0, (booking.PaidAmount ?? 0) - leftoverDeposit);
                }
                await _context.SaveChangesAsync(cancellationToken);
            }

            if (transaction != null)
            {
                await transaction.CommitAsync(cancellationToken);
            }

            var excessParts = new List<string>();
            if (debtPayment > 0)
                excessParts.Add($"Tiền thừa trả nợ cũ {debtPayment:N0} đ — phiếu thu {string.Join(", ", debtPaymentCodes)}");
            if (creditAmount > 0)
                excessParts.Add($"Tiền thừa tính vào công nợ {creditAmount:N0} đ");
            string excessNote = excessParts.Count > 0
                ? $" ({string.Join("; ", excessParts)}, dư nợ mới: {customer.CurrentDebt:N0} đ)"
                : (outstanding > 0 ? $" (Ghi nợ {outstanding:N0} đ, dư nợ mới: {customer.CurrentDebt:N0} đ)" : "");
            string stockIssueMsg = stockIssue != null ? $" kèm phiếu xuất kho {stockIssue.IssueCode}" : "";

            return Result<PosOrderResultDto>.Success(new PosOrderResultDto
            {
                OrderId = order.OrderId,
                OrderCode = order.OrderCode,
                PartnerId = customer.PartnerId,
                PartnerName = customer.PartnerName ?? "",
                SubTotal = serverSubTotal,
                DiscountType = orderDiscountType,
                DiscountValue = orderDiscountValue,
                DiscountAmount = orderDiscountAmount,
                TotalAmount = finalTotal,
                PaidAmount = totalPaid,
                DepositAmount = depositApplied,
                RemainderBookingId = remainderBooking?.OrderId,
                RemainderBookingCode = remainderBooking?.OrderCode,
                ChangeAmount = changeAmount,
                OutstandingAmount = outstanding,
                PaymentStatus = paymentStatus,
                Status = order.Status,
                OrderDate = order.OrderDate ?? VietnamTime.Now,
                StockIssueId = stockIssue?.StockIssueId,
                StockIssueCode = stockIssue?.IssueCode,
                CustomerCurrentDebt = customer.CurrentDebt ?? 0,
                DebtPaymentAmount = debtPayment,
                CreditAmount = creditAmount,
                Message =$"Tạo đơn hàng POS thành công{stockIssueMsg}!{excessNote}"
            });
        }
        catch
        {
            if (transaction != null)
            {
                await transaction.RollbackAsync(cancellationToken);
            }
            throw;
        }
    }

    /// <summary>Hồ sơ "Khách lẻ" dùng cho đơn POS không chọn khách (mã KH00000, chỉ thanh toán đủ, không ghi nợ).</summary>
    private async Task<MstBusinessPartner> GetOrCreateWalkInCustomerAsync(CancellationToken ct)
    {
        var walkIn = await _context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerCode == WalkInCustomerCode, ct);
        if (walkIn != null) return walkIn;
        walkIn = new MstBusinessPartner
        {
            PartnerCode = WalkInCustomerCode,
            PartnerName = "Khách lẻ",
            PartnerType = "CUSTOMER",
            CreditLimit = 0,
            CurrentDebt = 0,
            CurrentPayable = 0,
            IsActive = true,
            CreatedAt = VietnamTime.Now,
            CreatedBy = _currentUserService.UserId,
        };
        _context.MstBusinessPartners.Add(walkIn);
        await _context.SaveChangesAsync(ct);
        return walkIn;
    }

    public const string WalkInCustomerCode = "KH00000";
}
