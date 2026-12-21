using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Auth.DTOs;
using StockFlow.Application.Features.Roles.Common;

namespace StockFlow.Application.Features.Auth.Commands;

public record LoginCommand(string Username, string Password, string? NewPassword = null, string? ConfirmNewPassword = null) : IRequest<Result<LoginResponse>>;

public class LoginCommandValidator : AbstractValidator<LoginCommand>
{
    public LoginCommandValidator()
    {
        When(x => x.NewPassword != null, () =>
        {
            RuleFor(x => x.NewPassword!).NotEmpty().StrongPassword("Mật khẩu mới");
            RuleFor(x => x.ConfirmNewPassword).Equal(x => x.NewPassword).WithMessage("Xác nhận mật khẩu không khớp.");
        });

        RuleFor(x => x.Username)
            .NotEmpty().WithMessage("Tên đăng nhập không được để trống.");

        RuleFor(x => x.Password)
            .NotEmpty().WithMessage("Mật khẩu không được để trống.");
    }
}

public class LoginCommandHandler : IRequestHandler<LoginCommand, Result<LoginResponse>>
{
    private readonly IStockFlowDbContext _context;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IJwtTokenGenerator _jwtTokenGenerator;
    private readonly IUserPermissionService _permissionService;

    public LoginCommandHandler(
        IStockFlowDbContext context,
        IPasswordHasher passwordHasher,
        IJwtTokenGenerator jwtTokenGenerator,
        IUserPermissionService permissionService)
    {
        _context = context;
        _passwordHasher = passwordHasher;
        _jwtTokenGenerator = jwtTokenGenerator;
        _permissionService = permissionService;
    }

    public async Task<Result<LoginResponse>> Handle(LoginCommand request, CancellationToken cancellationToken)
    {
        var input = request.Username.Trim();
        var user = await _context.SecUsers
            .Include(u => u.JncUserRoles)
                .ThenInclude(ur => ur.Role)
            .Include(u => u.JncUserWarehouseAccesses)
                .ThenInclude(wa => wa.Warehouse)
            .FirstOrDefaultAsync(u => 
                (u.Username != null && u.Username.ToLower() == input.ToLower()) || 
                (u.Email != null && u.Email.ToLower() == input.ToLower()), 
                cancellationToken);

        // Hỗ trợ đăng nhập bằng Mã nhân viên dạng NV-NV001 hoặc số ID
        if (user == null && (input.Equals("NV-ADMIN", StringComparison.OrdinalIgnoreCase) || input.StartsWith("NV-NV", StringComparison.OrdinalIgnoreCase)))
        {
            var idPart = input.Equals("NV-ADMIN", StringComparison.OrdinalIgnoreCase) ? "1" : input.Substring(5).TrimStart('0');
            if (int.TryParse(idPart, out var parsedId))
            {
                user = await _context.SecUsers
                    .Include(u => u.JncUserRoles)
                        .ThenInclude(ur => ur.Role)
                    .Include(u => u.JncUserWarehouseAccesses)
                        .ThenInclude(wa => wa.Warehouse)
                    .FirstOrDefaultAsync(u => u.UserId == parsedId, cancellationToken);
            }
        }

        var temporary = user?.PasswordHash?.StartsWith(TemporaryPassword.Marker, StringComparison.Ordinal) == true;
        var hash = temporary ? user!.PasswordHash![TemporaryPassword.Marker.Length..] : user?.PasswordHash;
        if (user == null || string.IsNullOrEmpty(hash) || !_passwordHasher.Verify(request.Password, hash))
        {
            return Result.Failure<LoginResponse>("Tên đăng nhập hoặc mật khẩu không chính xác.");
        }

        if (user.IsActive == false)
        {
            return Result.Failure<LoginResponse>("Tài khoản của bạn đã bị vô hiệu hóa.");
        }

        if (temporary)
        {
            if (user.TemporaryPasswordExpiresAt == null || user.TemporaryPasswordExpiresAt <= DateTime.UtcNow)
                return Result.Failure<LoginResponse>("Mật khẩu tạm đã hết hạn. Vui lòng liên hệ quản trị viên.");
            if (request.NewPassword == null) return Result.Failure<LoginResponse>(TemporaryPassword.ChangeRequired);
            if (_passwordHasher.Verify(request.NewPassword, hash))
                return Result.Failure<LoginResponse>("Mật khẩu mới không được trùng mật khẩu tạm.");
            await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
            await _context.AcquireTransactionLockAsync($"staff-password:{user.UserId}", cancellationToken);
            if (!await _context.SecUsers.AnyAsync(u => u.UserId == user.UserId && u.IsActive != false &&
                u.PasswordHash == user.PasswordHash, cancellationToken))
                return Result.Failure<LoginResponse>("Mật khẩu tạm không còn hiệu lực. Vui lòng đăng nhập lại.");
            user.TemporaryPasswordExpiresAt = null;
            user.PasswordHash = _passwordHasher.Hash(request.NewPassword);
            user.UpdatedAt = VietnamTime.Now;
            await _context.SaveChangesAsync(cancellationToken);
            if (tx != null) await tx.CommitAsync(cancellationToken);
        }
        else if (request.NewPassword != null)
            return Result.Failure<LoginResponse>("Vui lòng đăng nhập lại bằng mật khẩu hiện tại.");

        var roles = user.JncUserRoles
            .Where(r => r.Role != null && !string.IsNullOrEmpty(r.Role.RoleName))
            .Select(r => r.Role.RoleName!)
            .ToList();

        var warehouses = user.JncUserWarehouseAccesses
            .Where(w => w.Warehouse != null && w.Warehouse.IsActive != false)
            .Select(w => new WarehouseSummaryDto(
                w.WarehouseId,
                w.Warehouse.WarehouseCode ?? "",
                w.Warehouse.WarehouseName ?? ""))
            .ToList();

        var warehouseIds = warehouses.Select(w => w.WarehouseId);

        var token = user.SessionVersion == 0
            ? _jwtTokenGenerator.GenerateToken(user.UserId, user.Username ?? "", user.FullName ?? "", roles, warehouseIds)
            : _jwtTokenGenerator.GenerateToken(user.UserId, user.Username ?? "", user.FullName ?? "", roles, warehouseIds, user.SessionVersion);

        // Cùng nguồn quyền với backend authorization (RequirePermission) để FE và BE luôn khớp.
        var permissions = (await _permissionService.GetPermissionCodesAsync(user.UserId, cancellationToken))
            .OrderBy(p => p)
            .ToList();

        var roleEntity = user.JncUserRoles.FirstOrDefault()?.Role;
        var primaryRoleName = roleEntity?.RoleName ?? (roles.FirstOrDefault() ?? "Nhân viên");
        var roleTitle = user.JobTitle ?? PermissionConstants.ToRoleDisplayName(primaryRoleName);
        var staffCode = (user.Username?.ToLower() == "admin" || user.UserId == 1)
            ? "NV-ADMIN"
            : user.StaffCode ?? $"NV-NV{user.UserId:D3}";
        var avatar = user.Avatar;

        var response = new LoginResponse(
            token,
            user.UserId,
            user.Username ?? "",
            user.FullName ?? "",
            user.Email ?? "",
            roles,
            warehouses,
            permissions,
            avatar,
            staffCode,
            roleTitle);

        return Result.Success(response);
    }
}
