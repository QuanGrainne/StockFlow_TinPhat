using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.Products.DTOs;

namespace StockFlow.Application.Features.Products.Queries;

public record GetProductCategoriesQuery : IRequest<Result<List<ProductCategoryDto>>>;

public class GetProductCategoriesQueryHandler : IRequestHandler<GetProductCategoriesQuery, Result<List<ProductCategoryDto>>>
{
    private readonly IStockFlowDbContext _context;

    public GetProductCategoriesQueryHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<ProductCategoryDto>>> Handle(GetProductCategoriesQuery request, CancellationToken cancellationToken)
    {
        var categories = await _context.MstProductCategories
            .Include(c => c.MstProducts)
            .OrderBy(c => c.CategoryId)
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        var result = categories.Select(c => new ProductCategoryDto(
            CategoryId: c.CategoryId,
            CategoryName: c.CategoryName ?? $"Danh mục #{c.CategoryId}",
            Description: c.Description,
            IsActive: c.IsActive ?? true,
            // Không đếm hàng đã xoá (mã {DEL}, ẩn khỏi danh mục)
            ProductCount: c.MstProducts.Count(p => p.DeletedAt == null),
            ActiveProductCount: c.MstProducts.Count(p => p.DeletedAt == null && p.IsActive != false)
        )).ToList();

        return Result.Success(result);
    }
}
