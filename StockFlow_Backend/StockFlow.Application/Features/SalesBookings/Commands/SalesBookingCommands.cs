using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Application.Features.SalesBookings.Common;
using StockFlow.Application.Features.SalesBookings.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.SalesBookings.Commands;

/// <summary>Tạo (OrderId = null) hoặc sửa đơn đặt hàng. Không trừ tồn kho (BR-08).</summary>
public record SaveSalesBookingCommand(int? OrderId, SaveSalesBookingRequest Request) : IRequest<Result<SalesBookingSaveResultDto>>, IRetryOnConcurrencyConflict;

/// <summary>
/// Thao tác trạng thái: CANCEL (hủy đơn Phiếu tạm chưa tạo hóa đơn).
/// Hủy đơn có tiền trả trước: KeepDeposit = false → hủy phiếu thu (hoàn tiền cho khách);
/// true → giữ phiếu thu thành khoản khách trả trước chung (không gắn đơn), công nợ khách giữ nguyên.
/// </summary>
public record SalesBookingActionCommand(int OrderId, string Action, bool KeepDeposit = false) : IRequest<Result<bool>>, IRetryOnConcurrencyConflict;

/// <summary>Sửa nhanh ở màn Đặt hàng (không đổi hàng hóa / tiền): ghi chú, thời gian giao dự kiến</summary>
public record UpdateSalesBookingInfoCommand(int OrderId, string? Notes, DateTime? DeliveryDate) : IRequest<Result<bool>>;

/// <summary>Gộp nhiều đơn đặt hàng cùng khách, cùng chi nhánh, chưa giao (BR-09)</summary>
public record MergeSalesBookingsCommand(List<int> OrderIds) : IRequest<Result<SalesBookingSaveResultDto>>, IRetryOnConcurrencyConflict;

public class SaveSalesBookingCommandValidator : AbstractValidator<SaveSalesBookingCommand>
{
    public SaveSalesBookingCommandValidator()
    {
        RuleFor(x => x.Request.PartnerId).GreaterThan(0).WithMessage("Vui lòng chọn khách hàng đặt hàng.");
        RuleFor(x => x.Request.WarehouseId).GreaterThan(0).WithMessage("Vui lòng chọn chi nhánh xử lý đơn.");
        RuleFor(x => x.Request.Items).NotEmpty().WithMessage("Đơn đặt hàng phải có ít nhất 1 hàng hóa.");
        RuleForEach(x => x.Request.Items).ChildRules(i =>
        {
            i.RuleFor(l => l.ProductId).GreaterThan(0).WithMessage("Hàng hóa không hợp lệ.");
            i.RuleFor(l => l.Quantity).GreaterThan(0).WithMessage("Số lượng đặt phải lớn hơn 0.")
                // Cùng mốc với hóa đơn POS: mốc số lượng chung 10^12 (MoneyValidationConstants.MaxQuantity)
                .Must(StockQuantity.HasValidScale).WithMessage($"Số lượng có {StockQuantity.ScaleMessage}.")
                .LessThanOrEqualTo(MoneyValidationConstants.MaxQuantity)
                .WithMessage("Số lượng đặt vượt quá giới hạn 1.000.000.000.000.");
            i.RuleFor(l => l.OriginalPrice).GreaterThanOrEqualTo(0).WithMessage("Đơn giá không được âm.")
                .LessThanOrEqualTo(MoneyLimits.MaxUnitPrice).WithMessage(MoneyLimits.UnitPriceTooLargeMessage);
            i.RuleFor(l => l.DiscountValue).GreaterThanOrEqualTo(0).WithMessage("Giảm giá không được âm.");
        });
        // Tổng tiền lớn: báo rõ giới hạn thay vì lỗi 500 khi vượt cột tiền numeric(18,2)
        RuleFor(x => x.Request)
            .Must(r => r.Items == null || MoneyLimits.TotalIsWithin(r.Items.Select(i => (i.Quantity, i.OriginalPrice))))
            .WithMessage(MoneyLimits.TotalTooLargeMessage("đơn đặt hàng"));
        RuleFor(x => x.Request.DiscountValue).GreaterThanOrEqualTo(0).WithMessage("Giảm giá đơn không được âm.");
        RuleFor(x => x.Request.PaidAmount).GreaterThanOrEqualTo(0).WithMessage("Tiền khách trả trước không được âm.")
            .LessThanOrEqualTo(MoneyLimits.MaxAmount).WithMessage($"Tiền khách trả trước vượt quá giới hạn {MoneyLimits.MaxAmountText}.");
        RuleFor(x => x.Request.PaymentMethod)
            .Must(m => m is "CASH" or "VIETQR").WithMessage("Phương thức thanh toán chỉ gồm Tiền mặt hoặc Chuyển khoản.");
    }
}

