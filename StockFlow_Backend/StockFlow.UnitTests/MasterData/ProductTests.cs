using Microsoft.EntityFrameworkCore;
using Moq;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Features.PriceBooks.Commands;
using StockFlow.Application.Features.Products.Commands;
using StockFlow.Application.Features.Products.DTOs;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.MasterData;

/// <summary>
/// Report 5.1 – sheet ImportProducts (DatTD): nhập danh sách hàng hóa đọc từ Excel. Không có ảnh nên IImageStorage (mock) không được gọi.
/// UTCID05 (403 khi thiếu GOODS_CREATE) kiểm ở tầng phân quyền – xem Authorization/ApiPermissionTests.
/// </summary>
public class ImportProductsTests
{
    private const string Function = "ImportProducts";

    private static TestStockFlowDbContext Db()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        return db;
    }

    private static void AddLantern(TestStockFlowDbContext db)
    {
        db.MstProducts.Add(new MstProduct
        {
            ProductId = 60, ProductCode = "SP-IMP-01", ProductName = "Đèn lồng đỏ", CategoryId = TestData.CategoryId, BaseUnitId = TestData.UnitId,
            ProductType = "FINISHED", StandardPrice = 50_000, IsActive = true,
        });
        TestData.SaveAndDetach(db);
    }

    private static Task<Result<ImportProductsResultDto>> Import(TestStockFlowDbContext db, params ImportProductItemRequest[] rows) =>
        new ImportProductsCommandHandler(db, new Mock<IImageStorage>(MockBehavior.Strict).Object)
            .Handle(new ImportProductsCommand(new ImportProductsRequest { Products = rows.ToList() }), CancellationToken.None);

    [Fact(DisplayName = "ImportProducts/UTCID01 – 2 dòng mới SP-IMP-01, SP-IMP-02: tạo 2, cập nhật 0")]
    [Trait("Function", Function)][Trait("UTCID", "ImportProducts/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_NewRows_Created()
    {
        var db = Db();
        var r = await Import(db,
            new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng đỏ", StandardPrice = 50_000 },
            new ImportProductItemRequest { Code = "SP-IMP-02", Name = "Đèn lồng vàng", StandardPrice = 60_000 });
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(2, r.Value!.ImportedCount);
        Assert.Equal(0, r.Value.UpdatedCount);
        Assert.Equal(2, await db.MstProducts.CountAsync(p => p.ProductCode!.StartsWith("SP-IMP-")));
    }

    [Fact(DisplayName = "ImportProducts/UTCID02 – SP-IMP-01 \"Đèn lồng đỏ\" đã có, dòng cùng tên giá mới: tạo 0, cập nhật 1")]
    [Trait("Function", Function)][Trait("UTCID", "ImportProducts/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_ExistingSameName_Updated()
    {
        var db = Db();
        AddLantern(db);
        var r = await Import(db, new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng đỏ", StandardPrice = 55_000 });
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(0, r.Value!.ImportedCount);
        Assert.Equal(1, r.Value.UpdatedCount);
        Assert.Equal(55_000m, (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductId == 60)).StandardPrice);
    }

    [Fact(DisplayName = "ImportProducts/UTCID03 – danh sách trống")]
    [Trait("Function", Function)][Trait("UTCID", "ImportProducts/UTCID03")][Trait("Type", "A")]
    public async Task UTCID03_Empty_ReturnsError()
    {
        var r = await Import(Db());
        Assert.False(r.IsSuccess);
        Assert.Equal("Danh sách sản phẩm import trống.", r.Error);
    }

    [Fact(DisplayName = "ImportProducts/UTCID04 – SP-IMP-01 đã có tên \"Đèn lồng đỏ\", dòng 1 ghi \"Đèn lồng xanh\"")]
    [Trait("Function", Function)][Trait("UTCID", "ImportProducts/UTCID04")][Trait("Type", "A")]
    public async Task UTCID04_SameCodeDifferentName_ReturnsError()
    {
        var db = Db();
        AddLantern(db);
        var r = await Import(db, new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng xanh" });
        Assert.False(r.IsSuccess);
        Assert.Equal("Dòng 1: Trùng mã hàng 'SP-IMP-01' nhưng khác tên hàng hóa ('Đèn lồng đỏ' vs 'Đèn lồng xanh').", r.Error);
        Assert.Equal("Đèn lồng đỏ", (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductId == 60)).ProductName);
    }

    [Fact(DisplayName = "ImportProducts/SYS-PRD-N02 – dòng 2 hàng mới thiếu tên: báo \"Dòng 2: Thiếu tên hàng hóa.\", không tạo hàng nào")]
    public async Task NewProductWithoutName_StopsWholeFile()
    {
        var db = Db();
        var r = await Import(db,
            new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng đỏ", StandardPrice = 50_000 },
            new ImportProductItemRequest { Code = "SP-IMP-02", Name = "", StandardPrice = 60_000 });
        Assert.False(r.IsSuccess);
        Assert.Equal("Dòng 2: Thiếu tên hàng hóa.", r.Error);
        // Cả file trong một transaction: lỗi thì không Commit (InMemory không rollback thật nên kiểm qua transaction giả)
        var tx = Assert.Single(db.Transactions);
        tx.Verify(t => t.CommitAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact(DisplayName = "ImportProducts/SYS-PRD-N02 – hàng đã có để trống tên: giữ tên cũ")]
    public async Task ExistingProductWithoutName_KeepsName()
    {
        var db = Db();
        AddLantern(db);
        var r = await Import(db, new ImportProductItemRequest { Code = "SP-IMP-01", Name = "", StandardPrice = 55_000 });
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("Đèn lồng đỏ", (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductId == 60)).ProductName);
    }

    [Fact(DisplayName = "ImportProducts – mã KiotViet SP004685 (dạng mã tự sinh) kèm ĐVT SP004693: nhập được")]
    public async Task KiotVietSystemStyleCodes_Accepted()
    {
        var db = Db();
        const string units = """{"units":[{"Name":"bịch","ConversionRate":1,"IsBase":true},{"Name":"túi","ConversionRate":10,"IsBase":false}],"variants":[{"UnitName":"bịch","ConversionRate":1,"Code":"SP004685"},{"UnitName":"túi","ConversionRate":10,"Code":"SP004693"}]}""";
        var r = await Import(db, new ImportProductItemRequest { Code = "SP004685", Name = "Thẻ cắm giấy", Uom = "bịch", VariantsJson = units });
        Assert.True(r.IsSuccess, r.Error);
        Assert.Contains("SP004693", (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductCode == "SP004685")).VariantsJson);
    }

    [Theory(DisplayName = "MasterCode – mã hàng nhập gì cũng được, chỉ giới hạn 30 ký tự")]
    [InlineData("rbl0.5f")]
    [InlineData("dctrắng-1")]
    [InlineData("tcg20/10h")]
    [InlineData("dktt 4cm")]
    [InlineData("rbn1,6ft")]
    [InlineData("SP004694")]
    public void ProductCode_AnyCharacters_Accepted(string code) =>
        Assert.Null(StockFlow.Application.Common.MasterCode.Validate(code, StockFlow.Application.Common.CodeKind.Product));

    [Fact(DisplayName = "MasterCode – mã hàng quá 30 ký tự: báo lỗi")]
    public void ProductCode_TooLong_Rejected() =>
        Assert.Equal("Mã hàng tối đa 30 ký tự.",
            StockFlow.Application.Common.MasterCode.Validate(new string('a', 31), StockFlow.Application.Common.CodeKind.Product));

    [Fact(DisplayName = "ImportProducts – mã KiotViet có dấu chấm, chữ có dấu: nhập được; trùng mã (khác hoa/thường) vẫn chặn")]
    public async Task KiotVietFreeStyleCodes_ImportedButDuplicatesBlocked()
    {
        var db = Db();
        var r = await Import(db,
            new ImportProductItemRequest { Code = "rbl0.5f", Name = "Ruy băng lụa 0.5F" },
            new ImportProductItemRequest { Code = "dctrắng", Name = "Dây chồn trắng" });
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(await db.MstProducts.AnyAsync(p => p.ProductCode == "RBL0.5F"));
        Assert.True(await db.MstProducts.AnyAsync(p => p.ProductCode == "DCTRẮNG"));

        var dup = await Import(db, new ImportProductItemRequest { Code = "Rbl0.5F", Name = "Hàng khác" });
        Assert.False(dup.IsSuccess);
    }

    [Fact(DisplayName = "ImportProducts – định mức tồn nhỏ nhất -1: vẫn báo lỗi")]
    public async Task NegativeMinStock_Rejected()
    {
        var r = await Import(Db(), new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Tag treo tết", MinSafeStock = -1 });
        Assert.False(r.IsSuccess);
        Assert.Equal("Dòng 1: Tồn kho và định mức tồn không được âm.", r.Error);
    }

    [Fact(DisplayName = "ImportProducts – SP-IMP-01 đã có, file ghi nhóm \"hàng tết\": chuyển sang nhóm đó; ô nhóm trống thì giữ nhóm cũ")]
    public async Task ExistingProduct_MovedToFileCategory()
    {
        var db = Db();
        AddLantern(db);
        var r = await Import(db, new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng đỏ", CategoryName = "hàng tết" });
        Assert.True(r.IsSuccess, r.Error);
        var tet = await db.MstProductCategories.AsNoTracking().SingleAsync(c => c.CategoryName == "hàng tết");
        Assert.Equal(tet.CategoryId, (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductId == 60)).CategoryId);

        r = await Import(db, new ImportProductItemRequest { Code = "SP-IMP-01", Name = "Đèn lồng đỏ", CategoryName = "" });
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(tet.CategoryId, (await db.MstProducts.AsNoTracking().SingleAsync(p => p.ProductId == 60)).CategoryId);
    }
}

/// <summary>Report 5.1 – sheet ToggleProductStatus (DatTD): bật / tắt kinh doanh hàng hóa. UTCID04 (403) – xem Authorization/ApiPermissionTests.</summary>
public class ToggleProductStatusTests
{
    private const string Function = "ToggleProductStatus";

    private static async Task<(TestStockFlowDbContext Db, Result<bool> R)> Toggle(bool? startActive, int productId = TestData.PTest)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        if (startActive.HasValue)
        {
            var p = db.MstProducts.Single(x => x.ProductId == TestData.PTest);
            p.IsActive = startActive;
            TestData.SaveAndDetach(db);
        }
        var r = await new ToggleProductStatusCommandHandler(db).Handle(new ToggleProductStatusCommand(productId), CancellationToken.None);
        return (db, r);
    }

    [Fact(DisplayName = "ToggleProductStatus/UTCID01 – P-TEST đang bán: trả false (ngừng kinh doanh)")]
    [Trait("Function", Function)][Trait("UTCID", "ToggleProductStatus/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_Active_Stopped()
    {
        var (db, r) = await Toggle(true);
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(r.Value);
        Assert.False(db.MstProducts.AsNoTracking().Single(p => p.ProductId == TestData.PTest).IsActive);
    }

    [Fact(DisplayName = "ToggleProductStatus/UTCID02 – P-TEST đang ngừng: trả true (bán lại)")]
    [Trait("Function", Function)][Trait("UTCID", "ToggleProductStatus/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_Inactive_Reactivated()
    {
        var (db, r) = await Toggle(false);
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(r.Value);
        Assert.True(db.MstProducts.AsNoTracking().Single(p => p.ProductId == TestData.PTest).IsActive);
    }

    [Fact(DisplayName = "ToggleProductStatus/UTCID03 – hàng hóa 999999 không tồn tại")]
    [Trait("Function", Function)][Trait("UTCID", "ToggleProductStatus/UTCID03")][Trait("Type", "A")]
    public async Task UTCID03_Unknown_ReturnsError()
    {
        var (_, r) = await Toggle(null, 999_999);
        Assert.False(r.IsSuccess);
        Assert.Equal("Không tìm thấy thông tin hàng hóa.", r.Error);
    }
}

/// <summary>
/// Report 5.1 – sheet DeleteProduct (DatTD). Từ 02/01/2027 xoá giống KiotViet: hàng chưa có chứng từ thì xoá hẳn;
/// đã có chứng từ thì xoá mềm (tồn về 0 có thẻ kho, mã thành "mã{DEL}"); còn trong chứng từ chưa xong thì chặn.
/// </summary>
public class DeleteProductTests
{
    private const string Function = "DeleteProduct";
    private const int NewProduct = 61;

    private static TestStockFlowDbContext Db()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        db.MstProducts.Add(new MstProduct
        {
            ProductId = NewProduct, ProductCode = "SP-NEW", ProductName = "Hàng mới", CategoryId = TestData.CategoryId, BaseUnitId = TestData.UnitId,
            ProductType = "GOODS", IsActive = true,
        });
        TestData.SaveAndDetach(db);
        return db;
    }

    private static Task<Result<bool>> Delete(TestStockFlowDbContext db, int id, params int[] warehouses) =>
        new DeleteProductCommandHandler(db, new InventoryLedger(db),
                CurrentUser.WithWarehouses(TestData.UserId, warehouses.Length > 0 ? warehouses : [TestData.K001]).Object)
            .Handle(new DeleteProductCommand(id), CancellationToken.None);

    private static async Task AssertRejected(TestStockFlowDbContext db, string message)
    {
        var r = await Delete(db, NewProduct);
        Assert.False(r.IsSuccess);
        Assert.Equal(message, r.Error);
        Assert.True(await db.MstProducts.AnyAsync(p => p.ProductId == NewProduct));
    }

    [Fact(DisplayName = "DeleteProduct/UTCID01 – hàng mới chưa phát sinh giao dịch: xóa khỏi mst_products")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteProduct/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_Unused_Deleted()
    {
        var db = Db();
        var r = await Delete(db, NewProduct);
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(r.Value);
        Assert.False(await db.MstProducts.AnyAsync(p => p.ProductId == NewProduct));
    }

    [Fact(DisplayName = "DeleteProduct/UTCID02 – hàng đang có trong đơn đặt hàng chưa xong (DRAFT): chặn")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteProduct/UTCID02")][Trait("Type", "A")]
    public async Task UTCID02_UsedInOpenBooking_ReturnsError()
    {
        var db = Db();
        SalesData.SeedCustomers(db);
        SalesData.AddBooking(db, "DH0001", SalesData.KhHm01, TestData.K001, "DRAFT", new[] { (NewProduct, 1m, 10_000m) });
        await AssertRejected(db,
            "Hàng hóa đang có trong đơn đặt hàng chưa hoàn thành. Hãy hoàn thành hoặc hủy chứng từ đó trước khi xóa.");
    }

    /// <summary>Thêm 1 dòng thẻ kho nhập 5 và tồn 5 × 1.000 tại K001 cho SP-NEW.</summary>
    private static void AddHistory(TestStockFlowDbContext db)
    {
        db.TrxInventoryTransactions.Add(new TrxInventoryTransaction
        {
            WarehouseId = TestData.K001, ProductId = NewProduct, TransactionType = "INBOUND_RECEIPT", Quantity = 5,
            ReferenceType = "GOODS_RECEIPT", ReferenceId = 1, CreatedBy = TestData.UserId, TransactionDate = VietnamTime.Now,
        });
        TestData.SaveAndDetach(db);
        TestData.SetStock(db, TestData.K001, NewProduct, 5, 1000);
    }

    [Fact(DisplayName = "DeleteProduct/UTCID03 – hàng đã có thẻ kho, còn tồn 5: xoá mềm, mã SP-NEW{DEL}, tồn về 0 có thẻ kho ADJUSTMENT_OUT -5")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteProduct/UTCID03")][Trait("Type", "N")]
    public async Task UTCID03_HasStockCard_SoftDeleted()
    {
        var db = Db();
        AddHistory(db);

        var r = await Delete(db, NewProduct);

        Assert.True(r.IsSuccess, r.Error);
        var p = await db.MstProducts.AsNoTracking().SingleAsync(x => x.ProductId == NewProduct);
        Assert.Equal("SP-NEW{DEL}", p.ProductCode);
        Assert.False(p.IsActive);
        Assert.NotNull(p.DeletedAt);
        Assert.Equal(0m, (await db.TrxInventoryBalances.AsNoTracking().SingleAsync(b => b.ProductId == NewProduct)).Quantity);
        var adj = await db.TrxInventoryTransactions.AsNoTracking().SingleAsync(t => t.ProductId == NewProduct && t.ReferenceType == "PRODUCT_DELETE");
        Assert.Equal(("ADJUSTMENT_OUT", -5m), (adj.TransactionType, adj.Quantity));
        // Hàng đã xoá không bật kinh doanh lại được
        Assert.False((await new ToggleProductStatusCommandHandler(db).Handle(new ToggleProductStatusCommand(NewProduct), CancellationToken.None)).IsSuccess);
    }

    [Fact(DisplayName = "DeleteProduct – mã SP-NEW đã xoá một lần, hàng mới cùng mã xoá tiếp: mã SP-NEW{DEL2}")]
    public async Task SecondDeleteOfSameCode_GetsNextSuffix()
    {
        var db = Db();
        AddHistory(db);
        Assert.True((await Delete(db, NewProduct)).IsSuccess);
        db.MstProducts.Add(new MstProduct
        {
            ProductId = 70, ProductCode = "SP-NEW", ProductName = "Hàng mới 2", CategoryId = TestData.CategoryId, BaseUnitId = TestData.UnitId,
            ProductType = "GOODS", IsActive = true,
        });
        db.TrxInventoryTransactions.Add(new TrxInventoryTransaction
        {
            WarehouseId = TestData.K001, ProductId = 70, TransactionType = "INBOUND_RECEIPT", Quantity = 1,
            ReferenceType = "GOODS_RECEIPT", ReferenceId = 2, CreatedBy = TestData.UserId, TransactionDate = VietnamTime.Now,
        });
        TestData.SaveAndDetach(db);

        Assert.True((await Delete(db, 70)).IsSuccess);
        Assert.Equal("SP-NEW{DEL2}", (await db.MstProducts.AsNoTracking().SingleAsync(x => x.ProductId == 70)).ProductCode);
    }

    [Fact(DisplayName = "DeleteProduct – còn tồn ở K001 nhưng người xoá chỉ có quyền K002: chặn")]
    public async Task StockInUnauthorizedWarehouse_ReturnsError()
    {
        var db = Db();
        AddHistory(db);
        var r = await Delete(db, NewProduct, TestData.K002);
        Assert.False(r.IsSuccess);
        Assert.Equal("Hàng hóa còn tồn ở kho bạn không được phân quyền, không thể đưa tồn về 0 để xóa.", r.Error);
        Assert.Equal("SP-NEW", (await db.MstProducts.AsNoTracking().SingleAsync(x => x.ProductId == NewProduct)).ProductCode);
    }

    [Fact(DisplayName = "DeleteProduct/UTCID04 – còn tồn 5 (tồn ban đầu), chưa có thẻ kho: xóa hàng và dòng tồn")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteProduct/UTCID04")][Trait("Type", "B")]
    public async Task UTCID04_HasInitialStock_Deleted()
    {
        var db = Db();
        TestData.SetStock(db, TestData.K001, NewProduct, 5, 1000);

        var r = await Delete(db, NewProduct);

        // 26/11/2026: chưa có đơn / thẻ kho / phiếu nhập thì xóa được kể cả còn tồn (tồn ban đầu, không có trong sổ sách)
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(await db.MstProducts.AnyAsync(p => p.ProductId == NewProduct));
        Assert.False(await db.TrxInventoryBalances.AnyAsync(b => b.ProductId == NewProduct));
    }

    [Fact(DisplayName = "DeleteProduct/UTCID05 – hàng hóa 999999 không tồn tại")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteProduct/UTCID05")][Trait("Type", "A")]
    public async Task UTCID05_Unknown_ReturnsError()
    {
        var r = await Delete(Db(), 999_999);
        Assert.False(r.IsSuccess);
        Assert.Equal("Không tìm thấy thông tin hàng hóa.", r.Error);
    }
}

/// <summary>
/// Report 5.1 – sheet ApplyFormula (DatTD): tính lại giá của bảng giá "Giá sỉ" theo giá chung ± số tiền / %.
/// Toán tử, đơn vị, giá trị của công thức được lưu cùng bảng giá (UpdatePriceBookCommand) nên ca 04–06 kiểm ở validator đó (PriceBookFormulaRules).
/// </summary>
public class ApplyFormulaTests
{
    private const string Function = "ApplyFormula";
    private const int LanternCategory = 2;
    private const int Lantern = 62;
    private const int Other = 63;

    /// <summary>DL-01 (nhóm "Đèn lồng", giá chung 100.000), HH-01 (nhóm "Hàng test", giá chung 200.000), bảng giá "Giá sỉ" với công thức cho trước.</summary>
    private static (TestStockFlowDbContext Db, int PriceBookId) Arrange(string op, decimal value, string unit)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        db.MstProductCategories.Add(new MstProductCategory { CategoryId = LanternCategory, CategoryName = "Đèn lồng", IsActive = true });
        db.MstProducts.AddRange(
            new MstProduct { ProductId = Lantern, ProductCode = "DL-01", ProductName = "Đèn lồng 01", CategoryId = LanternCategory, BaseUnitId = TestData.UnitId, ProductType = "GOODS", StandardPrice = 100_000, IsActive = true },
            new MstProduct { ProductId = Other, ProductCode = "HH-01", ProductName = "Hàng 01", CategoryId = TestData.CategoryId, BaseUnitId = TestData.UnitId, ProductType = "GOODS", StandardPrice = 200_000, IsActive = true });
        var pb = new MstPriceBook
        {
            PriceBookCode = "BG-SI", PriceBookName = "Giá sỉ", IsActive = true, FormulaBaseType = "STANDARD",
            FormulaOperator = op, FormulaValue = value, FormulaUnit = unit,
        };
        db.MstPriceBooks.Add(pb);
        TestData.SaveAndDetach(db);
        return (db, pb.PriceBookId);
    }

    private static decimal? PriceOf(TestStockFlowDbContext db, int priceBookId, int productId) =>
        db.DtlPriceBookItems.AsNoTracking().Where(i => i.PriceBookId == priceBookId && i.ProductId == productId).Select(i => (decimal?)i.Price).SingleOrDefault();

    private static IEnumerable<string> FormulaErrors(string op, decimal value, string unit) =>
        new UpdatePriceBookCommandValidator()
            .Validate(new UpdatePriceBookCommand(1, "Giá sỉ", FormulaBaseType: "STANDARD", FormulaOperator: op, FormulaValue: value, FormulaUnit: unit))
            .Errors.Select(e => e.ErrorMessage);

    [Fact(DisplayName = "ApplyFormula/UTCID01 – giá chung + 10%, mọi hàng: giá = giá chung × 1,10")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_PlusTenPercent_AllProducts()
    {
        var (db, id) = Arrange("+", 10, "PERCENT");
        var r = await new ApplyPriceBookFormulaCommandHandler(db).Handle(new ApplyPriceBookFormulaCommand(id, AllProducts: true), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(110_000m, PriceOf(db, id, Lantern));
        Assert.Equal(220_000m, PriceOf(db, id, Other));
    }

    [Fact(DisplayName = "ApplyFormula/UTCID02 – giá chung − 5.000, nhóm \"Đèn lồng\": chỉ hàng của nhóm đổi giá")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_MinusAmount_CategoryOnly()
    {
        var (db, id) = Arrange("-", 5000, "VND");
        var r = await new ApplyPriceBookFormulaCommandHandler(db)
            .Handle(new ApplyPriceBookFormulaCommand(id, new List<int> { LanternCategory }), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(95_000m, PriceOf(db, id, Lantern));
        Assert.Null(PriceOf(db, id, Other));
    }

    [Fact(DisplayName = "ApplyFormula/UTCID03 – + 0 VND: giá bằng giá nguồn")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID03")][Trait("Type", "B")]
    public async Task UTCID03_PlusZero_EqualsSource()
    {
        var (db, id) = Arrange("+", 0, "VND");
        var r = await new ApplyPriceBookFormulaCommandHandler(db).Handle(new ApplyPriceBookFormulaCommand(id, AllProducts: true), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(100_000m, PriceOf(db, id, Lantern));
        Assert.Equal(200_000m, PriceOf(db, id, Other));
    }

    [Fact(DisplayName = "ApplyFormula/UTCID04 – toán tử \"*\" (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID04")][Trait("Type", "A")]
    public void UTCID04_InvalidOperator_ValidatorRejects() =>
        Assert.Contains("Toán tử phải là '+' hoặc '-'.", FormulaErrors("*", 10, "PERCENT"));

    [Fact(DisplayName = "ApplyFormula/UTCID05 – đơn vị \"USD\" (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID05")][Trait("Type", "A")]
    public void UTCID05_InvalidUnit_ValidatorRejects() =>
        Assert.Contains("Đơn vị điều chỉnh phải là 'VND' hoặc 'PERCENT'.", FormulaErrors("+", 10, "USD"));

    [Fact(DisplayName = "ApplyFormula/UTCID06 – giá trị −10 (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID06")][Trait("Type", "A")]
    public void UTCID06_NegativeValue_ValidatorRejects() =>
        Assert.Contains("Giá trị điều chỉnh không được âm.", FormulaErrors("+", -10, "VND"));

    [Fact(DisplayName = "ApplyFormula/UTCID07 – bảng giá 999999 không tồn tại")]
    [Trait("Function", Function)][Trait("UTCID", "ApplyFormula/UTCID07")][Trait("Type", "A")]
    public async Task UTCID07_UnknownPriceBook_ReturnsError()
    {
        var (db, _) = Arrange("+", 10, "PERCENT");
        var r = await new ApplyPriceBookFormulaCommandHandler(db).Handle(new ApplyPriceBookFormulaCommand(999_999, AllProducts: true), CancellationToken.None);
        Assert.False(r.IsSuccess);
        Assert.Equal("Không tìm thấy bảng giá.", r.Error);
    }
}
