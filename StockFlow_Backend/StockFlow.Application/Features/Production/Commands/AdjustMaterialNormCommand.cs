using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Production.Commands;

/// <summary>
/// BR-51 / BR-52 (nhóm chốt 13/11/2026, chưa có trong Report 3): Manager điều chỉnh định mức ngay trên lệnh
/// (sửa định mức / hao hụt, thêm hoặc bỏ dòng NVL), bắt buộc có lý do. Chỉ áp cho lệnh này, BOM gốc không đổi.
/// - Nhu cầu mới không được thấp hơn số đã xuất; không bỏ được NVL đã xuất.
/// - Mỗi dòng thay đổi lưu người, thời điểm và lý do kèm giá trị trước → sau (chưa có bảng audit trail chung).
/// </summary>
public record AdjustMaterialNormCommand(int ProductionOrderId, AdjustMaterialNormRequest Request)
    : IRequest<Result<ProductionOrderDetailDto>>;

public class AdjustMaterialNormCommandValidator : AbstractValidator<AdjustMaterialNormCommand>
{
    public AdjustMaterialNormCommandValidator()
    {
        RuleFor(x => x.Request.Reason)
            .NotEmpty().WithMessage(ProductionMessages.NormReasonRequired)
            .MaximumLength(300).WithMessage("Lý do tối đa 300 ký tự.");
        RuleFor(x => x.Request.Lines).NotEmpty().WithMessage("Không có thay đổi định mức nào.");
    }
}

