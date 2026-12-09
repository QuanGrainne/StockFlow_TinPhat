using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Suppliers.DTOs;

namespace StockFlow.Application.Features.Suppliers.Queries;

/// <summary>
/// Các cặp "NCC – mặt hàng NCC đã từng giao" lấy từ phiếu nhập hàng đã hoàn thành (cùng nguồn với trường
/// "Nhà cung cấp" của hàng hóa – ProductSupplierLookup). Màn Nhập hàng / Đặt hàng nhập dùng để:
/// - đưa NCC đã cung cấp các mặt hàng trong phiếu lên đầu danh sách chọn NCC (kèm "Đã cung cấp x/y mặt hàng");
/// - khi đã chọn NCC, ưu tiên hàng NCC đó từng giao trong ô tìm hàng.
/// Không thêm bảng: NCC mới / hàng mới chưa nhập lần nào thì chưa có cặp nào (chỉ xếp sau, không chặn chọn).
/// </summary>
public record GetSupplierProductLinksQuery : IRequest<Result<List<SupplierProductLinkDto>>>;

public class GetSupplierProductLinksQueryHandler : IRequestHandler<GetSupplierProductLinksQuery, Result<List<SupplierProductLinkDto>>>
{
    private readonly IStockFlowDbContext _context;

    public GetSupplierProductLinksQueryHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<SupplierProductLinkDto>>> Handle(GetSupplierProductLinksQuery request, CancellationToken ct)
    {
        var links = await _context.DtlGoodsReceiptItems.AsNoTracking()
            .Where(i => i.Gr.Status == "COMPLETED")
            .GroupBy(i => new { i.Gr.PartnerId, i.ProductId })
            .Select(g => new SupplierProductLinkDto(
                g.Key.PartnerId,
                g.Key.ProductId,
                g.Select(i => i.GrId).Distinct().Count(),
                g.Max(i => i.Gr.ReceivedDate)))
            .ToListAsync(ct);
        return Result.Success(links);
    }
}
