using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Roles.Common;
using StockFlow.Application.Features.Roles.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Roles.Commands;

public record CreateRoleCommand(CreateRoleRequest Request) : IRequest<Result<RoleDto>>;

public class CreateRoleCommandValidator : AbstractValidator<CreateRoleCommand>
{
    public CreateRoleCommandValidator()
    {
        RuleFor(x => x.Request.Name)
            .NotEmpty().WithMessage("Tên vai trò không được để trống.");

        RuleFor(x => x.Request.Code)
            .NotEmpty().WithMessage("Mã vai trò không được để trống.");

        // Cột description varchar(255) chứa cả thẻ "[CODE:mã] " đứng trước mô tả
        RuleFor(x => x.Request)
            .Must(r => string.IsNullOrWhiteSpace(r.Description)
                       || CreateRoleCommandHandler.CodeTag(r.Code).Length + r.Description.Trim().Length <= TextLengthRules.ShortText)
            .WithMessage(x => $"Mô tả vai trò tối đa {Math.Max(0, TextLengthRules.ShortText - CreateRoleCommandHandler.CodeTag(x.Request.Code).Length)} ký tự.");
    }
}

public class CreateRoleCommandHandler : IRequestHandler<CreateRoleCommand, Result<RoleDto>>
{
    /// <summary>Thẻ mã vai trò đứng đầu mô tả</summary>
    public static string CodeTag(string? code) => $"[CODE:{code?.Trim()}] ";

    private readonly IStockFlowDbContext _context;

    public CreateRoleCommandHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<RoleDto>> Handle(CreateRoleCommand command, CancellationToken cancellationToken)
    {
        var req = command.Request;
        if (string.IsNullOrWhiteSpace(req.Code)) return Result.Failure<RoleDto>("Mã vai trò không được để trống.");
        if (req.Description?.Contains("[CODE:", StringComparison.OrdinalIgnoreCase) == true)
            return Result.Failure<RoleDto>("Mô tả không được chứa thẻ mã vai trò.");
        var roleCode = PermissionConstants.ToRoleCode(req.Code.Trim());
        var roleName = RoleIdentity.Name(req.Name);
        if (roleName.Length is 0 or > 50) return Result.Failure<RoleDto>("Tên vai trò cần từ 1 đến 50 ký tự.");
        if (roleCode.Length > 50 || !System.Text.RegularExpressions.Regex.IsMatch(roleCode, "^ROLE_[A-Z0-9]+(?:_[A-Z0-9]+)*$"))
            return Result.Failure<RoleDto>("Mã vai trò tối đa 50 ký tự, ví dụ ROLE_SUPERVISOR.");
        if (CodeTag(roleCode).Length + (req.Description?.Trim().Length ?? 0) > TextLengthRules.ShortText)
            return Result.Failure<RoleDto>("Mô tả vai trò quá dài.");
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("role-catalog", cancellationToken);
        var roles = await _context.SecRoles.AsNoTracking().ToListAsync(cancellationToken);
        if (RoleIdentity.NameTaken(roles, roleName))
            return Result.Failure<RoleDto>($"Tên vai trò '{roleName}' đã tồn tại hoặc trùng với mã vai trò khác. Vui lòng chọn tên khác.");
        if (roles.Any(r => RoleIdentity.Code(r.RoleName, r.Description) == roleCode ||
                PermissionConstants.ToRoleCode(r.RoleName ?? "") == roleCode))
            return Result.Failure<RoleDto>($"Mã vai trò '{roleCode}' đã tồn tại. Vui lòng nhập mã khác.");

        var rawDesc = string.IsNullOrWhiteSpace(req.Description) 
            ? "Vai trò phân quyền tùy biến mở rộng theo yêu cầu doanh nghiệp." 
            : req.Description.Trim();
        var fullDesc = $"{CodeTag(roleCode)}{rawDesc}";

        var newRole = new SecRole
        {
            RoleName = roleName,
            Description = TextLengthRules.Truncate(fullDesc, TextLengthRules.ShortText)
        };

        await _context.SecRoles.AddAsync(newRole, cancellationToken);
        _context.RecordAccessChange("Tạo vai trò", roleCode, roleName);
        await _context.SaveChangesAsync(cancellationToken);

        if (tx != null) await tx.CommitAsync(cancellationToken);
        var totalRoles = await _context.SecRoles.CountAsync(cancellationToken);

        var response = new RoleDto(
            Id: $"ROLE-{newRole.RoleId:D2}",
            Name: newRole.RoleName,
            Code: PermissionConstants.ToRoleCode(roleCode),
            Rank: req.Rank ?? $"Rank #{totalRoles}",
            IsSystem: false,
            Description: rawDesc,
            StaffCount: 0
        );

        return Result.Success(response);
    }
}
