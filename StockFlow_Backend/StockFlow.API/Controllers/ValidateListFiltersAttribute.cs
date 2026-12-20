using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;

namespace StockFlow.API.Controllers;

/// <summary>Kiểm tra các tham số đã bind trước khi controller tách danh sách CSV.</summary>
[AttributeUsage(AttributeTargets.Method)]
public sealed class ValidateListFiltersAttribute(params string[] statuses) : ActionFilterAttribute
{
    public bool MultipleStatuses { get; set; }

    public override async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var args = context.ActionArguments;
        var error = Validate(args, context.Controller is CustomersController);
        if (error != null)
        {
            context.Result = new BadRequestObjectResult(new { message = error });
            return;
        }

        var warehouses = new HashSet<int>();
        foreach (var key in new[] { "warehouseId", "createdWarehouseId", "warehouseIds" })
        {
            if (!args.TryGetValue(key, out var value) || value == null) continue;
            foreach (var part in value.ToString()!.Split(',', StringSplitOptions.TrimEntries))
            {
                if (!int.TryParse(part, out var id) || id <= 0)
                {
                    context.Result = new BadRequestObjectResult(new { message = "Mã kho không hợp lệ." });
                    return;
                }
                warehouses.Add(id);
            }
        }

        // Phiếu chuyển có thể liên quan đến kho đối tác. Handler giới hạn theo quyền ở ít nhất một đầu.
        if (warehouses.Count > 0)
        {
            var user = context.HttpContext.RequestServices.GetRequiredService<ICurrentUserService>();
            var allowed = await user.GetAuthorizedWarehouseIdsAsync(context.HttpContext.RequestAborted);
            if (!warehouses.IsSubsetOf(allowed))
            {
                context.Result = new ObjectResult(new { message = "Bạn không có quyền truy cập kho đã chọn." })
                    { StatusCode = StatusCodes.Status403Forbidden };
                return;
            }
        }
        await next();
    }

    private string? Validate(IDictionary<string, object?> args, bool customerFilter)
    {
        object? Value(string key) => args.TryGetValue(key, out var value) ? value : null;
        DateOnly? Day(string key) => Value(key) switch
        {
            DateTime date => DateOnly.FromDateTime(date),
            DateOnly day => day,
            _ => null
        };

        foreach (var key in new[] { "search", "productSearch" })
        {
            if (Value(key) is not string text) continue;
            text = text.Trim();
            if (text.Length > 255) return "Từ khóa tìm kiếm tối đa 255 ký tự.";
            args[key] = text.Length == 0 ? null : text;
        }

        foreach (var (start, end) in new[] { ("fromDate", "toDate"), ("createdFrom", "createdTo"), ("salesFrom", "salesTo") })
        {
            if (Day(start) > Day(end)) return "Từ ngày không được sau đến ngày.";
            // Các truy vấn lấy cận trên bằng ngày kết thúc cộng một ngày.
            if (Day(end) == DateOnly.MaxValue) return "Ngày kết thúc nằm ngoài phạm vi hỗ trợ.";
        }

        const decimal max = MoneyValidationConstants.MaxFilterAmount;
        foreach (var key in new[] { "minSales", "maxSales", "minDebt", "maxDebt" })
        {
            if (Value(key) is not decimal amount) continue;
            if (amount < -max || amount > max || decimal.Truncate(amount) != amount)
                return "Số tiền lọc phải là số nguyên có giá trị tuyệt đối không vượt quá 1.000.000.000.000 đ.";
        }
        if (Value("minSales") is < 0m || Value("maxSales") is < 0m) return "Tổng bán không được âm.";
        if ((Value("minSales") as decimal?) > (Value("maxSales") as decimal?)) return "Tổng bán từ không được lớn hơn tổng bán tới.";
        if ((Value("minDebt") as decimal?) > (Value("maxDebt") as decimal?)) return "Công nợ từ không được lớn hơn công nợ tới.";

        foreach (var key in new[] { "partnerId", "categoryId", "customerId", "productId", "materialId", "grId", "sourceWarehouseId", "destWarehouseId" })
            if (Value(key) is <= 0) return "Mã đối tượng lọc phải là số nguyên dương.";
        if (Value("sourceWarehouseId") is int source && Value("destWarehouseId") is int dest && source == dest)
            return "Kho chuyển đi và kho nhận về phải khác nhau.";
        if (Value("page") is int page && Value("pageSize") is int size &&
            (page < 1 || size is < 1 or > 100 || (long)(page - 1) * size > int.MaxValue))
            return "Số trang không hợp lệ hoặc số dòng mỗi trang nằm ngoài khoảng 1–100.";

        foreach (var key in new[] { "status", "statuses" })
        {
            if (Value(key) is not string status) continue;
            var selection = status.Trim().ToUpperInvariant();
            if (selection == "ALL") { args[key] = null; continue; }
            var parts = selection.Split(',', StringSplitOptions.TrimEntries);
            if ((!MultipleStatuses && parts.Length > 1) || parts.Any(s => !statuses.Contains(s)))
                return "Trạng thái lọc không hợp lệ.";
            args[key] = string.Join(",", parts.Distinct());
        }

        bool Invalid(string key, params string[] choices)
        {
            if (Value(key) is not string input) return false;
            var normalized = input.Trim().ToUpperInvariant();
            if (!choices.Contains(normalized)) return true;
            args[key] = normalized;
            return false;
        }
        if (customerFilter
            ? Invalid("debtStatus", "ALL", "HAS_DEBT", "NO_DEBT", "OVER_LIMIT")
            : Invalid("debtStatus", "ALL", "HAS_DEBT", "NO_DEBT", "SETTLED", "CREDIT"))
            return "Trạng thái công nợ không hợp lệ.";
        if (Invalid("gender", "ALL", "MALE", "FEMALE", "NAM", "NU", "NỮ")) return "Giới tính không hợp lệ.";
        if (Invalid("paymentMethod", "ALL", "CASH", "VIETQR", "DEBT", "TRANSFER", "BANK_TRANSFER", "CARD"))
            return "Phương thức thanh toán không hợp lệ.";
        if (Value("priceBookIds") is string books && books.Split(',').Any(s => !int.TryParse(s, out var id) || id <= 0))
            return "Mã bảng giá không hợp lệ.";
        if (Invalid("returnStatus", "ALL", "HAS_RETURN", "NO_RETURN")) return "Trạng thái trả hàng không hợp lệ.";
        if (Invalid("returnType", "STOCK", "DEFECT")) return "Loại trả hàng không hợp lệ.";
        if (Invalid("dateType", "TRANSFER", "RECEIVED")) return "Loại ngày lọc không hợp lệ.";
        if (Invalid("stockCondition", "ALL", "IN_STOCK", "OUT_OF_STOCK")) return "Điều kiện tồn kho không hợp lệ.";
        return null;
    }
}