public class AdjustMaterialNormCommandHandler : IRequestHandler<AdjustMaterialNormCommand, Result<ProductionOrderDetailDto>>
{
    private const int ReasonMaxLength = 500;

    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public AdjustMaterialNormCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    public async Task<Result<ProductionOrderDetailDto>> Handle(AdjustMaterialNormCommand command, CancellationToken ct)
    {
        var req = command.Request;
        if (_currentUser.UserId is not int userId)
            return Result.Failure<ProductionOrderDetailDto>("Không xác định được người dùng đăng nhập.");

        await using var tx = await _context.BeginTransactionAsync(ct);
        await _context.AcquireTransactionLockAsync(ProductionOrderRules.LockKey(command.ProductionOrderId), ct);
        var order = await _context.TrxProductionOrders
            .Include(o => o.DtlProductionOrderItems)
            .Include(o => o.TrxProductionMaterialRequirements).ThenInclude(r => r.Material)
            .FirstOrDefaultAsync(o => o.ProductionOrderId == command.ProductionOrderId, ct);
        if (order == null) return Result.Failure<ProductionOrderDetailDto>(ProductionMessages.OrderNotFound);
        if (!order.CanAdjustNorm()) return Result.Failure<ProductionOrderDetailDto>(ProductionMessages.StatusNotAllowed);

        var orderItems = order.DtlProductionOrderItems.ToDictionary(i => i.ProductionOrderItemId);
        var defaultOrderItem = order.DtlProductionOrderItems.OrderBy(i => i.ProductionOrderItemId).FirstOrDefault();
        var planned = order.PlannedQuantity ?? 0;
        var reason = req.Reason!.Trim();
        var now = VietnamTime.Now;
        var requirements = order.TrxProductionMaterialRequirements.ToDictionary(r => r.RequirementId);
        var removedIds = new HashSet<int>();
        var addedMaterialKeys = new HashSet<(int? OrderItemId, int MaterialId)>();
        var changed = 0;
        var seen = new HashSet<int>();

        foreach (var line in req.Lines)
        {
            if (!line.Remove)
            {
                if (line.NormPerUnit <= 0 || !ProductionHelper.HasMaxScale(line.NormPerUnit, BomRules.QuantityScale))
                    return Result.Failure<ProductionOrderDetailDto>(
                        $"Định mức phải lớn hơn 0 và có tối đa {BomRules.QuantityScale} chữ số thập phân.");
                if (line.NormPerUnit > MoneyValidationConstants.MaxQuantity)
                    return Result.Failure<ProductionOrderDetailDto>(
                        $"Định mức không được vượt quá {MoneyValidationConstants.MaxQuantity:N0}.");
                if (line.WastageRate < 0 || line.WastageRate > 100 || !ProductionHelper.HasMaxScale(line.WastageRate, BomRules.WastageScale))
                    return Result.Failure<ProductionOrderDetailDto>("Tỷ lệ hao hụt phải từ 0 đến 100%.");
            }

            if (line.RequirementId is int reqId)
            {
                if (!requirements.TryGetValue(reqId, out var r))
                    return Result.Failure<ProductionOrderDetailDto>("Không tìm thấy dòng nguyên vật liệu của lệnh.");
                if (!seen.Add(reqId) || line.MaterialId != r.MaterialId ||
                    (r.ProductionOrderItemId.HasValue && line.ProductionOrderItemId.HasValue && r.ProductionOrderItemId != line.ProductionOrderItemId))
                    return Result.Failure<ProductionOrderDetailDto>("Dòng nguyên vật liệu bị trùng hoặc không khớp với lệnh sản xuất.");
                var issued = r.IssuedQty ?? 0;
                var code = r.Material.ProductCode;

                if (line.Remove)
                {
                    if (issued > 0)
                        return Result.Failure<ProductionOrderDetailDto>($"Không bỏ được {code} vì đã xuất nguyên vật liệu này.");
                    _context.TrxProductionMaterialRequirements.Remove(r);
                    removedIds.Add(reqId);
                    changed++;
                    continue;
                }

                var oldNorm = r.NormPerUnit ?? 0;
                var oldRate = r.WastageRate ?? 0;
                if (oldNorm == line.NormPerUnit && oldRate == line.WastageRate) continue;

                var itemPlanned = r.ProductionOrderItemId.HasValue && orderItems.TryGetValue(r.ProductionOrderItemId.Value, out var oi)
                    ? oi.PlannedQuantity
                    : planned;
                var required = ProductionPolicy.CalculateRequirement(itemPlanned, line.NormPerUnit, line.WastageRate);
                if (required <= 0)
                    return Result.Failure<ProductionOrderDetailDto>("Nhu cầu sau khi làm tròn phải đạt ít nhất 0,01.");
                if (required > MoneyValidationConstants.MaxQuantity)
                    return Result.Failure<ProductionOrderDetailDto>(RequirementTooLarge(code));
                if (required < issued)
                    return Result.Failure<ProductionOrderDetailDto>($"{ProductionMessages.RequirementBelowIssued} ({code})");

                r.NormPerUnit = line.NormPerUnit;
                r.WastageRate = line.WastageRate;
                r.RequiredQty = required;
                r.ShortageQty = ProductionPolicy.CalculateShortage(required, issued);
                MarkAdjusted(r, userId, now, $"{reason} (định mức {oldNorm:0.####} → {line.NormPerUnit:0.####}, hao hụt {oldRate:0.##}% → {line.WastageRate:0.##}%)");
                changed++;
            }
            else if (!line.Remove)
            {
                // Thêm NVL mới vào lệnh (gắn theo dòng thành phẩm đang chọn)
                if (line.ProductionOrderItemId is int id ? !orderItems.ContainsKey(id) : orderItems.Count > 1)
                    return Result.Failure<ProductionOrderDetailDto>("Vui lòng chọn đúng thành phẩm của lệnh để thêm nguyên vật liệu.");
                var targetItem = line.ProductionOrderItemId.HasValue && orderItems.TryGetValue(line.ProductionOrderItemId.Value, out var ti)
                    ? ti
                    : defaultOrderItem;
                var targetItemId = targetItem?.ProductionOrderItemId;
                var targetProductId = targetItem?.ProductId ?? order.ProductId;
                var itemPlanned = targetItem?.PlannedQuantity ?? planned;

                if (line.MaterialId == targetProductId)
                    return Result.Failure<ProductionOrderDetailDto>("Thành phẩm không được là nguyên vật liệu của chính nó.");
                if (addedMaterialKeys.Contains((targetItemId, line.MaterialId))
                    || requirements.Values.Any(r => r.ProductionOrderItemId == targetItemId && r.MaterialId == line.MaterialId && !removedIds.Contains(r.RequirementId)))
                    return Result.Failure<ProductionOrderDetailDto>("Nguyên vật liệu đã có trong định mức của thành phẩm này.");

                var material = await _context.MstProducts.FirstOrDefaultAsync(p => p.ProductId == line.MaterialId, ct);
                if (material == null || material.IsActive == false)
                    return Result.Failure<ProductionOrderDetailDto>("Nguyên vật liệu không tồn tại hoặc đã ngừng kinh doanh.");

                var required = ProductionPolicy.CalculateRequirement(itemPlanned, line.NormPerUnit, line.WastageRate);
                if (required <= 0)
                    return Result.Failure<ProductionOrderDetailDto>("Nhu cầu sau khi làm tròn phải đạt ít nhất 0,01.");
                if (required > MoneyValidationConstants.MaxQuantity)
                    return Result.Failure<ProductionOrderDetailDto>(RequirementTooLarge(material.ProductCode));
                var added = new TrxProductionMaterialRequirement
                {
                    ProductionOrder = order,
                    ProductionOrderItemId = targetItemId,
                    MaterialId = material.ProductId,
                    UnitId = material.BaseUnitId,
                    SourceBomItemId = null,
                    NormPerUnit = line.NormPerUnit,
                    WastageRate = line.WastageRate,
                    RequiredQty = required,
                    IssuedQty = 0,
                    ShortageQty = required,
                };
                MarkAdjusted(added, userId, now, $"{reason} (thêm NVL ngoài BOM)");
                _context.TrxProductionMaterialRequirements.Add(added);
                addedMaterialKeys.Add((targetItemId, material.ProductId));
                changed++;
            }
        }

        if (changed == 0) return Result.Failure<ProductionOrderDetailDto>("Không có thay đổi định mức nào.");

        var retained = requirements.Values.Where(r => !removedIds.Contains(r.RequirementId)).ToList();
        if (retained.Any(r => (r.RequiredQty ?? 0) <= 0))
            return Result.Failure<ProductionOrderDetailDto>("Nhu cầu từng nguyên vật liệu sau khi làm tròn phải đạt ít nhất 0,01.");
        if (retained.Any(r => r.Material.IsActive == false))
            return Result.Failure<ProductionOrderDetailDto>("Định mức còn nguyên vật liệu đã ngừng hoạt động.");
        var covered = retained.Select(r => r.ProductionOrderItemId)
            .Concat(addedMaterialKeys.Select(k => k.OrderItemId)).ToHashSet();
        // Dòng dùng chung của lệnh cũ chỉ thay thế được định mức riêng khi lệnh có một thành phẩm.
        if (covered.Count == 0 || orderItems.Keys.Any(id => !covered.Contains(id) &&
            !(orderItems.Count == 1 && covered.Contains(null))))
            return Result.Failure<ProductionOrderDetailDto>("Mỗi thành phẩm của lệnh phải còn ít nhất một nguyên vật liệu.");

        await _context.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        var detail = await ProductionReader.OrderDetailAsync(_context, _currentUser, order.ProductionOrderId, null, ct);
        return Result.Success(detail!);
    }

    /// <summary>Định mức × SL kế hoạch quá lớn: báo rõ nguyên vật liệu nào thay vì lỗi tràn cột required_qty.</summary>
    private static string RequirementTooLarge(string? materialCode) =>
        $"Số lượng cần của {materialCode} (định mức × số lượng kế hoạch) không được vượt quá {MoneyValidationConstants.MaxQuantity:N0}.";

    private static void MarkAdjusted(TrxProductionMaterialRequirement r, int userId, DateTime at, string reason)
    {
        r.IsAdjusted = true;
        r.AdjustedBy = userId;
        r.AdjustedAt = at;
        r.AdjustReason = reason.Length > ReasonMaxLength ? reason[..ReasonMaxLength] : reason;
    }
}
