using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Admin.DTOs;
using StockFlow.Application.Features.Roles.Common;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Admin.Commands;

public record UpdateStaffCommand(int UserId, UpdateStaffRequest Request) : IRequest<Result<StaffDto>>;

public class UpdateStaffCommandValidator : AbstractValidator<UpdateStaffCommand>
{
    public UpdateStaffCommandValidator()
    {
        // BR-35: Admin đổi mật khẩu cho nhân viên thì mật khẩu mới phải đủ mạnh; để trống = giữ mật khẩu cũ
        RuleFor(x => x.Request.Password!)
            .Cascade(CascadeMode.Stop)
            .StrongPassword("Mật khẩu mới")
            .When(x => !string.IsNullOrWhiteSpace(x.Request.Password));
    }
}

public class UpdateStaffCommandHandler : IRequestHandler<UpdateStaffCommand, Result<StaffDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly IPasswordHasher _passwordHasher;

    private readonly ICurrentUserService? _currentUser;

    public UpdateStaffCommandHandler(IStockFlowDbContext context, IPasswordHasher passwordHasher, ICurrentUserService? currentUser = null)
    {
        _currentUser = currentUser;
        _context = context;
        _passwordHasher = passwordHasher;
    }

    public async Task<Result<StaffDto>> Handle(UpdateStaffCommand command, CancellationToken cancellationToken)
    {
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("staff-catalog", cancellationToken);
        await _context.AcquireTransactionLockAsync($"staff-password:{command.UserId}", cancellationToken);
        var user = await _context.SecUsers
            .Include(u => u.JncUserRoles)
                .ThenInclude(ur => ur.Role)
            .Include(u => u.JncUserWarehouseAccesses)
                .ThenInclude(wa => wa.Warehouse)
            .FirstOrDefaultAsync(u => u.UserId == command.UserId, cancellationToken);

        if (user == null)
        {
            return Result.Failure<StaffDto>("Không tìm thấy thông tin nhân viên.");
        }

        var isAdminUser = user.UserId == 1 || string.Equals(user.Username, "admin", StringComparison.OrdinalIgnoreCase) ||
            user.JncUserRoles.Any(i => i.RoleId == 1 || RoleIdentity.Code(i.Role.RoleName, i.Role.Description) == "ROLE_ADMIN");
        var req = command.Request;
        if (req.Username?.Trim().Equals("admin", StringComparison.OrdinalIgnoreCase) == true && !isAdminUser)
            return Result.Failure<StaffDto>("Tên đăng nhập này dành cho quản trị viên.");

        if (req.Version != null && req.Version != (user.UpdatedAt?.Ticks ?? 0).ToString())
            return Result.Failure<StaffDto>("Hồ sơ nhân viên đã thay đổi. Vui lòng tải lại trước khi sửa.");
        if (!string.IsNullOrEmpty(req.Password) && (isAdminUser || _currentUser?.UserId == user.UserId))
            return Result.Failure<StaffDto>("Vui lòng dùng chức năng Đổi mật khẩu cho tài khoản này.");
        var profileError = StaffRules.ProfileError(req.Title, req.Avatar == user.Avatar ? null : req.Avatar);
        if (profileError != null) return Result.Failure<StaffDto>(profileError);
        if (req.Password != null && req.Password != req.Password.Trim())
            return Result.Failure<StaffDto>("Mật khẩu không được có khoảng trắng đầu hoặc cuối.");
        if (!StaffRules.WarehousesUnchanged(user, req.PreviousWarehouses) ||
            (req.PreviousRole != null && !user.JncUserRoles.Any(i =>
                RoleIdentity.Code(i.Role.RoleName, i.Role.Description).Equals(req.PreviousRole, StringComparison.OrdinalIgnoreCase))))
            return Result.Failure<StaffDto>(StaffRules.StaleAccess);
        var error = await StaffRules.ValidateAsync(_context, command.UserId, req.Name, req.Username, req.Phone, req.Email, cancellationToken);
        if (error != null) return Result.Failure<StaffDto>(error);
        var selectedWarehouses = await StaffRules.WarehousesAsync(_context, req.AssignedWarehouses, null, cancellationToken);
        if (selectedWarehouses == null) return Result.Failure<StaffDto>(StaffRules.WarehouseError);


        var changedFields = new List<string>();
        if (user.FullName != StaffRules.NormalizeName(req.Name)) changedFields.Add("họ tên");
        if (user.Username != req.Username!.Trim().ToLowerInvariant()) changedFields.Add("tên đăng nhập");
        if ((user.Email ?? "") != (req.Email?.Trim().ToLowerInvariant() ?? "")) changedFields.Add("email");
        if (user.Phone != PhoneRules.Key(req.Phone)) changedFields.Add("số điện thoại");
        if (req.Avatar != null && req.Avatar != user.Avatar) changedFields.Add("ảnh đại diện");
        if (req.Title != null && (user.JobTitle ?? "") != req.Title.Trim())
        {
            changedFields.Add("chức danh");
            user.JobTitle = string.IsNullOrWhiteSpace(req.Title) ? null : req.Title.Trim();
        }
        if (changedFields.Count > 0)
            _context.RecordAccessChange("Sửa hồ sơ nhân viên", $"{user.Username} (#{user.UserId})", string.Join(", ", changedFields));
        user.FullName = StaffRules.NormalizeName(req.Name);
        user.Email = req.Email?.Trim().ToLowerInvariant() ?? "";
        user.Phone = PhoneRules.Key(req.Phone);
        user.Username = req.Username!.Trim().ToLowerInvariant();
        if (req.Avatar != null)
        {
            user.Avatar = string.IsNullOrWhiteSpace(req.Avatar) ? null : req.Avatar.Trim();
        }
        user.UpdatedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);

        // Cập nhật mật khẩu nếu có truyền vào từ form
        if (!string.IsNullOrWhiteSpace(req.Password))
        {
            user.SessionVersion++;
            user.TemporaryPasswordExpiresAt = DateTime.UtcNow.AddHours(24);
            user.PasswordHash = Auth.TemporaryPassword.Marker + _passwordHasher.Hash(req.Password);
        }

        // Cập nhật vai trò linh hoạt theo ID, Mã hoặc Tên vai trò
        var roleInput = (req.Role ?? "").Trim();
        var allRoles = await _context.SecRoles.ToListAsync(cancellationToken);
        var role = RoleIdentity.Resolve(allRoles, roleInput);
        if (role == null) return Result.Failure<StaffDto>("Vai trò không tồn tại. Vui lòng tải lại danh sách.");


        // Nếu là tài khoản Admin ban đầu: vai trò cố định là Admin, không thể đổi sang vai trò khác
        if (isAdminUser)
        {
            if (role.RoleId != 1 && RoleIdentity.Code(role.RoleName, role.Description) != "ROLE_ADMIN")
                return Result.Failure<StaffDto>("Không thể thay đổi vai trò của quản trị viên.");
        }
        else
        {
            // Nếu không phải admin: không được phép gán vai trò Admin
            if ((role.RoleId == 1 || RoleIdentity.Code(role.RoleName, role.Description) == "ROLE_ADMIN"))
            {
                return Result.Failure<StaffDto>("Không thể gán vai trò Quản trị viên (ROLE_ADMIN) cho nhân viên khác.");
            }
        }

        var oldRoles = user.JncUserRoles.Select(ur => ur.Role.RoleName).ToList();
        if (user.JncUserRoles.Count != 1 || !user.JncUserRoles.Any(ur => ur.RoleId == role.RoleId))
        {
            _context.RecordAccessChange("Đổi vai trò", $"{user.Username} (#{user.UserId})",
                $"{string.Join(", ", oldRoles)} → {role.RoleName}");
            _context.JncUserRoles.RemoveRange(user.JncUserRoles);
            await _context.JncUserRoles.AddAsync(new Domain.Entities.JncUserRole
            {
                UserId = user.UserId,
                RoleId = role.RoleId,
                AssignedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified)
            }, cancellationToken);
        }

        // Cập nhật kho phân quyền
        var previousIds = user.JncUserWarehouseAccesses.Select(i => i.WarehouseId).ToHashSet();
        _context.JncUserWarehouseAccesses.RemoveRange(user.JncUserWarehouseAccesses
            .Where(i => !selectedWarehouses.Any(wh => wh.WarehouseId == i.WarehouseId)).ToList());
        var assignedWarehouses = selectedWarehouses.Select(wh => wh.WarehouseCode!).ToList();
        foreach (var wh in selectedWarehouses)
        {
            if (previousIds.Contains(wh.WarehouseId)) continue;
            await _context.JncUserWarehouseAccesses.AddAsync(new JncUserWarehouseAccess
            {
                UserId = user.UserId,
                WarehouseId = wh.WarehouseId,
                AssignedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified)
            }, cancellationToken);
        }
        var nextIds = selectedWarehouses.Select(wh => wh.WarehouseId).Order().ToArray();
        if (!previousIds.SetEquals(nextIds))
            _context.RecordAccessChange("Phân quyền kho", $"{user.Username} (#{user.UserId})",
                $"Kho: [{string.Join(", ", previousIds.Order())}] → [{string.Join(", ", nextIds)}]");
        if (!string.IsNullOrWhiteSpace(req.Password))
            _context.RecordAccessChange("Đổi mật khẩu nhân viên", $"#{user.UserId}", user.Username ?? "");
        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);

        var finalRoleCode = RoleIdentity.Code(role.RoleName, role.Description);
        var finalRoleTitle = PermissionConstants.ToRoleDisplayName(role.RoleName ?? "Nhân viên");
        var response = new StaffDto(
            Id: user.UserId.ToString(),
            Code: user.UserId == 1 ? "NV-ADMIN" : user.StaffCode ?? $"NV-NV{user.UserId:D3}",
            Name: user.FullName ?? "",
            Title: user.JobTitle ?? finalRoleTitle,
            Email: user.Email ?? "",
            Phone: user.Phone ?? "",
            Department: req.Department ?? "",
            Role: finalRoleCode,
            RoleTitle: finalRoleTitle,
            AssignedWarehouses: assignedWarehouses,
            Status: user.IsActive == false ? "LOCKED" : "ACTIVE",
            Avatar: user.Avatar,
            Username: user.Username,
            JobTitle: user.JobTitle,
            Version: ((user.UpdatedAt?.Ticks ?? 0) / 10 * 10).ToString()
        );

        return Result.Success(response);
    }
}
