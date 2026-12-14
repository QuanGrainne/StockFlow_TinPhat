using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.PriceBooks.Commands;
using StockFlow.Application.Features.PriceBooks.DTOs;
using StockFlow.Application.Features.PriceBooks.Services;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.MasterData;

public class PriceBookValidationTests
{
    private static TestStockFlowDbContext SeedDb(decimal standardPrice = 100_000m)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        var prod = db.MstProducts.Single(p => p.ProductId == TestData.PTest);
        prod.StandardPrice = standardPrice;
        db.MstPriceBooks.Add(new MstPriceBook
        {
            PriceBookId = 1,
            PriceBookCode = "BG000001",
            PriceBookName = "Bảng giá chung",
            IsActive = true,
            IsDefault = true,
            AllowUnlistedProducts = true,
            ScopeBranchType = "ALL",
            ScopeCustomerType = "ALL",
            ScopeUserType = "ALL",
        });
        TestData.SaveAndDetach(db);
        return db;
    }

    [Fact(DisplayName = "PriceBookValidator – công thức giảm > 100%, tăng > 1000%, VND vượt trần bị từ chối")]
    public void FormulaValidator_RejectsOutOfRangeValues()
    {
        var v = new CreatePriceBookCommandValidator();

        var minusOver100 = v.Validate(new CreatePriceBookCommand("BG Giảm quá", FormulaBaseType: "STANDARD", FormulaOperator: "-", FormulaValue: 101m, FormulaUnit: "PERCENT"));
        Assert.False(minusOver100.IsValid);
        Assert.Contains(minusOver100.Errors, e => e.ErrorMessage == "Tỷ lệ giảm theo phần trăm không được vượt quá 100%.");

        var plusOver1000 = v.Validate(new CreatePriceBookCommand("BG Tăng quá", FormulaBaseType: "STANDARD", FormulaOperator: "+", FormulaValue: 1001m, FormulaUnit: "PERCENT"));
        Assert.False(plusOver1000.IsValid);
        Assert.Contains(plusOver1000.Errors, e => e.ErrorMessage.Contains("1,000%") || e.ErrorMessage.Contains("1.000%"));

        var tooManyDecimals = v.Validate(new CreatePriceBookCommand("BG Lẻ", FormulaBaseType: "STANDARD", FormulaOperator: "+", FormulaValue: 10.123m, FormulaUnit: "PERCENT"));
        Assert.False(tooManyDecimals.IsValid);

        var vndTooLarge = v.Validate(new CreatePriceBookCommand("BG VND lớn", FormulaBaseType: "STANDARD", FormulaOperator: "+", FormulaValue: PriceBookFormulaRules.MaxPrice + 1m, FormulaUnit: "VND"));
        Assert.False(vndTooLarge.IsValid);

        var valid = v.Validate(new CreatePriceBookCommand("BG Hợp lệ", FormulaBaseType: "STANDARD", FormulaOperator: "-", FormulaValue: 25.5m, FormulaUnit: "PERCENT"));
        Assert.True(valid.IsValid);
    }

    [Fact(DisplayName = "CreatePriceBook – trùng tên bảng giá (không phân biệt hoa/thường) bị từ chối")]
    public async Task CreatePriceBook_DuplicateName_Rejected()
    {
        var db = SeedDb();
        var handler = new CreatePriceBookCommandHandler(db);
        var res = await handler.Handle(new CreatePriceBookCommand("  bảng giá chung "), CancellationToken.None);

        Assert.False(res.IsSuccess);
        Assert.Contains("đã tồn tại", res.Error);
    }

    [Fact(DisplayName = "UpdatePriceBook – gắn công thức cho Bảng giá chung mặc định bị từ chối")]
    public async Task UpdatePriceBook_FormulaOnDefault_Rejected()
    {
        var db = SeedDb();
        var handler = new UpdatePriceBookCommandHandler(db);
        var res = await handler.Handle(new UpdatePriceBookCommand(1, "Bảng giá chung", FormulaBaseType: "COST", FormulaOperator: "+", FormulaValue: 10m, FormulaUnit: "PERCENT"), CancellationToken.None);

        Assert.False(res.IsSuccess);
        Assert.Equal("Bảng giá chung mặc định không thể áp dụng công thức từ bảng giá khác.", res.Error);
    }

    [Fact(DisplayName = "UpdatePriceBookPrices – từ chối giá âm, giá vượt giới hạn hoặc sản phẩm không tồn tại")]
    public async Task UpdatePriceBookPrices_OutOfRangeOrUnknownProduct_Rejected()
    {
        var db = SeedDb();
        var handler = new UpdatePriceBookPricesCommandHandler(db);

        var neg = await handler.Handle(new UpdatePriceBookPricesCommand(1, new() { new(TestData.PTest, -1m) }), CancellationToken.None);
        Assert.False(neg.IsSuccess);
        Assert.Equal("Đơn giá không được âm.", neg.Error);

        var tooHigh = await handler.Handle(new UpdatePriceBookPricesCommand(1, new() { new(TestData.PTest, PriceBookFormulaRules.MaxPrice + 1m) }), CancellationToken.None);
        Assert.False(tooHigh.IsSuccess);
        Assert.Contains("không được vượt quá", tooHigh.Error);

        var unknownProd = await handler.Handle(new UpdatePriceBookPricesCommand(1, new() { new(99999, 50_000m) }), CancellationToken.None);
        Assert.False(unknownProd.IsSuccess);
        Assert.Equal("Một số sản phẩm không tồn tại trong danh mục.", unknownProd.Error);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task UpdatePriceBookPrices_UnknownProductInBatch_LeavesPricesUnchanged(bool isDefault)
    {
        var db = SeedDb();
        db.MstPriceBooks.Single().IsDefault = isDefault;
        TestData.SaveAndDetach(db);
        var handler = new UpdatePriceBookPricesCommandHandler(db);
        var command = new UpdatePriceBookPricesCommand(1, new() { new(TestData.PTest, 80_000m), new(99999, 50_000m) });

        var result = await handler.Handle(command, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal("Một số sản phẩm không tồn tại trong danh mục.", result.Error);
        Assert.False(db.ChangeTracker.HasChanges());
        Assert.Empty(db.DtlPriceBookItems.AsNoTracking());
        Assert.Equal(100_000m, db.MstProducts.AsNoTracking().Single(p => p.ProductId == TestData.PTest).StandardPrice);
    }

    [Fact(DisplayName = "UpdatePriceBookPrices & ApplyFormula – bảng giá phụ thuộc hợp lệ được cập nhật, giá tính lại vượt mốc 10^12 bị chặn")]
    public async Task PriceBookFormula_DependentUpdateAndOverflowCheck()
    {
        var db = SeedDb();
        db.MstPriceBooks.Add(new MstPriceBook
        {
            PriceBookId = 2,
            PriceBookCode = "BG000002",
            PriceBookName = "Bảng giá tăng 1000%",
            IsActive = true,
            IsDefault = false,
            FormulaBaseType = "STANDARD",
            FormulaOperator = "+",
            FormulaValue = 1000m,
            FormulaUnit = "PERCENT",
            AllowUnlistedProducts = true,
            ScopeBranchType = "ALL",
            ScopeCustomerType = "ALL",
            ScopeUserType = "ALL",
        });
        TestData.SaveAndDetach(db);

        var handler = new UpdatePriceBookPricesCommandHandler(db);
        var ok = await handler.Handle(new UpdatePriceBookPricesCommand(1, new() { new(TestData.PTest, 200_000m) }), CancellationToken.None);
        Assert.True(ok.IsSuccess, ok.Error);

        var depItem = await db.DtlPriceBookItems.AsNoTracking().SingleAsync(i => i.PriceBookId == 2 && i.ProductId == TestData.PTest);
        Assert.Equal(2_200_000m, depItem.Price);

        // Giá gốc sẵn có trong DB rất lớn (900 nghìn tỷ) khiến công thức +1000% cho ra giá vượt mốc đơn giá 10^12 -> bị chặn rõ ràng
        var prod = db.MstProducts.Single(p => p.ProductId == TestData.PTest);
        prod.StandardPrice = 900_000_000_000_000m;
        TestData.SaveAndDetach(db);

        var overflow = await new ApplyPriceBookFormulaCommandHandler(db)
            .Handle(new ApplyPriceBookFormulaCommand(2, AllProducts: true), CancellationToken.None);
        Assert.False(overflow.IsSuccess);
        Assert.Contains("vượt quá giới hạn tối đa cho phép", overflow.Error);
    }
}
