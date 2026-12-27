using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Roles.Common;
using StockFlow.Application.Features.Roles.DTOs;

namespace StockFlow.Application.Features.Roles.Commands;

public record UpdateRoleCommand(string RoleIdOrCode, UpdateRoleRequest Request) : IRequest<Result<RoleDto>>;

public class UpdateRoleCommandValidator : AbstractValidator<UpdateRoleCommand>
{
    public UpdateRoleCommandValidator()
    {
        RuleFor(x => x.Request.Name)
            .NotEmpty().WithMessage("Tên vai trò không được để trống.");
    }
}

public class UpdateRoleCommandHandler : IRequestHandler<UpdateRoleCommand, Result<RoleDto>>
{
    private readonly IStockFlowDbContext _context;

    public UpdateRoleCommandHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<RoleDto>> Handle(UpdateRoleCommand command, CancellationToken cancellationToken)
    {
        var key = command.RoleIdOrCode.Trim();
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("role-catalog", cancellationToken);
        var roles = await _context.SecRoles
            .Include(r => r.JncUserRoles)
            .ToListAsync(cancellationToken);

        var role = RoleIdentity.Resolve(roles, key);

        if (role == null)
        {
            return Result.Failure<RoleDto>($"Không tìm thấy vai trò '{key}'.");
        }

        var isSystem = role.RoleId == 1 || (role.RoleName != null && (role.RoleName.Equals("Admin", StringComparison.OrdinalIgnoreCase) || role.RoleName.Equals("ROLE_ADMIN", StringComparison.OrdinalIgnoreCase)));
        var oldName = role.RoleName;
        var oldDescription = role.Description;
        var req = command.Request;
        var displayName = isSystem ? "Quản trị viên" : PermissionConstants.ToRoleDisplayName(role.RoleName ?? $"Vai trò {role.RoleId}");
        if ((req.PreviousName != null && req.PreviousName != displayName) ||
            (req.PreviousDescription != null && req.PreviousDescription != RoleIdentity.Description(oldDescription)))
            return Result.Failure<RoleDto>("Vai trò đã được người khác cập nhật. Vui lòng tải lại trước khi sửa.");

        // Chỉ cập nhật tên nếu không phải Admin
        if (!isSystem && !string.IsNullOrWhiteSpace(req.Name))
        {
            var newName = RoleIdentity.Name(req.Name);
            if (newName.Length is 0 or > 50) return Result.Failure<RoleDto>("Tên vai trò cần từ 1 đến 50 ký tự.");
            if (RoleIdentity.NameTaken(roles, newName, role.RoleId))
                return Result.Failure<RoleDto>("Tên vai trò đã tồn tại hoặc trùng mã vai trò khác.");
            if (role.Description?.StartsWith("[CODE:", StringComparison.Ordinal) == true)
                role.RoleName = newName;
            else if (!string.Equals(role.RoleName, newName, StringComparison.OrdinalIgnoreCase) &&
                     !string.Equals(PermissionConstants.ToRoleDisplayName(role.RoleName ?? ""), newName, StringComparison.OrdinalIgnoreCase))
                return Result.Failure<RoleDto>("Không thể đổi tên vai trò mặc định.");
        }

        if (req.Description != null)
        {
            if (req.Description.Contains("[CODE:", StringComparison.OrdinalIgnoreCase))
                return Result.Failure<RoleDto>("Mô tả không được chứa thẻ mã vai trò.");
            var match = System.Text.RegularExpressions.Regex.Match(role.Description ?? "", @"\[CODE:([^\]]+)\]");
            var prefix = match.Success ? match.Value + " " : "";
            var updatedDesc = $"{prefix}{req.Description.Trim()}".Trim();
            if (updatedDesc.Length > TextLengthRules.ShortText)
            {
                return Result.Failure<RoleDto>($"Mô tả vai trò tối đa {TextLengthRules.ShortText - prefix.Length} ký tự.");
            }
            role.Description = updatedDesc;
        }

        if (oldName != role.RoleName || oldDescription != role.Description)
            _context.RecordAccessChange("Sửa vai trò", RoleIdentity.Code(role.RoleName, role.Description),
                oldName == role.RoleName ? "Cập nhật mô tả" : $"{oldName} → {role.RoleName}");
        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);

        var response = new RoleDto(
            Id: $"ROLE-{role.RoleId:D2}",
            Name: isSystem ? "Quản trị viên" : PermissionConstants.ToRoleDisplayName(role.RoleName ?? ""),
            Code: RoleIdentity.Code(role.RoleName, role.Description),
            Rank: $"Rank #{role.RoleId}",
            IsSystem: isSystem,
            Description: RoleIdentity.Description(role.Description),
            StaffCount: role.JncUserRoles.Count
        );

        return Result.Success(response);
    }
}