public class SalesBookingCommandHandler :
    IRequestHandler<SaveSalesBookingCommand, Result<SalesBookingSaveResultDto>>,
    IRequestHandler<SalesBookingActionCommand, Result<bool>>,
    IRequestHandler<UpdateSalesBookingInfoCommand, Result<bool>>,
    IRequestHandler<MergeSalesBookingsCommand, Result<SalesBookingSaveResultDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ITransactionCodeGenerator _codeGenerator;
    private readonly ICurrentUserService _currentUser;

    public SalesBookingCommandHandler(IStockFlowDbContext context, ITransactionCodeGenerator codeGenerator, ICurrentUserService currentUser)
    {
        _context = context;
        _codeGenerator = codeGenerator;
        _currentUser = currentUser;
    }

    // ───────────────────────── Tạo / sửa ─────────────────────────
    public async Task<Result<SalesBookingSaveResultDto>> Handle(SaveSalesBookingCommand command, CancellationToken ct)
    {
        if (!_currentUser.UserId.HasValue) return Fail("Không xác định được người dùng đăng nhập.");
        var userId = _currentUser.UserId.Value;
        var req = command.Request;

        // Luôn nhận đơn đặt hàng, kể cả khi hết tồn (bỏ các tuỳ chọn đặt hàng 24/11/2026)
        var settings = await _context.MstOrderSettings.AsNoTracking().FirstOrDefaultAsync(s => s.SettingId == 1, ct) ?? new MstOrderSetting();

        TrxOrder? booking = null;
        if (command.OrderId.HasValue)
        {
            booking = await _context.TrxOrders.Include(o => o.DtlOrderItems)
                .FirstOrDefaultAsync(o => o.OrderId == command.OrderId.Value && o.OrderType == SalesBookingOps.OrderType, ct);
            if (booking == null) return Fail("Không tìm thấy đơn đặt hàng.");
            if (booking.Status != SalesBookingOps.Draft)
                return Fail($"Đơn {booking.OrderCode} đang ở trạng thái không cho phép sửa.");
            if (await _context.TrxOrders.AnyAsync(o => o.BookingOrderId == booking.OrderId && o.Status == "COMPLETED", ct))
                return Fail($"Đơn {booking.OrderCode} đã tạo hóa đơn giao hàng, không sửa được.");
            if (booking.WarehouseId.HasValue && !await _currentUser.HasWarehouseAccessAsync(booking.WarehouseId.Value, ct))
                return Fail("Bạn không có quyền sửa đơn đặt hàng của chi nhánh này.");
            if (booking.PartnerId != req.PartnerId && (booking.PaidAmount ?? 0) > 0)
                return Fail("Đơn đã có tiền khách trả trước, không đổi được khách hàng.");
        }

        var warehouse = await _context.MstWarehouses.AsNoTracking().FirstOrDefaultAsync(w => w.WarehouseId == req.WarehouseId, ct);
        if (warehouse == null || warehouse.IsActive == false) return Fail("Chi nhánh xử lý không tồn tại hoặc đã ngừng hoạt động.");
        if (!await _currentUser.HasWarehouseAccessAsync(req.WarehouseId, ct))
            return Fail($"Bạn không có quyền tạo đơn cho chi nhánh '{warehouse.WarehouseName}'.");

        var customer = await _context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerId == req.PartnerId, ct);
        if (customer == null || !(customer.PartnerType?.ToUpper() is "CUSTOMER" or "BOTH"))
            return Fail("Không tìm thấy khách hàng.");
        if (customer.IsActive == false) return Fail($"Khách hàng '{customer.PartnerName}' đang ngừng hoạt động.");

        var productIds = req.Items.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts.AsNoTracking().Include(p => p.BaseUnit)
            .Where(p => productIds.Contains(p.ProductId)).ToDictionaryAsync(p => p.ProductId, ct);
        foreach (var id in productIds)
        {
            if (!products.TryGetValue(id, out var p)) return Fail($"Hàng hóa ID {id} không tồn tại.");
            if (p.IsActive == false) return Fail($"Hàng '{p.ProductName}' ({p.ProductCode}) đã ngừng kinh doanh.");
        }

        // Đơn vị bán từng dòng (theo thứ tự req.Items): hệ số lấy từ thiết lập đơn vị của hàng
        var lineUnits = new List<(int UnitId, decimal Rate)>();
        var unitIdCache = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var i in req.Items)
        {
            var prod = products[i.ProductId];
            if (!SalesDiscount.IsValid(i.OriginalPrice, i.DiscountType, i.DiscountValue))
                return Fail($"Giảm giá của {prod.ProductCode} phải từ 0 đến 100% hoặc không vượt đơn giá, tối đa 2 chữ số thập phân.");
            var saleUnit = ProductSaleUnits.Find(prod, i.UnitName);
            if (saleUnit == null)
                return Fail($"Hàng '{prod.ProductName}' ({prod.ProductCode}) không có đơn vị \"{i.UnitName}\" trong thiết lập đơn vị tính.");
            lineUnits.Add((await ProductSaleUnits.UnitIdAsync(_context, prod, saleUnit, unitIdCache, ct), saleUnit.Rate));
        }

        // Tiền: giảm giá dòng theo VNĐ / % trên 1 đơn vị, rồi giảm giá đơn
        var lines = req.Items.Select((i, idx) =>
        {
            var type = string.Equals(i.DiscountType, "PERCENT", StringComparison.OrdinalIgnoreCase) ? "PERCENT" : "AMOUNT";
            var perUnit = type == "PERCENT"
                ? SalesDiscount.Percentage(i.OriginalPrice, i.DiscountValue)
                : i.DiscountValue;
            var unitPrice = i.OriginalPrice - perUnit;
            return new DtlOrderItem
            {
                ProductId = i.ProductId,
                UnitId = lineUnits[idx].UnitId,
                ConversionRate = lineUnits[idx].Rate,
                Quantity = i.Quantity,
                OriginalPrice = i.OriginalPrice,
                DiscountType = type,
                DiscountValue = type == "PERCENT" ? Math.Min(i.DiscountValue, 100) : perUnit,
                DiscountAmount = perUnit * i.Quantity,
                UnitPrice = unitPrice,
                LineTotal = Math.Round(unitPrice * i.Quantity, 2),
            };
        }).ToList();
        var subTotal = lines.Sum(l => l.LineTotal);
        var orderDiscType = string.Equals(req.DiscountType, "PERCENT", StringComparison.OrdinalIgnoreCase) ? "PERCENT" : "AMOUNT";
        if (!SalesDiscount.IsValid(subTotal, orderDiscType, req.DiscountValue))
            return Fail("Giảm giá đơn đặt phải từ 0 đến 100% hoặc không vượt tổng tiền hàng, tối đa 2 chữ số thập phân.");
        var orderDisc = orderDiscType == "PERCENT"
            ? SalesDiscount.Percentage(subTotal, req.DiscountValue)
            : req.DiscountValue;
        var total = subTotal - orderDisc;

        var alreadyPaid = booking?.PaidAmount ?? 0;
        if (alreadyPaid + req.PaidAmount > total)
            return Fail(req.PaidAmount > 0
                ? $"Tiền khách trả trước ({alreadyPaid + req.PaidAmount:N0}) vượt quá giá trị đơn ({total:N0})."
                : $"Giá trị đơn ({total:N0}) nhỏ hơn tiền khách đã trả trước ({alreadyPaid:N0}).");

        var now = VietnamTime.Now;
        var orderDate = now;
        if (booking != null) orderDate = booking.OrderDate ?? now;
        else if (req.OrderDate.HasValue)
        {
            orderDate = VietnamTime.From(req.OrderDate);
            if (VietnamTime.IsFuture(orderDate)) return Fail("Không được đặt hàng với thời gian trong tương lai.");
        }
        DateTime? deliveryDate = req.DeliveryDate.HasValue ? VietnamTime.From(req.DeliveryDate) : null;
        var deliveryError = VietnamTime.ValidateDelivery(deliveryDate, orderDate, booking?.DeliveryDate, true);
        if (deliveryError != null) return Fail(deliveryError);
        if (VietnamTime.Minute(deliveryDate) == VietnamTime.Minute(booking?.DeliveryDate))
            deliveryDate = booking?.DeliveryDate;

        using var tx = await _context.BeginTransactionAsync(ct);
        try
        {
            if (booking == null)
            {
                booking = new TrxOrder
                {
                    OrderCode = await _codeGenerator.GenerateCodeAsync("BOOKING", settings, ct),
                    OrderType = SalesBookingOps.OrderType,
                    Status = SalesBookingOps.Draft,
                    CreatedBy = userId,
                    OrderDate = orderDate,
                    PaidAmount = 0,
                };
                _context.TrxOrders.Add(booking);
            }
            else
            {
                _context.DtlOrderItems.RemoveRange(booking.DtlOrderItems);
                booking.DtlOrderItems.Clear();
                booking.UpdatedAt = now;
                booking.UpdatedBy = userId;
            }

            booking.PartnerId = customer.PartnerId;
            booking.WarehouseId = req.WarehouseId;
            booking.DeliveryDate = deliveryDate;
            booking.SubTotal = subTotal;
            booking.DiscountType = orderDiscType;
            booking.DiscountValue = orderDiscType == "PERCENT" ? Math.Min(req.DiscountValue, 100) : orderDisc;
            booking.DiscountAmount = orderDisc;
            booking.TotalAmount = total;
            booking.Notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim();
            foreach (var l in lines) booking.DtlOrderItems.Add(l);
            await _context.SaveChangesAsync(ct);

            if (req.PaidAmount > 0)
                await AddDepositAsync(booking, customer, req.PaidAmount, req.PaymentMethod, userId, ct);

            // Đơn đặt không có công nợ phải thu; tiền trả trước nằm ở PaidAmount
            booking.OutstandingAmount = 0;
            booking.PaymentStatus = (booking.PaidAmount ?? 0) <= 0 ? "UNPAID" : (booking.PaidAmount >= total ? "PAID" : "PARTIAL");
            await _context.SaveChangesAsync(ct);
            if (tx != null) await tx.CommitAsync(ct);

            return Result.Success(new SalesBookingSaveResultDto(booking.OrderId, booking.OrderCode ?? "", booking.Status ?? "", total, booking.PaidAmount ?? 0));
        }
        catch
        {
            if (tx != null) await tx.RollbackAsync(ct);
            throw;
        }
    }

    /// <summary>Phiếu thu tiền khách trả trước: giảm công nợ khách ngay (khách đang trả trước cho đơn)</summary>
    private async Task AddDepositAsync(TrxOrder booking, MstBusinessPartner customer, decimal amount, string method, int userId, CancellationToken ct)
    {
        var count = await _context.TrxFinancialTransactions
            .CountAsync(t => t.ReferenceType == "SALES_ORDER" && t.ReferenceId == booking.OrderId && t.TxType == "RECEIPT", ct);
        _context.TrxFinancialTransactions.Add(new TrxFinancialTransaction
        {
            PartnerId = customer.PartnerId,
            TxType = "RECEIPT",
            TxCode = count == 0 ? $"TT{booking.OrderCode}" : $"TT{booking.OrderCode}-{count}",
            Amount = amount,
            PaymentMethod = method,
            ReferenceType = "SALES_ORDER",
            ReferenceId = booking.OrderId,
            TransactionDate = VietnamTime.Now,
            CreatedBy = userId,
            Status = "COMPLETED",
        });
        booking.PaidAmount = (booking.PaidAmount ?? 0) + amount;
        customer.CurrentDebt = (customer.CurrentDebt ?? 0) - amount;
    }

    // ───────────────────────── Hủy đơn ─────────────────────────
    public async Task<Result<bool>> Handle(SalesBookingActionCommand command, CancellationToken ct)
    {
        if (!_currentUser.UserId.HasValue) return Result.Failure<bool>("Không xác định được người dùng đăng nhập.");
        var userId = _currentUser.UserId.Value;

        var booking = await _context.TrxOrders.Include(o => o.Partner)
            .FirstOrDefaultAsync(o => o.OrderId == command.OrderId && o.OrderType == SalesBookingOps.OrderType, ct);
        if (booking == null) return Result.Failure<bool>("Không tìm thấy đơn đặt hàng.");
        if (booking.WarehouseId.HasValue && !await _currentUser.HasWarehouseAccessAsync(booking.WarehouseId.Value, ct))
            return Result.Failure<bool>("Bạn không có quyền thao tác đơn đặt hàng của chi nhánh này.");

        var hasInvoice = await _context.TrxOrders.AnyAsync(o => o.BookingOrderId == booking.OrderId && o.Status == "COMPLETED", ct);
        switch (command.Action.ToUpperInvariant())
        {
            case "CANCEL":
                if (!SalesBookingOps.IsOpen(booking.Status)) return Result.Failure<bool>($"Đơn {booking.OrderCode} đã hoàn thành hoặc đã hủy.");
                if (hasInvoice)
                    return Result.Failure<bool>($"Đơn {booking.OrderCode} đã tạo hóa đơn giao hàng. Dùng \"Kết thúc\" để dừng giao phần còn lại.");
                var deposits = await _context.TrxFinancialTransactions
                    .Where(t => t.ReferenceType == "SALES_ORDER" && t.ReferenceId == booking.OrderId && t.Status != "CANCELLED")
                    .ToListAsync(ct);
                if (command.KeepDeposit)
                {
                    // Giữ tiền: phiếu thu thành khoản khách trả trước chung (giống phiếu thu không gắn hóa đơn),
                    // công nợ khách giữ nguyên (đang âm = khách trả trước), trừ dần vào hóa đơn sau
                    foreach (var d in deposits)
                    {
                        d.ReferenceType = null;
                        d.ReferenceId = null;
                        d.Description = string.IsNullOrWhiteSpace(d.Description)
                            ? $"Tiền trả trước của đơn {booking.OrderCode} (đơn đã hủy)"
                            : d.Description;
                    }
                }
                else
                {
                    // Hoàn tiền cho khách: hủy phiếu thu, công nợ tăng lại
                    foreach (var d in deposits) d.Status = "CANCELLED";
                    if (booking.Partner != null) booking.Partner.CurrentDebt = (booking.Partner.CurrentDebt ?? 0) + deposits.Sum(d => d.Amount ?? 0);
                }
                booking.PaidAmount = 0;
                booking.PaymentStatus = "UNPAID";
                booking.Status = SalesBookingOps.Cancelled;
                break;

            default:
                return Result.Failure<bool>("Thao tác không hợp lệ.");
        }

        booking.UpdatedAt = VietnamTime.Now;
        booking.UpdatedBy = userId;
        await _context.SaveChangesAsync(ct);
        return Result.Success(true);
    }

    // ───────────────────────── Sửa ghi chú / ngày giao ─────────────────────────
    public async Task<Result<bool>> Handle(UpdateSalesBookingInfoCommand command, CancellationToken ct)
    {
        if (!_currentUser.UserId.HasValue) return Result.Failure<bool>("Không xác định được người dùng đăng nhập.");
        var booking = await _context.TrxOrders
            .FirstOrDefaultAsync(o => o.OrderId == command.OrderId && o.OrderType == SalesBookingOps.OrderType, ct);
        if (booking == null) return Result.Failure<bool>("Không tìm thấy đơn đặt hàng.");
        if (booking.Status == SalesBookingOps.Cancelled) return Result.Failure<bool>($"Đơn {booking.OrderCode} đã hủy.");
        if (booking.WarehouseId.HasValue && !await _currentUser.HasWarehouseAccessAsync(booking.WarehouseId.Value, ct))
            return Result.Failure<bool>("Bạn không có quyền sửa đơn đặt hàng của chi nhánh này.");

        DateTime? delivery = command.DeliveryDate.HasValue ? VietnamTime.From(command.DeliveryDate) : null;
        var error = VietnamTime.ValidateDelivery(delivery, booking.OrderDate, booking.DeliveryDate, SalesBookingOps.IsOpen(booking.Status));
        if (error != null) return Result.Failure<bool>(error);
        booking.Notes = string.IsNullOrWhiteSpace(command.Notes) ? null : command.Notes.Trim();
        if (VietnamTime.Minute(delivery) != VietnamTime.Minute(booking.DeliveryDate))
            booking.DeliveryDate = delivery;
        booking.UpdatedAt = VietnamTime.Now;
        booking.UpdatedBy = _currentUser.UserId.Value;
        await _context.SaveChangesAsync(ct);
        return Result.Success(true);
    }

    // ───────────────────────── Gộp đơn ─────────────────────────
    public async Task<Result<SalesBookingSaveResultDto>> Handle(MergeSalesBookingsCommand command, CancellationToken ct)
    {
        if (!_currentUser.UserId.HasValue) return Fail("Không xác định được người dùng đăng nhập.");
        var userId = _currentUser.UserId.Value;
        var ids = command.OrderIds.Distinct().ToList();
        if (ids.Count < 2) return Fail("Cần chọn ít nhất 2 đơn đặt hàng để gộp.");

        var sources = await _context.TrxOrders.Include(o => o.DtlOrderItems)
            .Where(o => ids.Contains(o.OrderId) && o.OrderType == SalesBookingOps.OrderType)
            .OrderBy(o => o.OrderDate).ThenBy(o => o.OrderId)
            .ToListAsync(ct);
        if (sources.Count != ids.Count) return Fail("Có đơn đặt hàng không tồn tại.");
        var bad = sources.FirstOrDefault(o => o.Status != SalesBookingOps.Draft);
        if (bad != null) return Fail($"Đơn {bad.OrderCode} không gộp được: chỉ gộp đơn ở trạng thái Phiếu tạm.");
        if (sources.Select(o => o.PartnerId).Distinct().Count() > 1) return Fail("Chỉ gộp được các đơn của cùng 1 khách hàng (BR-09).");
        if (sources.Select(o => o.WarehouseId).Distinct().Count() > 1) return Fail("Chỉ gộp được các đơn cùng chi nhánh xử lý.");
        var warehouseId = sources[0].WarehouseId!.Value;
        if (!await _currentUser.HasWarehouseAccessAsync(warehouseId, ct)) return Fail("Bạn không có quyền gộp đơn của chi nhánh này.");
        if (await _context.TrxOrders.AnyAsync(o => o.BookingOrderId.HasValue && ids.Contains(o.BookingOrderId.Value) && o.Status == "COMPLETED", ct))
            return Fail("Có đơn đã tạo hóa đơn giao hàng, không gộp được.");

        var settings = await _context.MstOrderSettings.AsNoTracking().FirstOrDefaultAsync(s => s.SettingId == 1, ct) ?? new MstOrderSetting();
        var now = VietnamTime.Now;

        using var tx = await _context.BeginTransactionAsync(ct);
        try
        {
            // Hàng trùng (cùng mã, cùng giá bán) cộng dồn số lượng
            var items = sources.SelectMany(o => o.DtlOrderItems)
                .GroupBy(i => new { i.ProductId, i.UnitId, i.ConversionRate, i.OriginalPrice, Price = i.UnitPrice ?? 0, i.DiscountType, i.DiscountValue })
                .Select(g => new DtlOrderItem
                {
                    ProductId = g.Key.ProductId,
                    UnitId = g.Key.UnitId,
                    ConversionRate = g.Key.ConversionRate,
                    OriginalPrice = g.Key.OriginalPrice,
                    DiscountType = g.Key.DiscountType,
                    DiscountValue = g.Key.DiscountValue,
                    Quantity = g.Sum(x => x.Quantity ?? 0),
                    DiscountAmount = g.Sum(x => x.DiscountAmount),
                    UnitPrice = g.Key.Price,
                    LineTotal = g.Sum(x => x.LineTotal),
                }).ToList();
            var subTotal = items.Sum(i => i.LineTotal);
            var discount = Math.Min(subTotal, sources.Sum(o => o.DiscountAmount));
            var paid = sources.Sum(o => o.PaidAmount ?? 0);

            var merged = new TrxOrder
            {
                OrderCode = await _codeGenerator.GenerateCodeAsync("BOOKING", settings, ct),
                OrderType = SalesBookingOps.OrderType,
                Status = SalesBookingOps.Draft,
                PartnerId = sources[0].PartnerId,
                WarehouseId = warehouseId,
                OrderDate = now,
                DeliveryDate = sources.Select(o => o.DeliveryDate).Where(d => !VietnamTime.Before(d, now)).Min(),
                CreatedBy = userId,
                SubTotal = subTotal,
                DiscountType = "AMOUNT",
                DiscountValue = discount,
                DiscountAmount = discount,
                TotalAmount = subTotal - discount,
                PaidAmount = paid,
                OutstandingAmount = 0,
                PaymentStatus = paid <= 0 ? "UNPAID" : (paid >= subTotal - discount ? "PAID" : "PARTIAL"),
                Notes = string.Join(" | ", sources.Select(o => o.Notes).Where(n => !string.IsNullOrWhiteSpace(n))) is { Length: > 0 } n
                    ? TextLengthRules.Truncate(n) : null,
            };
            foreach (var i in items) merged.DtlOrderItems.Add(i);
            _context.TrxOrders.Add(merged);
            await _context.SaveChangesAsync(ct);

            // Phiếu thu trả trước của các đơn gốc chuyển sang đơn mới (mã phiếu thu giữ nguyên)
            var deposits = await _context.TrxFinancialTransactions
                .Where(t => t.ReferenceType == "SALES_ORDER" && t.ReferenceId.HasValue && ids.Contains(t.ReferenceId.Value))
                .ToListAsync(ct);
            foreach (var d in deposits) d.ReferenceId = merged.OrderId;

            foreach (var o in sources)
            {
                o.Status = SalesBookingOps.Cancelled;
                o.ConsolidatedIntoOrderId = merged.OrderId;
                o.PaidAmount = 0;
                o.PaymentStatus = "UNPAID";
                o.UpdatedAt = now;
                o.UpdatedBy = userId;
            }

            await _context.SaveChangesAsync(ct);
            if (tx != null) await tx.CommitAsync(ct);
            return Result.Success(new SalesBookingSaveResultDto(merged.OrderId, merged.OrderCode ?? "", merged.Status ?? "", merged.TotalAmount ?? 0, paid));
        }
        catch
        {
            if (tx != null) await tx.RollbackAsync(ct);
            throw;
        }
    }

    private static Result<SalesBookingSaveResultDto> Fail(string message) => Result.Failure<SalesBookingSaveResultDto>(message);
}
