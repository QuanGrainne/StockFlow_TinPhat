using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.PriceBooks.DTOs;
using StockFlow.Application.Features.PriceBooks.Services;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PriceBooks.Commands;

public record UpdatePriceBookPricesCommand(
    int PriceBookId,
    List<UpdateProductPriceItemDto> Items,
    DateTime? ExpectedUpdatedAt = null
) : IRequest<Result>;

public record SavePriceBatchCommand(List<UpdatePriceBookPricesCommand> Books) : IRequest<Result>;

public class SavePriceBatchHandler(IStockFlowDbContext db, IMediator mediator)
    : IRequestHandler<SavePriceBatchCommand, Result>
{
    public async Task<Result> Handle(SavePriceBatchCommand request, CancellationToken ct)
    {
        var books = request.Books;
        if (books == null || books.Count == 0 || books.Any(b => b == null || b.Items == null || b.Items.Count == 0) ||
            books.Select(b => b.PriceBookId).Distinct().Count() != books.Count)
            return Result.Failure("Danh sách bảng giá trống, thiếu dòng hoặc trùng bảng giá.");

        await using var transaction = await db.BeginTransactionAsync(ct);
        foreach (var book in books.OrderBy(b => b.PriceBookId))
        {
            await db.AcquireTransactionLockAsync($"price-book:{book.PriceBookId}", ct);
            var result = await mediator.Send(book, ct);
            if (!result.IsSuccess) return result;
        }
        await transaction.CommitAsync(ct);
        return Result.Success();
    }
}

public class UpdatePriceBookPricesCommandValidator : AbstractValidator<UpdatePriceBookPricesCommand>
{
    public UpdatePriceBookPricesCommandValidator()
    {
        RuleFor(x => x.PriceBookId)
            .GreaterThan(0).WithMessage("ID bảng giá không hợp lệ.");

        RuleForEach(x => x.Items).ChildRules(item =>
        {
            item.RuleFor(i => i.ProductId)
                .GreaterThan(0).WithMessage("ID sản phẩm không hợp lệ.");
            item.RuleFor(i => i.Price)
                .GreaterThanOrEqualTo(0).WithMessage("Đơn giá không được âm.")
                .LessThanOrEqualTo(PriceBookFormulaRules.MaxPrice)
                .WithMessage($"Đơn giá không được vượt quá {PriceBookFormulaRules.MaxPrice:N0} đ.");
        });
    }
}

public class UpdatePriceBookPricesCommandHandler : IRequestHandler<UpdatePriceBookPricesCommand, Result>
{
    private readonly IStockFlowDbContext _context;

    public UpdatePriceBookPricesCommandHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result> Handle(UpdatePriceBookPricesCommand request, CancellationToken cancellationToken)
    {
        if (request.Items == null || !request.Items.Any())
        {
            return Result.Failure("Vui lòng nhập ít nhất một dòng giá.");
        }

        var pb = await _context.MstPriceBooks
            .FirstOrDefaultAsync(p => p.PriceBookId == request.PriceBookId, cancellationToken);

        if (pb == null)
        {
            return Result.Failure("Không tìm thấy bảng giá.");
        }

        if (request.ExpectedUpdatedAt.HasValue && (pb.UpdatedAt ?? pb.CreatedAt) != request.ExpectedUpdatedAt)
            return Result.Failure($"Bảng giá {pb.PriceBookName} đã thay đổi. Vui lòng tải lại trang và kiểm tra giá trước khi lưu.");
        if (!pb.IsDefault && !string.IsNullOrWhiteSpace(pb.FormulaBaseType))
            return Result.Failure("Hãy tắt liên kết công thức trước khi sửa giá trực tiếp.");
        if (request.Items.Any(i => i == null))
            return Result.Failure("Dòng giá không hợp lệ.");
        if (request.Items.GroupBy(i => (i.ProductId, Unit: i.UnitCode?.Trim().ToUpperInvariant() ?? ""))
            .Any(g => g.Count() > 1))
            return Result.Failure("Trùng hàng hóa và đơn vị tính trong cùng bảng giá.");

        // Chặn đơn giá vô lý / tràn cột numeric ngay từ đầu (áp cho cả giá đơn vị quy đổi)
        foreach (var item in request.Items)
        {
            if (item.ProductId <= 0)
                return Result.Failure("ID sản phẩm không hợp lệ.");
            if (decimal.Truncate(item.Price) != item.Price)
                return Result.Failure("Đơn giá VNĐ phải là số nguyên.");
            if (item.Price < 0)
                return Result.Failure("Đơn giá không được âm.");
            if (item.Price > PriceBookFormulaRules.MaxPrice)
                return Result.Failure($"Đơn giá không được vượt quá {PriceBookFormulaRules.MaxPrice:N0} đ.");
        }

        // Giá đơn vị quy đổi (UnitCode) chỉ sửa ở Bảng giá chung: lưu vào giá bán của đơn vị trong variants_json
        var unitItems = request.Items.Where(i => !string.IsNullOrWhiteSpace(i.UnitCode)).ToList();
        var baseItems = request.Items.Where(i => string.IsNullOrWhiteSpace(i.UnitCode)).ToList();
        if (unitItems.Count > 0 && !pb.IsDefault)
        {
            return Result.Failure("Giá của đơn vị quy đổi chỉ sửa được ở Bảng giá chung.");
        }

        // Kiểm tra cả lô trước khi thay đổi giá cơ bản hoặc giá đơn vị quy đổi.
        var productIds = baseItems.Select(i => i.ProductId).Distinct().ToList();
        var productQuery = _context.MstProducts.Where(p => productIds.Contains(p.ProductId));
        var products = pb.IsDefault ? await productQuery.ToListAsync(cancellationToken) : null;
        var foundCount = products?.Count ?? await productQuery.CountAsync(cancellationToken);
        if (foundCount != productIds.Count)
            return Result.Failure("Một số sản phẩm không tồn tại trong danh mục.");

        if (unitItems.Count > 0)
        {
            var unitError = await UpdateUnitSalePricesAsync(unitItems, cancellationToken);
            if (unitError != null) return Result.Failure(unitError);
        }

        var existingItems = await _context.DtlPriceBookItems
            .Where(i => i.PriceBookId == request.PriceBookId && productIds.Contains(i.ProductId))
            .ToListAsync(cancellationToken);

        var existingMap = existingItems.ToDictionary(i => i.ProductId, i => i);

        foreach (var item in baseItems)
        {
            var validPrice = Math.Max(0, item.Price);
            if (existingMap.TryGetValue(item.ProductId, out var existing))
            {
                existing.Price = validPrice;
                existing.UpdatedAt = VietnamTime.Now;
            }
            else
            {
                await _context.DtlPriceBookItems.AddAsync(new DtlPriceBookItem
                {
                    PriceBookId = request.PriceBookId,
                    ProductId = item.ProductId,
                    Price = validPrice,
                    UpdatedAt = VietnamTime.Now
                }, cancellationToken);
            }
        }

        pb.UpdatedAt = VietnamTime.Now;

        var prices = baseItems.ToDictionary(i => i.ProductId, i => i.Price);
        if (products != null)
            foreach (var product in products)
                product.StandardPrice = prices[product.ProductId];

        var error = await LinkedPrices.PropagateAsync(_context, pb.PriceBookId, pb.IsDefault, prices, cancellationToken);
        if (error != null) return Result.Failure(error);

        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }

    /// <summary>
    /// Ghi giá bán của đơn vị quy đổi (theo mã đơn vị) vào variants_json của hàng: mọi dòng "variants" có Code trùng.
    /// Trả thông báo lỗi nếu không tìm thấy đơn vị; null = thành công (chưa SaveChanges).
    /// </summary>
    private async Task<string?> UpdateUnitSalePricesAsync(List<UpdateProductPriceItemDto> unitItems, CancellationToken ct)
    {
        var ids = unitItems.Select(i => i.ProductId).Distinct().ToList();
        var products = await _context.MstProducts.Where(p => ids.Contains(p.ProductId)).ToListAsync(ct);
        foreach (var group in unitItems.GroupBy(i => i.ProductId))
        {
            var product = products.FirstOrDefault(p => p.ProductId == group.Key);
            if (product == null || string.IsNullOrWhiteSpace(product.VariantsJson))
            {
                return $"Không tìm thấy hàng hóa có đơn vị quy đổi (id {group.Key}).";
            }

            JsonNode? root;
            try
            {
                root = JsonNode.Parse(product.VariantsJson);
            }
            catch (System.Text.Json.JsonException)
            {
                return $"Dữ liệu đơn vị của hàng {product.ProductCode} bị lỗi, không lưu được giá.";
            }
            var variants = (root?["variants"] ?? root?["Variants"]) as JsonArray;
            if (variants == null)
            {
                return $"Hàng {product.ProductCode} chưa thiết lập đơn vị quy đổi.";
            }

            foreach (var item in group)
            {
                var code = item.UnitCode!.Trim();
                var matched = false;
                foreach (var v in variants.OfType<JsonObject>())
                {
                    var vCode = (v["Code"] ?? v["code"])?.GetValue<string>();
                    if (vCode == null || !vCode.Trim().Equals(code, StringComparison.OrdinalIgnoreCase)) continue;
                    var key = v.ContainsKey("SalePrice") || !v.ContainsKey("salePrice") ? "SalePrice" : "salePrice";
                    v[key] = Math.Max(0, item.Price);
                    matched = true;
                }
                if (!matched)
                {
                    return $"Không tìm thấy đơn vị có mã {code} của hàng {product.ProductCode}.";
                }
            }
            product.VariantsJson = root!.ToJsonString();
        }
        return null;
    }
}
