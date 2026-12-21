using StockFlow.Application.Features.Purchases.Helpers;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.Production.Helpers;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.PurchaseOrders.DTOs;
using StockFlow.Application.Features.PurchaseOrders.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PurchaseOrders.Commands;

public record CreatePurchaseOrderCommand(CreatePurchaseOrderRequest Request) : IRequest<Result<int>>;
public record UpdatePurchaseOrderCommand(int PoId, UpdatePurchaseOrderRequest Request) : IRequest<Result<int>>;
/// <summary>Hủy phiếu đặt. KeepDeposit: tiền trả trước còn lại giữ làm khoản trả trước chung cho NCC (false = NCC hoàn tiền).</summary>
public record CancelPurchaseOrderCommand(int PoId, bool KeepDeposit = true) : IRequest<Result<bool>>;
/// <summary>Kết thúc phiếu đang nhập một phần: không nhập thêm phần còn thiếu.</summary>
public record FinishPurchaseOrderCommand(int PoId) : IRequest<Result<bool>>;

public record UpdatePurchaseOrderNotesCommand(int PoId, string? Notes) : IRequest<Result<bool>>;
/// <summary>Gộp các phiếu chưa nhập hàng, cùng NCC và cùng kho thành 1 phiếu mới; trả về PoId phiếu mới.</summary>
public record MergePurchaseOrdersCommand(List<int> PoIds) : IRequest<Result<int>>;

public class CreatePurchaseOrderCommandValidator : AbstractValidator<CreatePurchaseOrderCommand>
{
    public const int MaxNotesLength = 500;
    public const int MaxCodeLength = DocumentCode.MaxLength;

    public CreatePurchaseOrderCommandValidator()
    {
        RuleFor(x => x.Request.Notes)
            .Must(n => string.IsNullOrEmpty(n) || n.Trim().Length <= MaxNotesLength)
            .WithMessage($"Ghi chú không được vượt quá {MaxNotesLength} ký tự.");

        RuleFor(x => x.Request.PoCode)
            .Must(c => string.IsNullOrWhiteSpace(c) || c.Trim().Length <= MaxCodeLength)
            .WithMessage($"Mã phiếu đặt hàng nhập không được vượt quá {MaxCodeLength} ký tự.");
    }
}

public class UpdatePurchaseOrderCommandValidator : AbstractValidator<UpdatePurchaseOrderCommand>
{
    public UpdatePurchaseOrderCommandValidator()
    {
        RuleFor(x => x.Request.Notes)
            .Must(n => string.IsNullOrEmpty(n) || n.Trim().Length <= CreatePurchaseOrderCommandValidator.MaxNotesLength)
            .WithMessage($"Ghi chú không được vượt quá {CreatePurchaseOrderCommandValidator.MaxNotesLength} ký tự.");
    }
}

public class UpdatePurchaseOrderNotesCommandValidator : AbstractValidator<UpdatePurchaseOrderNotesCommand>
{
    public UpdatePurchaseOrderNotesCommandValidator()
    {
        RuleFor(x => x.Notes)
            .Must(n => string.IsNullOrEmpty(n) || n.Trim().Length <= CreatePurchaseOrderCommandValidator.MaxNotesLength)
            .WithMessage($"Ghi chú không được vượt quá {CreatePurchaseOrderCommandValidator.MaxNotesLength} ký tự.");
    }
}

