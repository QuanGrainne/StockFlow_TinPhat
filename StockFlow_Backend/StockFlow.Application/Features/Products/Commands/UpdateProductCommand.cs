using MediatR;
using StockFlow.Application.Features.PriceBooks.Services;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Products.DTOs;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;

namespace StockFlow.Application.Features.Products.Commands;

public record UpdateProductCommand(int ProductId, UpdateProductRequest Request) : IRequest<Result<ProductDto>>;

public class UpdateProductCommandHandler : IRequestHandler<UpdateProductCommand, Result<ProductDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;
    private readonly IImageStorage _imageStorage;

    public UpdateProductCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUser, IImageStorage imageStorage)
    {
        _context = context;
        _currentUser = currentUser;
        _imageStorage = imageStorage;
    }

    public async Task<Result<ProductDto>> Handle(UpdateProductCommand command, CancellationToken cancellationToken)
    {
        await using var transaction = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("product-catalog:codes", cancellationToken);
        var product = await _context.MstProducts
            .Include(p => p.Category)
            .Include(p => p.BaseUnit)
            .Include(p => p.TrxInventoryBalances)
            .FirstOrDefaultAsync(p => p.ProductId == command.ProductId, cancellationToken);

        if (product == null)
        {
            return Result.Failure<ProductDto>("Không tìm thấy thông tin hàng hóa.");
        }

        var req = command.Request;

        var normalizedName = req.Name == null ? null : ProductFormValidation.NormalizeName(req.Name);
        var formError = await ProductFormValidation.CheckAsync(_context, normalizedName, req.Type,
            req.CategoryId, req.CategoryName, req.BaseUnitId, req.Uom, req.Brand, req.LocationName,
            req.Description, req.Dimensions, req.LeadTimeDays, req.ImageUrl, cancellationToken);
        if (formError != null) return Result.Failure<ProductDto>(formError);
        var stocks = req.WarehouseStocks?.ToList() ?? new List<ProductWarehouseQuantity>();
        var stockError = await ProductFormValidation.CheckStocksAsync(_context, _currentUser, stocks, req.InitialStock, cancellationToken);
        if (stockError != null) return Result.Failure<ProductDto>(stockError);

        var numericError = ProductNumericLimits.Validate(
            req.CostPrice, req.StandardPrice, req.InitialStock,
            req.MinSafeStock ?? req.ReorderPoint ?? product.MinSafeStock ?? product.ReorderPoint,
            req.MaxSafeStock ?? product.MaxSafeStock, req.ReorderPoint, req.Weight);
        if (numericError != null)
        {
            return Result.Failure<ProductDto>(numericError);
        }

        var variantsJson = product.VariantsJson;
        if (!string.IsNullOrEmpty(req.VariantsJson))
        {
            variantsJson = req.VariantsJson;
        }
        else if (req.Variants != null || req.Units != null || req.Attributes != null || req.Supplier != null)
        {
            var units = req.Units;
            var attributes = req.Attributes;
            var variants = req.Variants;
            string? supplierToSave = req.Supplier?.Trim();
            // Mã nhóm hàng cùng loại (từ import danh mục) không có trên form sửa → giữ nguyên
            string? groupCode = null;

            if (!string.IsNullOrEmpty(product.VariantsJson))
            {
                try
                {
                    using var doc = System.Text.Json.JsonDocument.Parse(product.VariantsJson);
                    var root = doc.RootElement;
                    if (units == null && root.TryGetProperty("units", out var uEl))
                    {
                        units = System.Text.Json.JsonSerializer.Deserialize<List<ProductConversionUnitDto>>(uEl.GetRawText());
                    }
                    if (attributes == null && root.TryGetProperty("attributes", out var aEl))
                    {
                        attributes = System.Text.Json.JsonSerializer.Deserialize<List<ProductAttributeDto>>(aEl.GetRawText());
                    }
                    if (variants == null && root.TryGetProperty("variants", out var vEl))
                    {
                        variants = System.Text.Json.JsonSerializer.Deserialize<List<ProductVariantItemDto>>(vEl.GetRawText());
                    }
                    if (req.Supplier == null && root.TryGetProperty("supplier", out var supEl))
                    {
                        supplierToSave = supEl.GetString();
                    }
                    if (root.TryGetProperty("groupCode", out var grpEl) && grpEl.ValueKind == System.Text.Json.JsonValueKind.String)
                    {
                        groupCode = grpEl.GetString();
                    }
                }
                catch { }
            }

            variantsJson = System.Text.Json.JsonSerializer.Serialize(new
            {
                units = units,
                attributes = attributes,
                variants = variants,
                supplier = supplierToSave,
                groupCode
            });
        }

        if (req.Barcode != null || variantsJson != product.VariantsJson || (!string.IsNullOrWhiteSpace(req.Code) && req.Code != product.ProductCode))
        {
            var codes = await ProductCodes.LoadAsync(_context, cancellationToken);
            var resolved = codes.Resolve(req.Code, variantsJson, product);
            if (resolved.Error != null) return Result.Failure<ProductDto>(resolved.Error);
            if (codes.ValidateConfig(resolved.Json, req.Barcode ?? product.Barcode, product.ProductId) is { } issue)
                return Result.Failure<ProductDto>(issue);
            product.ProductCode = resolved.Code;
            product.VariantsJson = resolved.Json;
        }

        // Lưu ảnh thành file trước mọi thay đổi (handler có SaveChanges giữa chừng khi tạo nhóm hàng/đơn vị mới)
        ImageStoreResult? image = null;
        if (req.ImageUrl != null)
        {
            image = await _imageStorage.StoreAsync(req.ImageUrl, cancellationToken);
            if (image.Rejected)
            {
                return Result.Failure<ProductDto>(image.Error!);
            }
        }


        if (normalizedName != null)
        {
            product.ProductName = normalizedName;
        }

        if (!string.IsNullOrWhiteSpace(req.Type))
        {
            product.ProductType = req.Type.Trim().ToUpper();
        }

        if (req.CategoryId.HasValue && req.CategoryId.Value > 0)
        {
            product.CategoryId = req.CategoryId.Value;
        }
        else if (!string.IsNullOrWhiteSpace(req.CategoryName))
        {
            var defaultCatName = req.CategoryName.Trim();
            var cat = await _context.MstProductCategories
                .FirstOrDefaultAsync(c => c.CategoryName != null && c.CategoryName.ToLower() == defaultCatName.ToLower(), cancellationToken);

            if (cat == null)
            {
                cat = new MstProductCategory
                {
                    CategoryName = defaultCatName,
                    Description = $"Nhóm hàng {defaultCatName}",
                    IsActive = true
                };
                await _context.MstProductCategories.AddAsync(cat, cancellationToken);
                await _context.SaveChangesAsync(cancellationToken);
            }
            product.CategoryId = cat.CategoryId;
        }

        var previousUnitId = product.BaseUnitId;
        if (req.BaseUnitId.HasValue && req.BaseUnitId.Value > 0)
        {
            product.BaseUnitId = req.BaseUnitId.Value;
        }
        else if (!string.IsNullOrWhiteSpace(req.Uom) &&
                 !string.Equals(req.Uom.Trim(), product.BaseUnit?.UnitName, StringComparison.OrdinalIgnoreCase))
        {
            var uomName = req.Uom.Trim();
            var unit = await _context.MstUnits
                .FirstOrDefaultAsync(u => (u.UnitName != null && u.UnitName.ToLower() == uomName.ToLower()) ||
                                          (u.Abbreviation != null && u.Abbreviation.ToLower() == uomName.ToLower()), cancellationToken);

            if (unit == null)
            {
                unit = new MstUnit
                {
                    UnitName = uomName,
                    Abbreviation = uomName.Length > 10 ? uomName[..10] : uomName
                };
                await _context.MstUnits.AddAsync(unit, cancellationToken);
                await _context.SaveChangesAsync(cancellationToken);
            }
            product.BaseUnitId = unit.UnitId;
        }

        if (product.BaseUnitId != previousUnitId &&
            (product.TrxInventoryBalances.Any(i => i.Quantity != 0) ||
             await _context.TrxInventoryTransactions.AnyAsync(i => i.ProductId == product.ProductId, cancellationToken) ||
             await _context.DtlOrderItems.AnyAsync(i => i.ProductId == product.ProductId, cancellationToken) ||
             await _context.DtlGoodsReceiptItems.AnyAsync(i => i.ProductId == product.ProductId, cancellationToken) ||
             await ProductFormValidation.OtherReferenceAsync(_context, product.ProductId, cancellationToken) != null))
            return Result.Failure<ProductDto>("Không thể đổi đơn vị cơ bản khi hàng còn tồn kho hoặc đã có chứng từ.");

        if (req.CostPrice.HasValue)
        {
            // Giá vốn hiển thị theo từng kho lấy từ TrxInventoryBalances.UnitCost → phải cập nhật cả các dòng tồn,
            // nếu chỉ sửa MovingAverageCost thì màn hình vẫn hiện giá vốn cũ của kho.
            var newCost = CostingPolicy.RoundCost(Math.Max(0, req.CostPrice.Value));
            var scopeIds = req.CostWarehouseIds?.Where(id => id > 0).Distinct().ToList();
            var applyAll = scopeIds == null || scopeIds.Count == 0;

            // Thẻ kho: mỗi kho có giá vốn thay đổi ghi 1 dòng "Cập nhật giá vốn" (SL 0, tồn cuối = tổng tồn của kho),
            // dùng chung 1 mã CB cho lần sửa này. Giá vốn tính theo cả kho nên mọi dòng tồn (lô / vị trí) cùng nhận giá mới.
            int? costUpdateRef = null;
            var now = VietnamTime.Now;

            foreach (var warehouse in product.TrxInventoryBalances
                         .Where(b => applyAll || scopeIds!.Contains(b.WarehouseId))
                         .GroupBy(b => b.WarehouseId))
            {
                var rows = warehouse.ToList();
                var changed = rows.Any(b => CostingPolicy.RoundCost(b.UnitCost ?? 0) != newCost);
                foreach (var balance in rows)
                {
                    balance.UnitCost = newCost;
                    balance.LastUpdated = now;
                }

                if (changed && _currentUser.UserId.HasValue)
                {
                    costUpdateRef ??= (int)await _context.GetNextSequenceValueAsync("stockflow.seq_cost_update", cancellationToken);
                    _context.TrxInventoryTransactions.Add(new TrxInventoryTransaction
                    {
                        WarehouseId = warehouse.Key,
                        ProductId = product.ProductId,
                        TransactionType = "COST_UPDATE",
                        Quantity = 0,
                        ReferenceType = "COST_UPDATE",
                        ReferenceId = costUpdateRef,
                        TransactionDate = now,
                        CreatedBy = _currentUser.UserId.Value,
                        UnitCost = newCost,
                        BalanceAfter = rows.Sum(b => b.Quantity ?? 0),
                    });
                }
            }

            // Giá vốn chung = bình quân theo SL trên mọi kho (đổi giá vốn tất cả kho thì bằng đúng giá mới)
            product.MovingAverageCost = applyAll
                ? newCost
                : InventoryCosting.CostOf(product.TrxInventoryBalances, newCost);
        }

        if (req.StandardPrice.HasValue && req.StandardPrice != product.StandardPrice)
        {
            product.StandardPrice = req.StandardPrice.Value;

            // Giữ dòng Bảng giá chung (nếu đã có) khớp với Giá bán mới
            var defaultBookItem = await _context.DtlPriceBookItems
                .Where(i => i.ProductId == product.ProductId && i.PriceBook.IsDefault)
                .FirstOrDefaultAsync(cancellationToken);
            if (defaultBookItem != null)
            {
                defaultBookItem.Price = req.StandardPrice.Value;
                defaultBookItem.UpdatedAt = VietnamTime.Now;
            }
            var defaultBook = await _context.MstPriceBooks.FirstOrDefaultAsync(b => b.IsDefault, cancellationToken);
            if (defaultBook != null) defaultBook.UpdatedAt = VietnamTime.Now;
            var error = await LinkedPrices.PropagateAsync(_context, defaultBook?.PriceBookId, true,
                new Dictionary<int, decimal> { [product.ProductId] = req.StandardPrice.Value }, cancellationToken);
            if (error != null) return Result.Failure<ProductDto>(error);
        }

        if (req.MinSafeStock.HasValue)
        {
            product.MinSafeStock = req.MinSafeStock.Value;
            product.ReorderPoint = req.MinSafeStock.Value;
        }
        else if (req.ReorderPoint.HasValue)
        {
            product.ReorderPoint = req.ReorderPoint.Value;
            product.MinSafeStock = req.ReorderPoint.Value;
        }

        if (req.MaxSafeStock.HasValue)
        {
            product.MaxSafeStock = req.MaxSafeStock.Value;
        }

        // MRP: thời gian giao 0–365 ngày; ClearLeadTime = true thì về "chưa khai báo"
        if (req.ClearLeadTime == true)
        {
            product.LeadTimeDays = null;
        }
        else if (req.LeadTimeDays.HasValue)
        {
            if (req.LeadTimeDays is < 0 or > ProductLeadTime.MaxDays)
                return Result.Failure<ProductDto>(ProductLeadTime.RangeMessage);
            product.LeadTimeDays = req.LeadTimeDays.Value;
        }

        if (req.Barcode != null)
        {
            product.Barcode = req.Barcode.Trim();
        }

        if (req.Brand != null)
        {
            product.Brand = req.Brand.Trim();
        }

        if (req.Weight.HasValue)
        {
            product.Weight = req.Weight.Value;
        }

        if (req.Dimensions != null)
        {
            product.Dimensions = req.Dimensions.Trim();
        }

        if (req.LocationName != null)
        {
            product.LocationName = req.LocationName.Trim();
        }

        if (req.IsDirectSale.HasValue)
        {
            product.IsDirectSale = req.IsDirectSale.Value;
        }

        if (req.HasRewardPoints.HasValue)
        {
            product.HasRewardPoints = req.HasRewardPoints.Value;
        }

        if (image != null)
        {
            product.ImageUrl = image.Url;
        }

        if (req.Description != null)
        {
            product.Description = req.Description.Trim();
        }

        if (req.IsActive.HasValue)
        {
            product.IsActive = req.IsActive.Value;
        }

        if (req.InitialStock.HasValue)
        {
            if (req.InitialWarehouseId is not > 0)
                return Result.Failure<ProductDto>("Vui lòng chọn kho cần điều chỉnh tồn.");
            stocks.Add(new ProductWarehouseQuantity(req.InitialWarehouseId.Value, req.InitialStock.Value));
            var error = await ProductFormValidation.CheckStocksAsync(_context, _currentUser, stocks, null, cancellationToken);
            if (error != null) return Result.Failure<ProductDto>(error);
        }

        await _context.SaveChangesAsync(cancellationToken);

        if (stocks.Count > 0)
        {
            var handler = new AdjustProductStockHandler(_context, _currentUser);
            foreach (var stock in stocks.OrderBy(s => s.WarehouseId))
            {
                var adjustment = new AdjustProductStockRequest(stock.WarehouseId, stock.Quantity, "SET", "Cân chỉnh tồn kho từ form hàng hóa");
                var result = await handler.Handle(new AdjustProductStockCommand(product.ProductId, adjustment), cancellationToken);
                if (!result.IsSuccess) return Result.Failure<ProductDto>(result.Error!);
            }
        }

        // Reload fresh navigations
        var updatedProduct = await _context.MstProducts
            .Include(p => p.Category)
            .Include(p => p.BaseUnit)
            .Include(p => p.TrxInventoryBalances)
            .FirstAsync(p => p.ProductId == product.ProductId, cancellationToken);

        var costPrice = updatedProduct.MovingAverageCost ?? 0;
        var standardPrice = updatedProduct.StandardPrice ?? (costPrice > 0 ? Math.Round(costPrice * 1.35m, 0) : 0);
        var totalStock = updatedProduct.TrxInventoryBalances.Sum(b => b.Quantity ?? 0);

        string? resolvedSupplier = null;
        if (!string.IsNullOrEmpty(updatedProduct.VariantsJson))
        {
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(updatedProduct.VariantsJson);
                if (doc.RootElement.TryGetProperty("supplier", out var supEl))
                {
                    resolvedSupplier = supEl.GetString();
                }
            }
            catch { }
        }
        if (string.IsNullOrEmpty(resolvedSupplier))
        {
            resolvedSupplier = req.Supplier?.Trim();
        }

        var dto = new ProductDto(
            Id: updatedProduct.ProductId.ToString(),
            ProductId: updatedProduct.ProductId,
            Code: updatedProduct.ProductCode ?? "",
            Name: updatedProduct.ProductName ?? "",
            Type: updatedProduct.ProductType ?? "FINISHED",
            CategoryId: updatedProduct.CategoryId,
            CategoryName: updatedProduct.Category?.CategoryName ?? "Chung",
            BaseUnitId: updatedProduct.BaseUnitId,
            Uom: updatedProduct.BaseUnit?.UnitName ?? updatedProduct.BaseUnit?.Abbreviation ?? "Cái",
            StandardPrice: standardPrice,
            CostPrice: costPrice,
            ReorderPoint: updatedProduct.ReorderPoint ?? 0,
            StockQuantity: totalStock,
            Status: updatedProduct.IsActive != false ? "ACTIVE" : "INACTIVE",
            Barcode: updatedProduct.Barcode,
            Brand: updatedProduct.Brand,
            MinSafeStock: updatedProduct.MinSafeStock,
            MaxSafeStock: updatedProduct.MaxSafeStock,
            Weight: updatedProduct.Weight,
            Dimensions: updatedProduct.Dimensions,
            LocationName: updatedProduct.LocationName,
            IsDirectSale: updatedProduct.IsDirectSale,
            HasRewardPoints: updatedProduct.HasRewardPoints,
            ImageUrl: updatedProduct.ImageUrl,
            VariantsJson: updatedProduct.VariantsJson,
            Description: updatedProduct.Description,
            CreatedAt: updatedProduct.CreatedAt,
            Supplier: resolvedSupplier,
            LeadTimeDays: updatedProduct.LeadTimeDays
        );

        if (transaction != null) await transaction.CommitAsync(cancellationToken);
        return Result.Success(dto);
    }
}
