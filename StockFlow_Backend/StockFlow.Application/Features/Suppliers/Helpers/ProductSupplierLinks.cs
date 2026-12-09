using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Suppliers.Helpers;

/// <summary>
/// Đọc / ghi bảng mst_product_suppliers (NCC nào có bán mặt hàng nào).
/// Không gọi SaveChanges: handler gọi các hàm này rồi tự lưu trong transaction của mình.
/// </summary>
public static class ProductSupplierLinks
{
    /// <summary>Kiểm tra các mặt hàng trong danh sách có tồn tại; trả thông báo lỗi hoặc null.</summary>
    public static async Task<string?> ValidateProductsAsync(
        IStockFlowDbContext context, IReadOnlyCollection<SupplierProductRequest> requests, CancellationToken ct)
    {
        if (requests.Count == 0) return null;
        var ids = requests.Select(r => r.ProductId).Distinct().ToList();
        var found = await context.MstProducts.AsNoTracking()
            .Where(p => ids.Contains(p.ProductId))
            .Select(p => p.ProductId)
            .ToListAsync(ct);
        var missing = ids.Except(found).ToList();
        return missing.Count == 0
            ? null
            : $"Không tìm thấy mặt hàng #{string.Join(", #", missing)} trong danh mục.";
    }

    /// <summary>
    /// Thay danh sách mặt hàng của NCC bằng danh sách từ form: thêm dòng mới, sửa dòng cũ, xoá dòng không còn.
    /// Giá chào đổi thì cập nhật ngày cập nhật giá.
    /// </summary>
    public static async Task ReplaceAsync(
        IStockFlowDbContext context, MstBusinessPartner partner, IReadOnlyCollection<SupplierProductRequest> requests,
        CancellationToken ct)
    {
        var now = VietnamTime.Now;
        var existing = partner.PartnerId > 0
            ? await context.MstProductSuppliers.Where(l => l.PartnerId == partner.PartnerId).ToListAsync(ct)
            : new List<MstProductSupplier>();
        var byProduct = existing.ToDictionary(l => l.ProductId);
        var keep = new HashSet<int>();

        foreach (var req in requests)
        {
            keep.Add(req.ProductId);
            if (!byProduct.TryGetValue(req.ProductId, out var link))
            {
                link = new MstProductSupplier
                {
                    ProductId = req.ProductId,
                    Partner = partner,
                    CreatedAt = now,
                    PriceUpdatedAt = now,
                };
                context.MstProductSuppliers.Add(link);
            }
            else if (link.QuotedPrice != req.QuotedPrice)
            {
                link.PriceUpdatedAt = now;
            }

            link.SupplierSku = SupplierProfileRules.Clean(req.SupplierSku);
            link.QuotedPrice = req.QuotedPrice;
            link.MinOrderQty = req.MinOrderQty;
            link.LeadTimeDays = req.LeadTimeDays;
            link.IsPreferred = req.IsPreferred;
        }

        context.MstProductSuppliers.RemoveRange(existing.Where(l => !keep.Contains(l.ProductId)));
    }

    /// <summary>
    /// Nhập hàng hoàn thành từ NCC: mặt hàng nào NCC chưa có trong danh sách thì thêm vào,
    /// giá chào = giá nhập trên phiếu. Dòng đã có giữ nguyên (giá chào do người dùng quản lý).
    /// </summary>
    public static async Task EnsureFromReceiptAsync(
        IStockFlowDbContext context, int partnerId, IEnumerable<(int ProductId, decimal Price)> lines, CancellationToken ct)
    {
        var byProduct = lines
            .GroupBy(l => l.ProductId)
            .ToDictionary(g => g.Key, g => g.Last().Price);
        if (partnerId <= 0 || byProduct.Count == 0) return;

        var ids = byProduct.Keys.ToList();
        var known = await context.MstProductSuppliers.AsNoTracking()
            .Where(l => l.PartnerId == partnerId && ids.Contains(l.ProductId))
            .Select(l => l.ProductId)
            .ToListAsync(ct);
        // Dòng vừa thêm trong cùng request (chưa lưu) cũng tính là đã có
        known.AddRange(context.MstProductSuppliers.Local
            .Where(l => l.PartnerId == partnerId && ids.Contains(l.ProductId))
            .Select(l => l.ProductId));

        var now = VietnamTime.Now;
        foreach (var (productId, price) in byProduct.Where(kv => !known.Contains(kv.Key)))
        {
            context.MstProductSuppliers.Add(new MstProductSupplier
            {
                ProductId = productId,
                PartnerId = partnerId,
                QuotedPrice = price > 0 ? Math.Round(price, 2, MidpointRounding.AwayFromZero) : null,
                IsPreferred = false,
                PriceUpdatedAt = now,
                CreatedAt = now,
            });
        }
    }

    /// <summary>Danh sách mặt hàng của NCC để hiện ở tab "Mặt hàng cung cấp".</summary>
    public static Task<List<SupplierProductDto>> LoadAsync(IStockFlowDbContext context, int partnerId, CancellationToken ct) =>
        context.MstProductSuppliers.AsNoTracking()
            .Where(l => l.PartnerId == partnerId)
            .OrderBy(l => l.Product.ProductCode)
            .Select(l => new SupplierProductDto(
                l.ProductId,
                l.Product.ProductCode ?? "",
                l.Product.ProductName ?? "",
                l.Product.BaseUnit != null ? l.Product.BaseUnit.UnitName ?? "" : "",
                l.SupplierSku,
                l.QuotedPrice,
                l.MinOrderQty,
                l.LeadTimeDays,
                l.IsPreferred,
                l.PriceUpdatedAt))
            .ToListAsync(ct);
}
