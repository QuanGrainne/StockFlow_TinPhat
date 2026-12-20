using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;

namespace StockFlow.Application.Features.Production.Commands;

/// <summary>
/// UC-57: sửa BOM chưa được lệnh sản xuất nào dùng. BOM đã dùng thì tạo phiên bản mới
/// (lệnh đã lập giữ snapshot định mức riêng nên không bị ảnh hưởng).
/// </summary>
public record UpdateBomCommand(int BomId, SaveBomRequest Request) : IRequest<Result<BomDetailDto>>;

public class UpdateBomCommandValidator : AbstractValidator<UpdateBomCommand>
{
    public UpdateBomCommandValidator()
    {
        RuleFor(x => x.Request.ProductId).GreaterThan(0).WithMessage("Vui lòng chọn thành phẩm.");
        RuleFor(x => x.Request.BomCode).MaximumLength(100).WithMessage("Mã định mức tối đa 100 ký tự.");
        RuleFor(x => x.Request.Version).Cascade(CascadeMode.Stop)
            .MaximumLength(20).WithMessage(BomRules.VersionLengthError)
            .Must(v => string.IsNullOrEmpty(v) || BomRules.IsValidVersion(v))
            .WithMessage(BomRules.VersionError);
        RuleFor(x => x.Request.Description).MaximumLength(500).WithMessage("Ghi chú kỹ thuật tối đa 500 ký tự.");
    }
}

public class UpdateBomCommandHandler : IRequestHandler<UpdateBomCommand, Result<BomDetailDto>>
{
    private readonly IStockFlowDbContext _context;

    public UpdateBomCommandHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<BomDetailDto>> Handle(UpdateBomCommand command, CancellationToken ct)
    {
        var req = command.Request;
        await using var tx = await _context.BeginTransactionAsync(ct);
        await BomRules.LockExistingAsync(_context, command.BomId, ct);
        var bom = await _context.MstBoms
            .Include(b => b.DtlBomItems)
            .FirstOrDefaultAsync(b => b.BomId == command.BomId, ct);
        if (bom == null) return Result.Failure<BomDetailDto>(ProductionMessages.BomNotFound);

        if (bom.ProductId != req.ProductId)
            return Result.Failure<BomDetailDto>("Không thể đổi thành phẩm của định mức. Vui lòng tạo định mức mới.");
        if (await BomRules.IsUsedAsync(_context, bom.BomId, ct))
            return Result.Failure<BomDetailDto>(
                "Định mức đã được dùng cho lệnh sản xuất nên không sửa được. Vui lòng tạo phiên bản mới.");

        var (error, product, lines) = await BomRules.ValidateAsync(_context, req, ct);
        if (error != null) return Result.Failure<BomDetailDto>(error);

        var version = string.IsNullOrEmpty(req.Version) ? bom.Version ?? "1" : req.Version;
        if (version.Length > 20) return Result.Failure<BomDetailDto>(BomRules.VersionLengthError);
        if (!BomRules.IsValidVersion(version)) return Result.Failure<BomDetailDto>(BomRules.VersionError);
        if (await _context.MstBoms.AnyAsync(b => b.BomId != bom.BomId && b.ProductId == req.ProductId && b.Version == version, ct))
            return Result.Failure<BomDetailDto>($"Thành phẩm đã có định mức phiên bản {version}.");

        var unchanged = !string.IsNullOrWhiteSpace(req.BomCode) && string.Equals(req.BomCode, bom.BomName, StringComparison.OrdinalIgnoreCase);
        if (!unchanged && MasterCode.Validate(req.BomCode, CodeKind.Bom) is { } codeError)
            return Result.Failure<BomDetailDto>(codeError);
        var code = unchanged ? bom.BomName! : string.IsNullOrWhiteSpace(req.BomCode)
            ? $"BOM-{product!.ProductCode}-V{version}".ToUpperInvariant()
            : req.BomCode.Trim().ToUpperInvariant();
        if (code.Length > 100) return Result.Failure<BomDetailDto>("Mã định mức tối đa 100 ký tự.");
        await _context.AcquireTransactionLockAsync($"bom-code:{code.Trim().ToUpperInvariant()}", ct);
        if (await _context.MstBoms.AnyAsync(b => b.BomId != bom.BomId && b.BomName != null && b.BomName.Trim().ToUpper() == code.Trim().ToUpper(), ct))
            return Result.Failure<BomDetailDto>($"Mã định mức {code} đã tồn tại trong hệ thống.");

        bom.BomName = code;
        bom.Version = version;
        bom.Description = string.IsNullOrWhiteSpace(req.Description) ? null : req.Description.Trim();
        BomRules.ReplaceItems(_context, bom, lines);
        await _context.SaveChangesAsync(ct);

        if (req.Activate) await BomRules.ActivateAsync(_context, bom, ct);

        await tx.CommitAsync(ct);

        var detail = await ProductionReader.BomDetailAsync(_context, bom.BomId, ct);
        return Result.Success(detail!);
    }
}
