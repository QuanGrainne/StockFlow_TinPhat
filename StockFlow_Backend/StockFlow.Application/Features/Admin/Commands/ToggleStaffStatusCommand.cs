using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;

namespace StockFlow.Application.Features.Admin.Commands;

public record ToggleStaffStatusCommand(int UserId, bool? IsActive = null) : IRequest<Result<bool>>;

public class ToggleStaffStatusCommandHandler : IRequestHandler<ToggleStaffStatusCommand, Result<bool>>
{
    private readonly IStockFlowDbContext _context;

    private readonly ICurrentUserService? _currentUser;

    public ToggleStaffStatusCommandHandler(IStockFlowDbContext context, ICurrentUserService? currentUser = null)
    {
        _context = context;
        _currentUser = currentUser;
    }

    public async Task<Result<bool>> Handle(ToggleStaffStatusCommand command, CancellationToken cancellationToken)
    {
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("staff-catalog", cancellationToken);
        await _context.AcquireTransactionLockAsync($"staff-password:{command.UserId}", cancellationToken);
        var user = await _context.SecUsers.Include(u => u.JncUserRoles).ThenInclude(i => i.Role).FirstOrDefaultAsync(u => u.UserId == command.UserId, cancellationToken);
        if (user == null)
        {
            return Result.Failure<bool>("Không tìm thấy thông tin nhân viên.");
        }

        if (user.UserId == 1 || string.Equals(user.Username, "admin", StringComparison.OrdinalIgnoreCase) ||
            user.JncUserRoles.Any(i => i.RoleId == 1 || Roles.Common.RoleIdentity.Code(i.Role.RoleName, i.Role.Description) == "ROLE_ADMIN"))
        {
            return Result.Failure<bool>("Không thể khóa tài khoản Quản trị viên Hệ thống (Admin).");
        }

        if (_currentUser?.UserId == command.UserId && user.IsActive != false)
            return Result.Failure<bool>("Không thể tự khóa tài khoản đang đăng nhập.");

        if (command.IsActive == (user.IsActive ?? true))
            return Result.Failure<bool>("Trạng thái tài khoản đã thay đổi. Vui lòng tải lại danh sách.");
        user.IsActive = command.IsActive ?? !(user.IsActive ?? true);
        if (user.IsActive == false) user.SessionVersion++;
        user.UpdatedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);

        _context.RecordAccessChange(user.IsActive == true ? "Mở khóa tài khoản" : "Khóa tài khoản", $"#{user.UserId}", user.Username ?? "");
        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);
        return Result.Success(user.IsActive.Value);
    }
}
