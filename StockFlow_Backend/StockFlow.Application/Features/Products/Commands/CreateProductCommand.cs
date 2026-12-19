using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Products.DTOs;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Products.Commands;

public record CreateProductCommand(CreateProductRequest Request) : IRequest<Result<ProductDto>>;

public class CreateProductCommandHandler : IRequestHandler<CreateProductCommand, Result<ProductDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;
    private readonly IImageStorage _imageStorage;

    public CreateProductCommandHandler(
        IStockFlowDbContext context,
        ICurrentUserService currentUserService,
        IImageStorage imageStorage)
    {
        _context = context;
        _currentUserService = currentUserService;
        _imageStorage = imageStorage;
    }

    public async Task<Result<ProductDto>> Handle(CreateProductCommand command, CancellationToken cancellationToken)
    {
        var req = command.Request;

        string? variantsJson = req.VariantsJson;
        if (string.IsNullOrEmpty(variantsJson) && (req.Variants != null || req.Units != null || req.Attributes != null || !string.IsNullOrWhiteSpace(req.Supplier)))
        {
            variantsJson = System.Text.Json.JsonSerializer.Serialize(new
            {
                units = req.Units,
                attributes = req.Attributes,
                variants = req.Variants,
                supplier = req.Supplier?.Trim()
            });
        }

        if (string.IsNullOrWhiteSpace(req.Name)) return Result.Failure<ProductDto>("Tên hàng hóa không được để trống.");
        if (req.CategoryId is not > 0 && string.IsNullOrWhiteSpace(req.CategoryName))
            return Result.Failure<ProductDto>("Vui lòng chọn nhóm hàng.");
        if (req.BaseUnitId is not > 0 && string.IsNullOrWhiteSpace(req.Uom))
            return Result.Failure<ProductDto>("Vui lòng nhập đơn vị tính cơ bản.");
        var standardPrice = req.StandardPrice ?? (req.CostPrice is > 0 and <= MoneyValidationConstants.MaxUnitPrice ? Math.Round(req.CostPrice.Value * 1.35m, 0) : 0m);
        var normalizedName = ProductFormValidation.NormalizeName(req.Name);
        var formError = await ProductFormValidation.CheckAsync(_context, normalizedName, req.Type,
            req.CategoryId, req.CategoryName, req.BaseUnitId, req.Uom, req.Brand, req.LocationName,
            req.Description, req.Dimensions, req.LeadTimeDays, req.ImageUrl, cancellationToken);
        if (formError != null) return Result.Failure<ProductDto>(formError);
        var stocks = req.WarehouseStocks ?? new List<ProductWarehouseQuantity>();
        var stockError = await ProductFormValidation.CheckStocksAsync(_context, _currentUserService, stocks, req.InitialStock, cancellationToken);
        if (stockError != null) return Result.Failure<ProductDto>(stockError);

        await using var transaction = _context.HasActiveTransaction ? null : await _context.BeginTransactionAsync(cancellationToken);
        await _context.AcquireTransactionLockAsync("product-catalog:codes", cancellationToken);
        var codes = await ProductCodes.LoadAsync(_context, cancellationToken);
        var resolved = codes.Resolve(req.Code, variantsJson);
        if (resolved.Error != null) return Result.Failure<ProductDto>(resolved.Error);
        var codeNormalized = resolved.Code;
        variantsJson = resolved.Json;
        if (codes.ValidateConfig(variantsJson, req.Barcode) is { } issue) return Result.Failure<ProductDto>(issue);

        var numericError = ProductNumericLimits.Validate(
            req.CostPrice, standardPrice, req.InitialStock,
            req.MinSafeStock, req.MaxSafeStock ?? 999999999m, req.ReorderPoint, req.Weight);
        if (numericError != null)
        {
            return Result.Failure<ProductDto>(numericError);
        }

        // Lưu ảnh thành file trên máy chủ trước khi ghi DB (ảnh không hợp lệ thì dừng, chưa ghi gì)
        var image = await _imageStorage.StoreAsync(req.ImageUrl, cancellationToken);
        if (image.Rejected)
        {
            return Result.Failure<ProductDto>(image.Error!);
        }

        // 1. Resolve Category
        int categoryId = req.CategoryId ?? 0;
        if (categoryId <= 0)
        {
            var defaultCatName = !string.IsNullOrWhiteSpace(req.CategoryName) 
                ? req.CategoryName.Trim() 
                : (req.Type?.ToUpper() == "RAW_MATERIAL" ? "Nguyên vật liệu" : "Thành phẩm");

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
            categoryId = cat.CategoryId;
        }

        // 2. Resolve Base Unit
        int baseUnitId = req.BaseUnitId ?? 0;
        if (baseUnitId <= 0)
        {
            var uomName = !string.IsNullOrWhiteSpace(req.Uom) ? req.Uom.Trim() : "Cái";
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
            baseUnitId = unit.UnitId;
        }

        // MRP: thời gian giao 0–365 ngày (rỗng = chưa khai báo)
        if (req.LeadTimeDays is < 0 or > ProductLeadTime.MaxDays)
            return Result.Failure<ProductDto>(ProductLeadTime.RangeMessage);

        // 3. Create Product
        var minSafeStock = req.MinSafeStock ?? req.ReorderPoint ?? 0m;

        var product = new MstProduct
        {
            ProductCode = codeNormalized,
            ProductName = normalizedName,
            CategoryId = categoryId,
            BaseUnitId = baseUnitId,
            ProductType = string.IsNullOrWhiteSpace(req.Type) ? "FINISHED" : req.Type.Trim().ToUpper(),
            Description = req.Description?.Trim(),
            ReorderPoint = minSafeStock,
            MinSafeStock = minSafeStock,
            MaxSafeStock = req.MaxSafeStock ?? 999999999m,
            MovingAverageCost = req.CostPrice ?? 0m,
            StandardPrice = standardPrice,
            LeadTimeDays = req.LeadTimeDays,
            Barcode = req.Barcode?.Trim(),
            Brand = req.Brand?.Trim(),
            Weight = req.Weight,
            Dimensions = req.Dimensions?.Trim(),
            LocationName = req.LocationName?.Trim(),
            IsDirectSale = req.IsDirectSale ?? true,
            HasRewardPoints = req.HasRewardPoints ?? true,
            ImageUrl = string.IsNullOrEmpty(image.Url) ? null : image.Url,
            VariantsJson = variantsJson,
            IsActive = true,
            CreatedAt = req.CreatedAt ?? DateTime.UtcNow
        };

        await _context.MstProducts.AddAsync(product, cancellationToken);
        await _context.SaveChangesAsync(cancellationToken);

        // 4. Initial Stock balance if provided
        decimal initialStockQty = 0;
        if (req.InitialStock.HasValue && req.InitialStock.Value > 0)
        {
            int warehouseId = req.InitialWarehouseId ?? 0;
            if (warehouseId <= 0)
            {
                if (_currentUserService.IsAuthenticated)
                {
                    var authorizedIds = await _currentUserService.GetAuthorizedWarehouseIdsAsync(cancellationToken);
                    warehouseId = authorizedIds.FirstOrDefault();
                }

                if (warehouseId <= 0)
                {
                    var firstWarehouse = await _context.MstWarehouses.FirstOrDefaultAsync(w => w.IsActive == true, cancellationToken);
                    warehouseId = firstWarehouse?.WarehouseId ?? 1;
                }
            }

            if (!await _context.MstWarehouses.AnyAsync(w => w.WarehouseId == warehouseId && w.IsActive != false, cancellationToken))
                return Result.Failure<ProductDto>("Kho không tồn tại hoặc đã ngừng hoạt động.");
            // Kiểm tra phân quyền truy cập kho đối với tài khoản nhân sự
            if (_currentUserService.IsAuthenticated)
            {
                var hasAccess = await _currentUserService.HasWarehouseAccessAsync(warehouseId, cancellationToken);
                if (!hasAccess)
                {
                    return Result.Failure<ProductDto>($"Bạn không có quyền nhập tồn kho ban đầu vào kho ID {warehouseId}.");
                }
            }

            var balance = new TrxInventoryBalance
            {
                ProductId = product.ProductId,
                WarehouseId = warehouseId,
                Quantity = req.InitialStock.Value,
                UnitCost = req.CostPrice ?? 0m,
                LastUpdated = DateTime.UtcNow
            };
            await _context.TrxInventoryBalances.AddAsync(balance, cancellationToken);
            await _context.SaveChangesAsync(cancellationToken);
            initialStockQty = req.InitialStock.Value;
        }

        if (stocks.Count > 0)
        {
            var handler = new AdjustProductStockHandler(_context, _currentUserService);
            foreach (var stock in stocks.OrderBy(s => s.WarehouseId))
            {
                var adjustment = new AdjustProductStockRequest(stock.WarehouseId, stock.Quantity, "SET", "Tồn kho ban đầu");
                var result = await handler.Handle(new AdjustProductStockCommand(product.ProductId, adjustment), cancellationToken);
                if (!result.IsSuccess) return Result.Failure<ProductDto>(result.Error!);
                initialStockQty += stock.Quantity;
            }
        }

        // 5. Query loaded entity for DTO
        var createdProduct = await _context.MstProducts
            .Include(p => p.Category)
            .Include(p => p.BaseUnit)
            .FirstAsync(p => p.ProductId == product.ProductId, cancellationToken);

        var costPrice = createdProduct.MovingAverageCost ?? 0;

        var dto = new ProductDto(
            Id: createdProduct.ProductId.ToString(),
            ProductId: createdProduct.ProductId,
            Code: createdProduct.ProductCode ?? codeNormalized,
            Name: createdProduct.ProductName ?? "",
            Type: createdProduct.ProductType ?? "FINISHED",
            CategoryId: createdProduct.CategoryId,
            CategoryName: createdProduct.Category?.CategoryName ?? "Chung",
            BaseUnitId: createdProduct.BaseUnitId,
            Uom: createdProduct.BaseUnit?.UnitName ?? createdProduct.BaseUnit?.Abbreviation ?? "Cái",
            StandardPrice: createdProduct.StandardPrice ?? standardPrice,
            CostPrice: costPrice,
            ReorderPoint: createdProduct.ReorderPoint ?? 0,
            StockQuantity: initialStockQty,
            Status: "ACTIVE",
            Barcode: createdProduct.Barcode,
            Brand: createdProduct.Brand,
            MinSafeStock: createdProduct.MinSafeStock,
            MaxSafeStock: createdProduct.MaxSafeStock,
            Weight: createdProduct.Weight,
            Dimensions: createdProduct.Dimensions,
            LocationName: createdProduct.LocationName,
            IsDirectSale: createdProduct.IsDirectSale,
            HasRewardPoints: createdProduct.HasRewardPoints,
            ImageUrl: createdProduct.ImageUrl,
            VariantsJson: createdProduct.VariantsJson,
            Description: createdProduct.Description,
            CreatedAt: createdProduct.CreatedAt,
            Supplier: req.Supplier?.Trim(),
            LeadTimeDays: createdProduct.LeadTimeDays
        );

        if (transaction != null) await transaction.CommitAsync(cancellationToken);
        return Result.Success(dto);
    }
}
