using FluentValidation;
using MediatR;
using StockFlow.Application.Features.Auth;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;

namespace StockFlow.Application.Features.Admin.Commands;

public record ResetStaffPasswordCommand(int UserId, string? NewPassword = null) : IRequest<Result<string>>;

public class ResetStaffPasswordCommandValidator : AbstractValidator<ResetStaffPasswordCommand>
{
    public ResetStaffPasswordCommandValidator()
    {
        RuleFor(x => x.NewPassword!)
            .Cascade(CascadeMode.Stop)
            .StrongPassword("Mật khẩu mới")
            .When(x => !string.IsNullOrWhiteSpace(x.NewPassword));
    }
}

public class ResetStaffPasswordCommandHandler : IRequestHandler<ResetStaffPasswordCommand, Result<string>>
{
    private readonly IStockFlowDbContext _context;
    private readonly IPasswordHasher _passwordHasher;

    private readonly ICurrentUserService? _currentUser;

    public ResetStaffPasswordCommandHandler(IStockFlowDbContext context, IPasswordHasher passwordHasher, ICurrentUserService? currentUser = null)
    {
        _currentUser = currentUser;
        _context = context;
        _passwordHasher = passwordHasher;
    }

    public async Task<Result<string>> Handle(ResetStaffPasswordCommand command, CancellationToken cancellationToken)
    {
        await using var tx = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync($"staff-password:{command.UserId}", cancellationToken);
        var user = await _context.SecUsers.Include(u => u.JncUserRoles).ThenInclude(i => i.Role).FirstOrDefaultAsync(u => u.UserId == command.UserId, cancellationToken);
        if (user == null)
        {
            return Result.Failure<string>("Không tìm thấy thông tin nhân viên.");
        }

        if (user.UserId == _currentUser?.UserId || user.UserId == 1 || string.Equals(user.Username, "admin", StringComparison.OrdinalIgnoreCase) ||
            user.JncUserRoles.Any(i => i.RoleId == 1 || Roles.Common.RoleIdentity.Code(i.Role.RoleName, i.Role.Description) == "ROLE_ADMIN"))
            return Result.Failure<string>("Không thể đặt lại mật khẩu tài khoản này. Vui lòng dùng chức năng Đổi mật khẩu.");
        user.SessionVersion++;
        user.TemporaryPasswordExpiresAt = DateTime.UtcNow.AddHours(24);
        var newPassword = string.IsNullOrWhiteSpace(command.NewPassword) ? TemporaryPassword.Generate() : command.NewPassword;
        user.PasswordHash = TemporaryPassword.Marker + _passwordHasher.Hash(newPassword);
        user.UpdatedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);

        _context.RecordAccessChange("Cấp mật khẩu tạm", $"#{user.UserId}", user.Username ?? "");
        await _context.SaveChangesAsync(cancellationToken);
        if (tx != null) await tx.CommitAsync(cancellationToken);
        return Result.Success(newPassword);
    }
}
