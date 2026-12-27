using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using StockFlow.Application.Features.Admin.Commands;
using StockFlow.Application.Features.Admin.DTOs;
using StockFlow.Application.Features.Admin.Queries;
using StockFlow.API.Authorization;

namespace StockFlow.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class StaffController : ControllerBase
{
    private readonly IMediator _mediator;

    public StaffController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>
    /// Lấy danh sách tài khoản nhân viên (hỗ trợ tìm kiếm, lọc theo trạng thái, phòng ban).
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(List<StaffDto>), StatusCodes.Status200OK)]
    [RequirePermission("AUTH_READ")]
    [RequireFeature("feat-staff")]
    [ValidateListFilters("ACTIVE", "LOCKED")]
    public async Task<IActionResult> GetStaffList([FromQuery] string? search, [FromQuery] string? status, [FromQuery] string? department)
    {
        var result = await _mediator.Send(new GetStaffListQuery(search, status, department));
        return Ok(result.Value);
    }

    [HttpGet("summary")]
    [RequirePermission("AUTH_READ")]
    [RequireFeature("feat-dashboard")]
    public async Task<IActionResult> Summary([FromServices] IStockFlowDbContext db)
    {
        var statuses = await db.SecUsers.Select(u => u.IsActive).ToListAsync(HttpContext.RequestAborted);
        return Ok(new { total = statuses.Count, locked = statuses.Count(s => s == false) });
    }

    [HttpGet("options")]
    [RequirePermission("AUTH_READ")]
    [RequireFeature("feat-staff", "feat-price-books")]
    public async Task<IActionResult> Options([FromServices] IStockFlowDbContext db)
    {
        var rows = await db.SecUsers.Where(u => u.IsActive != false)
            .Select(u => new { u.UserId, u.StaffCode, u.FullName }).ToListAsync(HttpContext.RequestAborted);
        return Ok(rows.Select(u => new { id = u.UserId.ToString(), code = u.UserId == 1 ? "NV-ADMIN" : u.StaffCode ?? $"NV-NV{u.UserId:D3}", name = u.FullName }));
    }

    [HttpGet("warehouse-access")]
    [RequirePermission("AUTH_READ")]
    [RequireFeature("feat-warehouse-perms")]
    public async Task<IActionResult> WarehouseAccess()
    {
        var result = await _mediator.Send(new GetStaffListQuery(null, null, null));
        if (!result.IsSuccess || result.Value == null) return BadRequest(new { message = result.Error });
        return Ok(result.Value.Select(s => new { s.Id, s.Code, s.Name, s.Status, s.RoleTitle, s.Department, s.AssignedWarehouses }));
    }

    public record StaffCheck(int? ExceptId, string? Username, string? Email, string? Phone);

    [HttpPost("check")]
    [RequireAdmin]
    public async Task<IActionResult> Check(StaffCheck request, [FromServices] IStockFlowDbContext db)
    {
        var others = db.SecUsers.Where(u => u.UserId != request.ExceptId);
        var username = request.Username?.Trim().ToLowerInvariant();
        var email = request.Email?.Trim().ToLowerInvariant();
        var phone = PhoneRules.Key(request.Phone);
        var ct = HttpContext.RequestAborted;
        return Ok(new {
            username = !string.IsNullOrEmpty(username) && await others.AnyAsync(u => u.Username != null && u.Username.ToLower() == username, ct),
            email = !string.IsNullOrEmpty(email) && await others.AnyAsync(u => u.Email != null && u.Email.ToLower() == email, ct),
            phone = phone != null && await others.AnyAsync(u => u.Phone == phone, ct)
        });
    }

    /// <summary>
    /// Thêm nhân viên mới, gán vai trò và kho.
    /// </summary>
    [HttpPost]
    [ProducesResponseType(typeof(StaffDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequireAdmin]
    public async Task<IActionResult> CreateStaff([FromBody] CreateStaffRequest request)
    {
        var result = await _mediator.Send(new CreateStaffCommand(request));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Cập nhật thông tin tài khoản nhân viên (họ tên, email, sđt, phòng ban, vai trò, kho phân quyền).
    /// </summary>
    [HttpPut("{id}")]
    [ProducesResponseType(typeof(StaffDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequireAdmin]
    public async Task<IActionResult> UpdateStaff(int id, [FromBody] UpdateStaffRequest request)
    {
        if (string.IsNullOrEmpty(request.Version))
            return BadRequest(new { message = "Thiếu phiên bản hồ sơ. Vui lòng tải lại danh sách nhân viên." });
        var result = await _mediator.Send(new UpdateStaffCommand(id, request));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Khóa / Mở khóa trạng thái tài khoản nhân viên.
    /// </summary>
    [HttpPatch("{id}/toggle-status")]
    [HttpPut("{id}/toggle-status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequireAdmin]
    public async Task<IActionResult> ToggleStaffStatus(int id, [FromQuery] bool? isActive)
    {
        if (!isActive.HasValue) return BadRequest(new { message = "Vui lòng chọn trạng thái tài khoản." });
        var result = await _mediator.Send(new ToggleStaffStatusCommand(id, isActive));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(new { isActive = result.Value });
    }

    /// <summary>
    /// Cấp mật khẩu tạm, buộc đổi khi đăng nhập.
    /// </summary>
    [HttpPost("{id}/reset-password")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequireAdmin]
    public async Task<IActionResult> ResetStaffPassword(int id)
    {
        var result = await _mediator.Send(new ResetStaffPasswordCommand(id));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        Response.Headers.CacheControl = "no-store";
        return Ok(new { defaultPassword = result.Value });
    }
}
