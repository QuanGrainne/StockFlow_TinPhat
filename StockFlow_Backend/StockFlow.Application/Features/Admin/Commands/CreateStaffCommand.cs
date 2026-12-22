using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Admin.DTOs;
using StockFlow.Application.Features.Roles.Common;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Admin.Commands;

public record CreateStaffCommand(CreateStaffRequest Request) : IRequest<Result<StaffDto>>;

public class CreateStaffCommandValidator : AbstractValidator<CreateStaffCommand>
{
    public CreateStaffCommandValidator()
    {
        RuleFor(x => x.Request.Username)
            .NotEmpty().WithMessage("Tên đăng nhập không được để trống.");

        RuleFor(x => x.Request.Name)
            .NotEmpty().WithMessage("Họ và tên nhân viên không được để trống.");

        RuleFor(x => x.Request.Phone)
            .NotEmpty().WithMessage("Số điện thoại không được để trống.");

        RuleFor(x => x.Request.Email)
            .EmailAddress().WithMessage("Email không đúng định dạng.")
            .When(x => !string.IsNullOrWhiteSpace(x.Request.Email));

        RuleFor(x => x.Request.Role)
            .NotEmpty().WithMessage("Vai trò không được để trống.");

        RuleFor(x => x.Request.Password!)
            .Cascade(CascadeMode.Stop)
            .StrongPassword()
            .When(x => !string.IsNullOrWhiteSpace(x.Request.Password));
    }
}

