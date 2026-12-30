using StockFlow.Application.Features.PriceBooks.Commands;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.MasterData;

/// <summary>
/// Bỏ chọn "Tự động cập nhật giá": bảng giá không liên kết nguồn (Formula* rỗng) nhưng vẫn nhớ công thức
/// (unlinked_formula_json) để form "Cập nhật bảng giá" hiện lại đúng công thức đã nhập.
/// </summary>
public class PriceBookUnlinkedFormulaTests
{
    private static TestStockFlowDbContext SeedDb()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        db.MstPriceBooks.Add(new MstPriceBook
        {
            PriceBookId = 1,
            PriceBookCode = "BG000001",
            PriceBookName = "Bảng giá chung",
            IsActive = true,
            IsDefault = true,
            ScopeBranchType = "ALL",
            ScopeCustomerType = "ALL",
            ScopeUserType = "ALL",
        });
        TestData.SaveAndDetach(db);
        return db;
    }

    [Fact(DisplayName = "CreatePriceBook – bỏ tự động cập nhật: không liên kết nhưng vẫn trả về công thức đã nhập")]
    public async Task Create_Unlinked_RemembersFormula()
    {
        var db = SeedDb();

        var res = await new CreatePriceBookCommandHandler(db).Handle(new CreatePriceBookCommand("Giá sỉ",
            FormulaBaseType: "STANDARD", FormulaOperator: "-", FormulaValue: 5m, FormulaUnit: "PERCENT", LinkFormula: false),
            CancellationToken.None);

        Assert.True(res.IsSuccess, res.Error);
        Assert.Null(res.Value.FormulaBaseType);
        Assert.NotNull(res.Value.UnlinkedFormula);
        Assert.Equal("STANDARD", res.Value.UnlinkedFormula!.BaseType);
        Assert.Equal("-", res.Value.UnlinkedFormula.Operator);
        Assert.Equal(5m, res.Value.UnlinkedFormula.Value);
        Assert.Equal("PERCENT", res.Value.UnlinkedFormula.Unit);
    }

    [Fact(DisplayName = "UpdatePriceBook – công thức không liên kết được giữ; bật liên kết thì dùng cột Formula*; bỏ nguồn thì xoá hết")]
    public async Task Update_SwitchesBetweenUnlinkedLinkedAndNone()
    {
        var db = SeedDb();
        var created = await new CreatePriceBookCommandHandler(db).Handle(new CreatePriceBookCommand("Giá lẻ"), CancellationToken.None);
        Assert.True(created.IsSuccess, created.Error);
        var id = created.Value.PriceBookId;
        var handler = new UpdatePriceBookCommandHandler(db);

        var unlinked = await handler.Handle(new UpdatePriceBookCommand(id, "Giá lẻ",
            FormulaBaseType: "COST", FormulaOperator: "+", FormulaValue: 20_000m, FormulaUnit: "VND", LinkFormula: false),
            CancellationToken.None);
        Assert.True(unlinked.IsSuccess, unlinked.Error);
        Assert.Null(unlinked.Value.FormulaBaseType);
        Assert.Equal("COST", unlinked.Value.UnlinkedFormula?.BaseType);
        Assert.Equal(20_000m, unlinked.Value.UnlinkedFormula?.Value);

        var linked = await handler.Handle(new UpdatePriceBookCommand(id, "Giá lẻ",
            FormulaBaseType: "STANDARD", FormulaOperator: "+", FormulaValue: 10m, FormulaUnit: "PERCENT", LinkFormula: true),
            CancellationToken.None);
        Assert.True(linked.IsSuccess, linked.Error);
        Assert.Equal("STANDARD", linked.Value.FormulaBaseType);
        Assert.Null(linked.Value.UnlinkedFormula);
        Assert.Null(db.MstPriceBooks.Single(b => b.PriceBookId == id).UnlinkedFormulaJson);

        var none = await handler.Handle(new UpdatePriceBookCommand(id, "Giá lẻ"), CancellationToken.None);
        Assert.True(none.IsSuccess, none.Error);
        Assert.Null(none.Value.FormulaBaseType);
        Assert.Null(none.Value.UnlinkedFormula);
    }
}
