using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using StockFlow.Application.Features.Suppliers.Commands;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Application.Common;
using StockFlow.Application.Features.Suppliers.Queries;
using StockFlow.API.Authorization;
using StockFlow.Domain.Services;

using StockFlow.Application.Features.WarehousePermissions.DTOs;
using StockFlow.Application.Features.WarehousePermissions.Queries;

namespace StockFlow.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class SuppliersController : ControllerBase
{
    private readonly IMediator _mediator;

    public SuppliersController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>
    /// Lấy danh sách Nhà cung cấp (hỗ trợ tìm kiếm từ khóa, lọc theo tình trạng nợ, trạng thái hoạt động và theo Chi nhánh/Kho nhập hàng).
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(List<SupplierDto>), StatusCodes.Status200OK)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers", "feat-purchase", "feat-purchase-orders", "feat-purchase-returns")]
    [ValidateListFilters("ACTIVE", "INACTIVE")]
    public async Task<IActionResult> GetSuppliers(
        [FromQuery] string? search,
        [FromQuery] string? debtStatus,
        [FromQuery] string? status,
        [FromQuery] int? warehouseId,
        [FromQuery] DateTime? fromDate,
        [FromQuery] DateTime? toDate,
        [FromQuery] decimal? minDebt = null,
        [FromQuery] decimal? maxDebt = null)
    {
        var result = await _mediator.Send(new GetSuppliersQuery(search, debtStatus, status, warehouseId, fromDate, toDate, minDebt, maxDebt));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Các cặp NCC – mặt hàng NCC đã từng giao (từ phiếu nhập hoàn thành): màn Nhập hàng / Đặt hàng nhập
    /// dùng để xếp NCC phù hợp với hàng trong phiếu lên đầu và ưu tiên hàng của NCC đang chọn khi tìm hàng.
    /// </summary>
    [HttpGet("product-links")]
    [ProducesResponseType(typeof(List<SupplierProductLinkDto>), StatusCodes.Status200OK)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers", "feat-purchase", "feat-purchase-orders", "feat-purchase-returns")]
    public async Task<IActionResult> GetSupplierProductLinks()
    {
        var result = await _mediator.Send(new GetSupplierProductLinksQuery());
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>
    /// Gợi ý NCC cho các mặt hàng đang lập phiếu (BUG-03): mọi NCC có mặt hàng, kèm giá nhập, số lần mua 12 tháng,
    /// tỷ lệ lỗi, số ngày giao. sort = recommended (mặc định, 60% giá + 40% số lần mua) | price | purchases.
    /// </summary>
    [HttpGet("suggestions")]
    [ProducesResponseType(typeof(List<SupplierSuggestionDto>), StatusCodes.Status200OK)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers", "feat-purchase", "feat-purchase-orders", "feat-purchase-returns")]
    public async Task<IActionResult> GetSupplierSuggestions([FromQuery] List<int>? productIds, [FromQuery] string? sort)
    {
        var mode = sort?.Trim().ToLowerInvariant() switch
        {
            "price" => SupplierSortMode.LowestPrice,
            "purchases" => SupplierSortMode.MostPurchased,
            _ => SupplierSortMode.Recommended,
        };
        var result = await _mediator.Send(new GetSupplierSuggestionsQuery(productIds ?? new List<int>(), mode));
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>
    /// Lấy danh sách các Chi nhánh / Kho nhập hàng khả dụng trong hệ thống.
    /// </summary>
    [HttpGet("warehouses")]
    public async Task<IActionResult> GetWarehouses()
    {
        var result = await _mediator.Send(new GetWarehouseFacilitiesQuery());
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok((result.Value ?? Enumerable.Empty<WarehouseFacilityDto>()).Where(w => w.Status == "ACTIVE"));
    }

    /// <summary>
    /// Lấy thông tin chi tiết một Nhà cung cấp kèm danh sách các chứng từ nhập kho gần đây.
    /// </summary>
    [HttpGet("{id}")]
    [ProducesResponseType(typeof(SupplierDetailDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> GetSupplierById(int id)
    {
        var result = await _mediator.Send(new GetSupplierByIdQuery(id));
        if (!result.IsSuccess)
        {
            return NotFound(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Thêm mới một Nhà cung cấp (hỗ trợ tự động sinh mã NCCxxxxxx hoặc kiểm tra trùng lặp mã thủ công).
    /// </summary>
    [HttpPost]
    [ProducesResponseType(typeof(SupplierDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("PARTNER_CREATE")]
    [RequireFeature("feat-suppliers", "feat-purchase", "feat-purchase-orders")]
    public async Task<IActionResult> CreateSupplier([FromBody] CreateSupplierRequest request)
    {
        var result = await _mediator.Send(new CreateSupplierCommand(request));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Cập nhật thông tin Nhà cung cấp (tên, số điện thoại, email, địa chỉ, hạn mức nợ, nợ hiện tại).
    /// </summary>
    [HttpPut("{id}")]
    [ProducesResponseType(typeof(SupplierDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [RequirePermission("PARTNER_UPDATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> UpdateSupplier(int id, [FromBody] UpdateSupplierRequest request)
    {
        var result = await _mediator.Send(new UpdateSupplierCommand(id, request));
        if (!result.IsSuccess)
        {
            if (result.Error?.Contains("Không tìm thấy") == true)
            {
                return NotFound(new { message = result.Error });
            }
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Bật / Tắt trạng thái hoạt động của Nhà cung cấp (Đang giao dịch ACTIVE / Ngừng giao dịch INACTIVE).
    /// </summary>
    [HttpPatch("{id}/toggle-status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("PARTNER_UPDATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> ToggleSupplierStatus(int id)
    {
        var result = await _mediator.Send(new ToggleSupplierStatusCommand(id));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(new { isActive = result.Value });
    }

    /// <summary>
    /// Xóa Nhà cung cấp hoặc tự động chuyển sang ngừng hoạt động nếu đã phát sinh chứng từ nhập kho / công nợ.
    /// </summary>
    /// <summary>
    /// Tạo phiếu chi thanh toán nợ nhà cung cấp (PC000001...), có thể phân bổ vào các phiếu nhập còn nợ.
    /// </summary>
    [HttpPost("{id}/payments")]
    [ProducesResponseType(typeof(SupplierPaymentResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("FIN_CREATE")]
    [RequireFeature("feat-suppliers")]
    [PreventDuplicatePurchase]
    public async Task<IActionResult> CreateSupplierPayment(int id, [FromBody] CreateSupplierPaymentRequest request)
    {
        var result = await _mediator.Send(new CreateSupplierPaymentCommand(id, request));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Phiếu thu tiền từ nhà cung cấp (PT000001...) khi NCC đang nợ cửa hàng (Nợ cần trả &lt; 0);
    /// tiền tự trừ vào các phiếu trả hàng nhập NCC còn nợ (cũ nhất trước).
    /// </summary>
    [HttpPost("{id}/refunds")]
    [ProducesResponseType(typeof(SupplierRefundReceiptResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("FIN_CREATE")]
    [RequireFeature("feat-suppliers")]
    [PreventDuplicatePurchase]
    public async Task<IActionResult> CreateSupplierRefundReceipt(int id, [FromBody] CreateSupplierRefundReceiptRequest request)
    {
        var result = await _mediator.Send(new CreateSupplierRefundReceiptCommand(id, request));
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>Hủy phiếu thu tiền NCC PT... (Nợ cần trả NCC trừ lại số tiền của phiếu; phiếu trả hàng nhập được trừ lại "NCC đã trả")</summary>
    [HttpPost("{id}/refunds/{code}/cancel")]
    [RequirePermission("FIN_UPDATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> CancelSupplierRefundReceipt(int id, string code)
    {
        var result = await _mediator.Send(new CancelSupplierRefundReceiptCommand(id, code));
        return result.IsSuccess ? Ok(new { success = true }) : BadRequest(new { message = result.Error });
    }

    /// <summary>Xem phiếu công nợ NCC theo mã: PC... (thanh toán NCC) hoặc PT... (NCC trả tiền)</summary>
    [HttpGet("{id}/vouchers/{code}")]
    [ProducesResponseType(typeof(DebtVoucherDetailDto), StatusCodes.Status200OK)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> GetSupplierVoucher(int id, string code)
    {
        var result = await _mediator.Send(new GetSupplierVoucherQuery(id, code));
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>
    /// Điều chỉnh công nợ nhà cung cấp: đặt Nợ cần trả NCC bằng giá trị nhập (âm = NCC nợ cửa hàng, 0 = hết nợ), ghi phiếu DC000001...
    /// </summary>
    [HttpPost("{id}/debt-adjustments")]
    [ProducesResponseType(typeof(AdjustSupplierDebtResultDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("FIN_CREATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> AdjustSupplierDebt(int id, [FromBody] AdjustSupplierDebtRequest request)
    {
        var result = await _mediator.Send(new AdjustSupplierDebtCommand(id, request));
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>Xem phiếu điều chỉnh công nợ NCC DC... (giá trị nợ sau điều chỉnh, ngày, người tạo, mô tả)</summary>
    [HttpGet("{id}/debt-adjustments/{code}")]
    [ProducesResponseType(typeof(SupplierDebtAdjustmentDto), StatusCodes.Status200OK)]
    [RequirePermission("PARTNER_READ")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> GetSupplierDebtAdjustment(int id, string code)
    {
        var result = await _mediator.Send(new GetSupplierDebtAdjustmentQuery(id, code));
        return result.IsSuccess ? Ok(result.Value) : BadRequest(new { message = result.Error });
    }

    /// <summary>Sửa phiếu điều chỉnh công nợ NCC: giá trị nợ sau điều chỉnh, ngày, mô tả</summary>
    [HttpPut("{id}/debt-adjustments/{code}")]
    [RequirePermission("FIN_UPDATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> UpdateSupplierDebtAdjustment(int id, string code, [FromBody] AdjustSupplierDebtRequest request)
    {
        var result = await _mediator.Send(new UpdateSupplierDebtAdjustmentCommand(id, code, request));
        return result.IsSuccess ? Ok(new { success = true }) : BadRequest(new { message = result.Error });
    }

    /// <summary>Xóa (hủy) phiếu điều chỉnh công nợ NCC: nợ cần trả trừ lại chênh lệch của phiếu</summary>
    [HttpPost("{id}/debt-adjustments/{code}/cancel")]
    [RequirePermission("FIN_UPDATE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> CancelSupplierDebtAdjustment(int id, string code)
    {
        var result = await _mediator.Send(new CancelSupplierDebtAdjustmentCommand(id, code));
        return result.IsSuccess ? Ok(new { success = true }) : BadRequest(new { message = result.Error });
    }

    [HttpDelete("{id}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [RequirePermission("PARTNER_DELETE")]
    [RequireFeature("feat-suppliers")]
    public async Task<IActionResult> DeleteSupplier(int id)
    {
        var result = await _mediator.Send(new DeleteSupplierCommand(id));
        if (!result.IsSuccess)
        {
            return BadRequest(new { message = result.Error });
        }
        return Ok(new { success = true });
    }
}