public class PurchaseOrderCommandHandler :
    IRequestHandler<CreatePurchaseOrderCommand, Result<int>>,
    IRequestHandler<UpdatePurchaseOrderCommand, Result<int>>,
    IRequestHandler<CancelPurchaseOrderCommand, Result<bool>>,
    IRequestHandler<FinishPurchaseOrderCommand, Result<bool>>,
    IRequestHandler<UpdatePurchaseOrderNotesCommand, Result<bool>>,
    IRequestHandler<MergePurchaseOrdersCommand, Result<int>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public PurchaseOrderCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    private static string? ValidateDeposit(decimal paid, decimal alreadyPaid, string status, decimal total, string? method)
    {
        if (status is not (PurchaseOrderHelper.Draft or PurchaseOrderHelper.Ordered))
            return "Trạng thái phiếu đặt hàng nhập không hợp lệ.";
        if (PurchaseValidation.Payment(paid, method) is string error) return error;
        if (status != PurchaseOrderHelper.Ordered && (paid > 0 || alreadyPaid > 0))
            return alreadyPaid > 0
                ? "Phiếu đã trả trước cho nhà cung cấp, không chuyển về phiếu tạm được."
                : "Phiếu tạm chưa ghi nhận tiền trả nhà cung cấp. Hãy bấm \"Đặt hàng\" để trả trước.";
        if (alreadyPaid > total)
            return $"Tổng tiền phiếu đặt ({total:N0} đ) nhỏ hơn số đã trả trước nhà cung cấp ({alreadyPaid:N0} đ).";
        return null;
    }

    private async Task<string?> CheckPaymentBalanceAsync(int partnerId, decimal amount, CancellationToken ct)
    {
        if (amount <= 0) return null;
        var supplier = await _context.MstBusinessPartners.FirstAsync(p => p.PartnerId == partnerId, ct);
        return PurchasePricing.ValidatePayableIncrease(supplier.CurrentPayable, -amount);
    }

    private async Task RecordPaymentAsync(TrxPurchaseOrder po, decimal paid, decimal remaining, string? method, int userId, CancellationToken ct)
    {
        var deposit = Math.Min(paid, remaining);
        if (deposit > 0)
            await PurchaseOrderDeposit.AddAsync(_context, po, deposit, method, userId, ct);
        if (paid > deposit)
        {
            var partner = await _context.MstBusinessPartners.FirstAsync(p => p.PartnerId == po.PartnerId, ct);
            await SupplierExcessPayment.RecordAsync(_context, partner, paid - deposit, method, VietnamTime.Now, userId, po.PoCode, null, ct);
        }
    }

    private async Task<string?> ValidateReferencesAsync(int warehouseId, int partnerId, List<PurchaseOrderItemRequest> items, CancellationToken ct)
    {
        var partner = await _context.MstBusinessPartners.AsNoTracking()
            .FirstOrDefaultAsync(p => p.PartnerId == partnerId, ct);
        if (partner == null || partner.PartnerType == null ||
            !(partner.PartnerType.Equals("SUPPLIER", StringComparison.OrdinalIgnoreCase) ||
              partner.PartnerType.Equals("BOTH", StringComparison.OrdinalIgnoreCase)))
            return "Không tìm thấy nhà cung cấp.";

        var productIds = items.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts.AsNoTracking()
            .Where(p => productIds.Contains(p.ProductId)).ToListAsync(ct);
        if (products.Count != productIds.Count) return "Một số hàng hóa trong phiếu không tồn tại trong danh mục.";
        var warehouse = await _context.MstWarehouses.AsNoTracking().FirstOrDefaultAsync(w => w.WarehouseId == warehouseId, ct);
        return PurchaseValidation.Active(warehouse, partner, products);
    }

    public async Task<Result<int>> Handle(CreatePurchaseOrderCommand command, CancellationToken ct)
    {
        var req = command.Request;
        if (!_currentUser.UserId.HasValue) return Result.Failure<int>("Không xác định được người dùng đăng nhập.");

        var itemError = PurchaseOrderHelper.ValidateItems(req.Items);
        if (itemError != null) return Result.Failure<int>(itemError);

        if (req.MrpRunId is int runId)
        {
            if (req.WarehouseId is not > 0)
                return Result.Failure<int>("Vui lòng chọn kho nhận hàng từ lần tính MRP.");
            var (run, scope, accessError) = await MrpRunAccess.LoadAsync(_context, _currentUser, runId, ct);
            if (run == null) return Result.Failure<int>(accessError!);
            if (!scope.Contains(req.WarehouseId.Value))
                return Result.Failure<int>("Kho nhận hàng không thuộc lần tính MRP. Vui lòng chọn lại kho.");
        }

        int warehouseId;
        if (req.WarehouseId is > 0)
        {
            warehouseId = req.WarehouseId.Value;
        }
        else
        {
            var authorized = await _currentUser.GetAuthorizedWarehouseIdsAsync(ct);
            if (authorized.Count == 0) return Result.Failure<int>("Bạn chưa được phân quyền kho nào.");
            warehouseId = authorized[0];
        }
        if (!await _currentUser.HasWarehouseAccessAsync(warehouseId, ct))
            return Result.Failure<int>("Bạn không có quyền đặt hàng cho kho này.");


        var refError = await ValidateReferencesAsync(warehouseId, req.PartnerId, req.Items, ct);
        if (refError != null) return Result.Failure<int>(refError);

        string code;
        if (DocumentCode.Validate(req.PoCode, "PDN", "Mã phiếu đặt hàng nhập") is { } codeError)
            return Result.Failure<int>(codeError);
        if (string.IsNullOrWhiteSpace(req.PoCode))
        {
            code = await PurchaseOrderHelper.NextCodeAsync(_context, ct);
        }
        else
        {
            code = req.PoCode.Trim().ToUpperInvariant();
            if (await _context.TrxPurchaseOrders.AnyAsync(p => p.PoCode!.Trim().ToUpper() == code, ct))
                return Result.Failure<int>($"Mã phiếu đặt hàng nhập '{code}' đã tồn tại.");
        }

        var orderDate = VietnamTime.From(req.OrderDate);
        if (VietnamTime.IsFuture(orderDate))
            return Result.Failure<int>("Thời gian đặt hàng nhập không được ở tương lai.");
        var expectedError = PurchaseOrderHelper.ValidateExpectedDate(req.ExpectedDate, orderDate);
        if (expectedError != null) return Result.Failure<int>(expectedError);

        var (discount, total) = PurchaseOrderHelper.ComputeTotal(req.Items, req.DiscountAmount);
        var totalLimitError = StockFlow.Application.Features.Purchases.Helpers.PurchasePricing.ValidateTotalAmount(total + discount, total);
        if (totalLimitError != null) return Result.Failure<int>(totalLimitError);

        if (req.DiscountAmount != discount)
            return Result.Failure<int>("Giảm giá phiếu không được âm hoặc vượt tổng tiền hàng.");
        var status = req.Status?.Trim().ToUpperInvariant() ?? "";
        var depositError = ValidateDeposit(req.PaidAmount, 0, status, total, req.PaymentMethod);
        if (depositError != null) return Result.Failure<int>(depositError);
        if (await CheckPaymentBalanceAsync(req.PartnerId, req.PaidAmount, ct) is string balanceError)
            return Result.Failure<int>(balanceError);

        var po = new TrxPurchaseOrder
        {
            PoCode = code,
            PartnerId = req.PartnerId,
            WarehouseId = warehouseId,
            Status = status,
            OrderDate = orderDate,
            ExpectedDate = req.ExpectedDate,
            DiscountAmount = discount,
            TotalAmount = total,
            Notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim(),
            CreatedBy = _currentUser.UserId.Value,
        };
        PurchaseOrderHelper.ReplaceItems(_context, po, req.Items);
        _context.TrxPurchaseOrders.Add(po);

        using var transaction = await _context.BeginTransactionAsync(ct);
        try
        {
            await _context.SaveChangesAsync(ct);
            // Trả trước cho NCC ngay lúc đặt hàng (cần PoId để gắn giao dịch)
            if (req.PaidAmount > 0)
            {
                await RecordPaymentAsync(po, req.PaidAmount, total, req.PaymentMethod, _currentUser.UserId.Value, ct);
                await _context.SaveChangesAsync(ct);
            }
            if (transaction != null) await transaction.CommitAsync(ct);
        }
        catch
        {
            if (transaction != null) await transaction.RollbackAsync(ct);
            throw;
        }
        return Result.Success(po.PoId);
    }

    private async Task<(TrxPurchaseOrder? Po, string? Error)> LoadAsync(int poId, CancellationToken ct)
    {
        var po = await _context.TrxPurchaseOrders
            .Include(p => p.DtlPurchaseOrderItems)
            .FirstOrDefaultAsync(p => p.PoId == poId, ct);
        if (po == null) return (null, "Không tìm thấy phiếu đặt hàng nhập.");
        if (!await _currentUser.HasWarehouseAccessAsync(po.WarehouseId, ct))
            return (null, "Bạn không có quyền thao tác trên kho của phiếu này.");
        return (po, null);
    }

    private Task<bool> HasActiveReceiptsAsync(int poId, CancellationToken ct) =>
        _context.TrxGoodsReceipts.AnyAsync(r => r.PurchaseOrderId == poId && r.Status != "CANCELLED", ct);

    public async Task<Result<int>> Handle(UpdatePurchaseOrderCommand command, CancellationToken ct)
    {
        var req = command.Request;
        using var transaction = await _context.BeginTransactionAsync(ct);
        await _context.AcquireTransactionLockAsync($"purchase-order:{command.PoId}", ct);
        var (po, error) = await LoadAsync(command.PoId, ct);
        if (po == null) return Result.Failure<int>(error!);

        if (po.Status != PurchaseOrderHelper.Draft && po.Status != PurchaseOrderHelper.Ordered)
            return Result.Failure<int>("Chỉ sửa được phiếu tạm hoặc phiếu đã đặt hàng chưa nhập.");

        if (await HasActiveReceiptsAsync(po.PoId, ct))
            return Result.Failure<int>("Phiếu đã có phiếu nhập liên kết, không thể sửa.");

        var itemError = PurchaseOrderHelper.ValidateItems(req.Items);
        if (itemError != null) return Result.Failure<int>(itemError);
        var refError = await ValidateReferencesAsync(po.WarehouseId, req.PartnerId, req.Items, ct);
        if (refError != null) return Result.Failure<int>(refError);

        var orderDate = VietnamTime.From(req.OrderDate);
        if (VietnamTime.IsFuture(orderDate))
            return Result.Failure<int>("Thời gian đặt hàng nhập không được ở tương lai.");
        var expectedError = PurchaseOrderHelper.ValidateExpectedDate(req.ExpectedDate, orderDate);
        if (expectedError != null) return Result.Failure<int>(expectedError);

        var (discount, total) = PurchaseOrderHelper.ComputeTotal(req.Items, req.DiscountAmount);
        var totalLimitError = StockFlow.Application.Features.Purchases.Helpers.PurchasePricing.ValidateTotalAmount(total + discount, total);
        if (totalLimitError != null) return Result.Failure<int>(totalLimitError);

        if (req.DiscountAmount != discount)
            return Result.Failure<int>("Giảm giá phiếu không được âm hoặc vượt tổng tiền hàng.");
        var status = req.Status?.Trim().ToUpperInvariant() ?? "";
        // Phiếu chưa có phiếu nhập nên toàn bộ tiền trả trước còn nằm trên phiếu đặt
        if (await PurchaseOrderDeposit.ValidateAsync(_context, po, ct) is string depositIssue)
            return Result.Failure<int>(depositIssue);
        var alreadyPaid = await PurchaseOrderDeposit.RemainingAsync(_context, po.PoId, ct);
        var depositError = ValidateDeposit(req.PaidAmount, alreadyPaid, status, total, req.PaymentMethod);
        if (depositError != null) return Result.Failure<int>(depositError);
        if (alreadyPaid > 0 && po.PartnerId != req.PartnerId)
            return Result.Failure<int>("Phiếu đã trả trước, không được đổi nhà cung cấp. Vui lòng đối chiếu khoản trả trước.");
        if (await CheckPaymentBalanceAsync(req.PartnerId, req.PaidAmount, ct) is string balanceError)
            return Result.Failure<int>(balanceError);
        if (!_currentUser.UserId.HasValue) return Result.Failure<int>("Không xác định được người dùng đăng nhập.");

        try
        {

            po.PartnerId = req.PartnerId;
            po.OrderDate = orderDate;
            po.ExpectedDate = req.ExpectedDate;
            po.Status = status;
            po.DiscountAmount = discount;
            po.TotalAmount = total;
            po.Notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim();
            po.UpdatedAt = VietnamTime.Now;
            po.UpdatedBy = _currentUser.UserId;
            PurchaseOrderHelper.ReplaceItems(_context, po, req.Items);
            await _context.SaveChangesAsync(ct);

            // Trả thêm cho NCC khi lưu sửa phiếu (giống "Khách trả thêm" khi sửa đơn đặt hàng bán)
            if (req.PaidAmount > 0)
            {
                await RecordPaymentAsync(po, req.PaidAmount, total - alreadyPaid, req.PaymentMethod, _currentUser.UserId.Value, ct);
                await _context.SaveChangesAsync(ct);
            }
            if (transaction != null) await transaction.CommitAsync(ct);
        }
        catch
        {
            if (transaction != null) await transaction.RollbackAsync(ct);
            throw;
        }
        return Result.Success(po.PoId);
    }

    public async Task<Result<bool>> Handle(CancelPurchaseOrderCommand command, CancellationToken ct)
    {
        using var transaction = await _context.BeginTransactionAsync(ct);
        await _context.AcquireTransactionLockAsync($"purchase-order:{command.PoId}", ct);
        var (po, error) = await LoadAsync(command.PoId, ct);
        if (po == null) return Result.Failure<bool>(error!);

        if (po.Status == PurchaseOrderHelper.Cancelled) return Result.Failure<bool>("Phiếu đã hủy trước đó.");
        if (await HasActiveReceiptsAsync(po.PoId, ct))
            return Result.Failure<bool>("Phiếu đã có phiếu nhập liên kết. Hãy hủy các phiếu nhập đó trước.");

        // Tiền đã trả trước NCC: giữ làm khoản trả trước chung hoặc NCC hoàn lại
        if (!command.KeepDeposit)
        {
            var amount = await PurchaseOrderDeposit.RemainingAsync(_context, po.PoId, ct);
            var partner = await _context.MstBusinessPartners.FirstOrDefaultAsync(p => p.PartnerId == po.PartnerId, ct);
            if (partner == null) return Result.Failure<bool>("Không tìm thấy nhà cung cấp.");
            if (PurchasePricing.ValidatePayableIncrease(partner.CurrentPayable, amount) is string balanceError)
                return Result.Failure<bool>(balanceError);
        }
        if (await PurchaseOrderDeposit.ValidateAsync(_context, po, ct) is string depositIssue)
            return Result.Failure<bool>(depositIssue);
        await PurchaseOrderDeposit.ReleaseAsync(_context, po, command.KeepDeposit, ct);
        po.Status = PurchaseOrderHelper.Cancelled;
        po.UpdatedAt = VietnamTime.Now;
        po.UpdatedBy = _currentUser.UserId;
        await _context.SaveChangesAsync(ct);
        if (transaction != null) await transaction.CommitAsync(ct);
        return Result.Success(true);
    }

    public async Task<Result<bool>> Handle(FinishPurchaseOrderCommand command, CancellationToken ct)
    {
        using var transaction = await _context.BeginTransactionAsync(ct);
        await _context.AcquireTransactionLockAsync($"purchase-order:{command.PoId}", ct);
        var (po, error) = await LoadAsync(command.PoId, ct);
        if (po == null) return Result.Failure<bool>(error!);

        if (po.Status != PurchaseOrderHelper.Partial)
            return Result.Failure<bool>("Chỉ kết thúc được phiếu đang nhập một phần.");

        // Phần trả trước chưa trừ hết vào phiếu nhập: giữ làm khoản trả trước chung cho NCC (công nợ NCC không đổi)
        if (await PurchaseOrderDeposit.ValidateAsync(_context, po, ct) is string depositIssue)
            return Result.Failure<bool>(depositIssue);
        await PurchaseOrderDeposit.ReleaseAsync(_context, po, keep: true, ct);
        po.Status = PurchaseOrderHelper.Completed;
        po.UpdatedAt = VietnamTime.Now;
        po.UpdatedBy = _currentUser.UserId;
        await _context.SaveChangesAsync(ct);
        if (transaction != null) await transaction.CommitAsync(ct);
        return Result.Success(true);
    }

    public async Task<Result<bool>> Handle(UpdatePurchaseOrderNotesCommand command, CancellationToken ct)
    {
        var (po, error) = await LoadAsync(command.PoId, ct);
        if (po == null) return Result.Failure<bool>(error!);
        if (po.Status == PurchaseOrderHelper.Cancelled) return Result.Failure<bool>("Phiếu đã hủy, không thể sửa.");

        po.Notes = string.IsNullOrWhiteSpace(command.Notes) ? null : command.Notes.Trim();
        po.UpdatedAt = VietnamTime.Now;
        po.UpdatedBy = _currentUser.UserId;
        await _context.SaveChangesAsync(ct);
        return Result.Success(true);
    }

    public async Task<Result<int>> Handle(MergePurchaseOrdersCommand command, CancellationToken ct)
    {
        if (!_currentUser.UserId.HasValue) return Result.Failure<int>("Không xác định được người dùng đăng nhập.");

        var ids = (command.PoIds ?? new List<int>()).Distinct().ToList();
        if (ids.Count < 2) return Result.Failure<int>("Cần chọn ít nhất 2 phiếu để gộp.");

        using var transaction = await _context.BeginTransactionAsync(ct);
        foreach (var id in ids.OrderBy(id => id))
            await _context.AcquireTransactionLockAsync($"purchase-order:{id}", ct);
        var sources = await _context.TrxPurchaseOrders
            .Include(p => p.DtlPurchaseOrderItems)
            .Where(p => ids.Contains(p.PoId))
            .OrderBy(p => p.PoId)
            .ToListAsync(ct);
        if (sources.Count != ids.Count) return Result.Failure<int>("Không tìm thấy một số phiếu đã chọn.");

        foreach (var po in sources)
        {
            if (!await _currentUser.HasWarehouseAccessAsync(po.WarehouseId, ct))
                return Result.Failure<int>($"Bạn không có quyền thao tác trên kho của phiếu {po.PoCode}.");
            if (po.Status != PurchaseOrderHelper.Draft && po.Status != PurchaseOrderHelper.Ordered)
                return Result.Failure<int>($"Phiếu {po.PoCode} không gộp được: chỉ gộp phiếu tạm hoặc phiếu đã đặt hàng chưa nhập.");
            if (await PurchaseOrderDeposit.ValidateAsync(_context, po, ct) is string depositIssue)
                return Result.Failure<int>(depositIssue);
            if (await HasActiveReceiptsAsync(po.PoId, ct))
                return Result.Failure<int>($"Phiếu {po.PoCode} đã có phiếu nhập liên kết, không gộp được.");
        }
        if (sources.Select(p => p.PartnerId).Distinct().Count() > 1)
            return Result.Failure<int>("Chỉ gộp được các phiếu cùng nhà cung cấp.");
        if (sources.Select(p => p.WarehouseId).Distinct().Count() > 1)
            return Result.Failure<int>("Chỉ gộp được các phiếu cùng chi nhánh nhận hàng.");

        // Cộng số lượng theo hàng hóa. Cùng giá giữ nguyên; khác giá thì lấy đơn giá bình quân theo số lượng (sau giảm giá dòng)
        var items = sources.SelectMany(p => p.DtlPurchaseOrderItems)
            .GroupBy(i => i.ProductId)
            .Select(g =>
            {
                var qty = g.Sum(i => i.OrderedQty);
                var first = g.First();
                var samePrice = g.All(i => i.UnitPrice == first.UnitPrice && i.DiscountPercent == first.DiscountPercent);
                return samePrice
                    ? new PurchaseOrderItemRequest(g.Key, qty, first.UnitPrice, first.DiscountPercent)
                    : new PurchaseOrderItemRequest(g.Key, qty,
                        Math.Round(g.Sum(i => i.OrderedQty * i.UnitPrice * (1 - i.DiscountPercent / 100m)) / qty, 4), 0);
            })
            .ToList();

        if (PurchaseOrderHelper.ValidateItems(items) is string itemError)
            return Result.Failure<int>($"Không thể gộp phiếu. {itemError}");
        if (await ValidateReferencesAsync(sources[0].WarehouseId, sources[0].PartnerId, items, ct) is string refError)
            return Result.Failure<int>(refError);
        var (discount, total) = PurchaseOrderHelper.ComputeTotal(items, sources.Sum(p => p.DiscountAmount));
        var totalLimitError = StockFlow.Application.Features.Purchases.Helpers.PurchasePricing.ValidateTotalAmount(total + discount, total);
        if (totalLimitError != null) return Result.Failure<int>(totalLimitError);
        var deposits = await _context.TrxFinancialTransactions
            .Where(t => t.ReferenceType == PurchaseOrderDeposit.ReferenceType && t.ReferenceId.HasValue &&
                ids.Contains(t.ReferenceId.Value) && t.TxType == "SUPPLIER_PAYMENT" && t.Status != "CANCELLED")
            .SumAsync(t => t.Amount ?? 0, ct);
        if (deposits > total || discount != sources.Sum(p => p.DiscountAmount))
            return Result.Failure<int>("Tiền trả trước hoặc giảm giá vượt giá trị phiếu sau khi gộp.");
        var userNotes = sources.Select(p => p.Notes).Where(n => !string.IsNullOrWhiteSpace(n)).Distinct().ToList();
        var notes = userNotes.Count == 0 ? null : string.Join("; ", userNotes);
        if (notes is { Length: > 500 }) notes = notes[..500];

        try
        {
            var merged = new TrxPurchaseOrder
            {
                PoCode = await PurchaseOrderHelper.NextCodeAsync(_context, ct),
                PartnerId = sources[0].PartnerId,
                WarehouseId = sources[0].WarehouseId,
                Status = sources.Any(p => p.Status == PurchaseOrderHelper.Ordered) ? PurchaseOrderHelper.Ordered : PurchaseOrderHelper.Draft,
                OrderDate = VietnamTime.Now,
                // MRP: phiếu gộp lấy ngày giao dự kiến sớm nhất của các phiếu gốc (nếu có)
                ExpectedDate = sources.Where(p => p.ExpectedDate.HasValue).Select(p => p.ExpectedDate).Min(),
                DiscountAmount = discount,
                TotalAmount = total,
                Notes = notes,
                CreatedBy = _currentUser.UserId.Value,
            };
            PurchaseOrderHelper.ReplaceItems(_context, merged, items);
            _context.TrxPurchaseOrders.Add(merged);
            await _context.SaveChangesAsync(ct);

            // Tiền trả trước của các phiếu gốc chuyển sang phiếu gộp
            await PurchaseOrderDeposit.MoveAsync(_context, ids, merged.PoId, ct);
            foreach (var po in sources)
            {
                po.Status = PurchaseOrderHelper.Cancelled;
                po.MergedIntoPoId = merged.PoId;
                po.UpdatedAt = VietnamTime.Now;
                po.UpdatedBy = _currentUser.UserId;
            }
            await _context.SaveChangesAsync(ct);
            if (transaction != null) await transaction.CommitAsync(ct);
            return Result.Success(merged.PoId);
        }
        catch (Exception ex)
        {
            if (transaction != null) await transaction.RollbackAsync(ct);
            return Result.Failure<int>($"Lỗi khi gộp phiếu: {ex.Message}");
        }
    }
}
