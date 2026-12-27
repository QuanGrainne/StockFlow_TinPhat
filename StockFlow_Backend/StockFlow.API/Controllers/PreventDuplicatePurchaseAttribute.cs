using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace StockFlow.API.Controllers;

// Chặn bấm lưu hai lần khi cùng yêu cầu đang chạy. Khóa chứng từ trong DB
// vẫn cần thiết cho các nhân viên hoặc tiến trình khác nhau.
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class PreventDuplicatePurchaseAttribute : ActionFilterAttribute
{
    private static readonly ConcurrentDictionary<string, byte> InFlight = new();

    public override async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var http = context.HttpContext;
        var request = http.Request;
        if (HttpMethods.IsGet(request.Method))
        {
            await next();
            return;
        }

        var user = http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? http.User.Identity?.Name;
        var body = JsonSerializer.Serialize(context.ActionArguments
            .Where(pair => pair.Value is not CancellationToken).OrderBy(pair => pair.Key));
        var key = $"{user}|{request.Method}|{request.Path}|{request.QueryString}|{body}";
        if (!InFlight.TryAdd(key, 0))
        {
            context.Result = new ConflictObjectResult(new { message = "Yêu cầu này đang được xử lý. Vui lòng chờ kết quả." });
            return;
        }

        try { await next(); }
        finally { InFlight.TryRemove(key, out _); }
    }
}