public class CreateStaffCommandHandler : IRequestHandler<CreateStaffCommand, Result<StaffDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly IPasswordHasher _passwordHasher;

    public CreateStaffCommandHandler(IStockFlowDbContext context, IPasswordHasher passwordHasher)
    {
        _context = context;
        _passwordHasher = passwordHasher;
    }

    public async Task<Result<StaffDto>> Handle(CreateStaffCommand command, CancellationToken cancellationToken)
    {
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("staff-catalog", cancellationToken);
        var req = command.Request;
        if (req.Status is not (null or "ACTIVE" or "LOCKED"))
            return Result.Failure<StaffDto>("Trạng thái tài khoản không hợp lệ.");
        var profileError = StaffRules.ProfileError(req.Title, req.Avatar);
        if (profileError != null) return Result.Failure<StaffDto>(profileError);
        if (req.Password != null && req.Password != req.Password.Trim())
            return Result.Failure<StaffDto>("Mật khẩu không được có khoảng trắng đầu hoặc cuối.");
        var error = await StaffRules.ValidateAsync(_context, null, req.Name, req.Username, req.Phone, req.Email, cancellationToken);
        if (error != null) return Result.Failure<StaffDto>(error);
        var selectedWarehouses = await StaffRules.WarehousesAsync(_context, req.AssignedWarehouses ?? new List<string>(), null, cancellationToken);
        if (selectedWarehouses == null) return Result.Failure<StaffDto>(StaffRules.WarehouseError);

        if (MasterCode.Validate(req.Code, CodeKind.Staff) is { } codeError)
            return Result.Failure<StaffDto>(codeError);
        var staffCode = string.IsNullOrWhiteSpace(req.Code) ? null : req.Code.ToUpperInvariant();
        if (staffCode != null && await _context.SecUsers.AnyAsync(u => u.StaffCode == staffCode, cancellationToken))
            return Result.Failure<StaffDto>("Mã nhân viên đã tồn tại.");

        var username = req.Username!.Trim().ToLowerInvariant();
        if (username == "admin") return Result.Failure<StaffDto>("Tên đăng nhập này dành cho quản trị viên.");
        var roleInput = req.Role?.Trim() ?? "";
        var role = RoleIdentity.Resolve(await _context.SecRoles.ToListAsync(cancellationToken), roleInput);
        if (role == null)
        {
            return Result.Failure<StaffDto>($"Không tìm thấy vai trò '{req.Role}' trong hệ thống.");
        }

        // Chặn tạo thêm nhân viên với vai trò Quản trị viên (ROLE_ADMIN)
        if (role.RoleId == 1 || RoleIdentity.Code(role.RoleName, role.Description) == "ROLE_ADMIN")
        {
            return Result.Failure<StaffDto>("Không thể tạo tài khoản nhân viên với vai trò Quản trị viên (ROLE_ADMIN). Vai trò này chỉ dành riêng cho tài khoản Admin ban đầu.");
        }

        // Không nhập mật khẩu ban đầu thì dùng mật khẩu mặc định của hệ thống (theo CLAUDE.md);
        // nhân viên tự đổi sau khi đăng nhập lần đầu.
        var initialPassword = string.IsNullOrWhiteSpace(req.Password) ? StaffRules.DefaultPassword : req.Password.Trim();
        var defaultPasswordHash = _passwordHasher.Hash(initialPassword);

        var now = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);

        var newUser = new SecUser
        {
            StaffCode = staffCode,
            Username = username,
            FullName = StaffRules.NormalizeName(req.Name),
            JobTitle = string.IsNullOrWhiteSpace(req.Title) ? null : req.Title.Trim(),
            Email = req.Email?.Trim().ToLowerInvariant() ?? "",
            Phone = PhoneRules.Key(req.Phone),
            Avatar = string.IsNullOrWhiteSpace(req.Avatar) ? null : req.Avatar.Trim(),
            PasswordHash = defaultPasswordHash,
            IsActive = req.Status?.ToUpper() != "LOCKED",
            CreatedAt = now,
            UpdatedAt = now
        };

        await _context.SecUsers.AddAsync(newUser, cancellationToken);
        try
        {
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (ex.GetBaseException().Message.Contains("uq_sec_users_staff_code"))
        {
            return Result.Failure<StaffDto>("Mã nhân viên đã tồn tại.");
        }

        // 4. Gán vai trò (JncUserRole)
        var userRole = new JncUserRole
        {
            UserId = newUser.UserId,
            RoleId = role.RoleId,
            AssignedAt = now
        };
        await _context.JncUserRoles.AddAsync(userRole, cancellationToken);

        // 5. Gán phân quyền kho (JncUserWarehouseAccess)
        var assignedWarehouses = selectedWarehouses.Select(wh => wh.WarehouseCode!).ToList();
        foreach (var wh in selectedWarehouses)
        {
            await _context.JncUserWarehouseAccesses.AddAsync(new JncUserWarehouseAccess
            {
                UserId = newUser.UserId,
                WarehouseId = wh.WarehouseId,
                AssignedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified)
            }, cancellationToken);
        }
        _context.RecordAccessChange("Tạo nhân viên", $"{username} (#{newUser.UserId})",
            $"Vai trò: {role.RoleName}. Kho: {string.Join(", ", assignedWarehouses.DefaultIfEmpty("—"))}");
        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);

        var finalRoleCode = RoleIdentity.Code(role.RoleName, role.Description);
        var finalRoleTitle = PermissionConstants.ToRoleDisplayName(role.RoleName ?? "Nhân viên");

        var response = new StaffDto(
            Id: newUser.UserId.ToString(),
            Code: newUser.StaffCode ?? $"NV-NV{newUser.UserId:D3}",
            Name: newUser.FullName ?? "",
            Title: newUser.JobTitle ?? finalRoleTitle,
            Email: newUser.Email ?? "",
            Phone: newUser.Phone ?? "",
            Department: req.Department ?? "",
            Role: finalRoleCode,
            RoleTitle: finalRoleTitle,
            AssignedWarehouses: assignedWarehouses,
            Status: newUser.IsActive == false ? "LOCKED" : "ACTIVE",
            Avatar: newUser.Avatar,
            Username: newUser.Username,
            JobTitle: newUser.JobTitle,
            Version: ((newUser.UpdatedAt?.Ticks ?? 0) / 10 * 10).ToString()
        );

        return Result.Success(response);
    }
}
