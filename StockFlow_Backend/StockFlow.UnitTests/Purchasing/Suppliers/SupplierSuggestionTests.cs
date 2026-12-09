using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Inventory;
using StockFlow.Application.Features.Purchases.Commands;
using StockFlow.Application.Features.Purchases.DTOs;
using StockFlow.Application.Features.Suppliers.Commands;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Application.Features.Suppliers.Queries;
using StockFlow.Domain.Entities;
using StockFlow.Domain.Services;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Purchasing.Suppliers;

/// <summary>
/// Gợi ý nhà cung cấp khi đặt hàng nhập (BUG-03, Mock Defend 1): điểm đề xuất = 60% điểm giá + 40% điểm số lần mua,
/// NCC có nhiều mặt hàng hơn đứng trước; hồ sơ NCC và tab "Mặt hàng cung cấp".
/// </summary>
public class SupplierRankingPolicyTests
{
    private const string Function = "SupplierRankingPolicy";

    [Fact(DisplayName = "SupplierRankingPolicy – NCC rẻ nhất được 100 điểm giá; 10.500 so với 10.000 được 95,2")]
    [Trait("Function", Function)]
    public void PriceScore_RelativeToCheapest()
    {
        Assert.Equal(100m, SupplierRankingPolicy.PriceScore(10_000m, 10_000m));
        Assert.Equal(95.2m, SupplierRankingPolicy.PriceScore(10_500m, 10_000m));
        Assert.Equal(0m, SupplierRankingPolicy.PriceScore(null, 10_000m));
    }

    [Fact(DisplayName = "SupplierRankingPolicy – A 10.000 mua 2 lần, B 10.500 mua 20 lần: A 64 điểm, B 97,1 điểm, B đứng đầu")]
    [Trait("Function", Function)]
    public void Score_PlanExample_FrequentSupplierWins()
    {
        var scores = SupplierRankingPolicy.ScoreProduct(new[]
        {
            new SupplierCandidate(1, 10_000m, 2),
            new SupplierCandidate(2, 10_500m, 20),
        }).ToDictionary(s => s.PartnerId);

        Assert.Equal(64m, scores[1].Score);
        Assert.Equal(97.1m, scores[2].Score);
    }

    [Fact(DisplayName = "SupplierRankingPolicy – chưa NCC nào từng mua: điểm mua đều 0, chỉ còn điểm giá")]
    [Trait("Function", Function)]
    public void Score_NoPurchases_PriceOnly()
    {
        var scores = SupplierRankingPolicy.ScoreProduct(new[]
        {
            new SupplierCandidate(1, 8_000m, 0),
            new SupplierCandidate(2, 10_000m, 0),
        }).ToDictionary(s => s.PartnerId);

        Assert.Equal(0m, scores[1].PurchaseScore);
        Assert.Equal(60m, scores[1].Score);
        Assert.Equal(48m, scores[2].Score);
    }

    private static SupplierAggregate Agg(int id, int covered, decimal score, decimal priceScore = 0, int purchases = 0, bool preferred = false) =>
        new(id, $"NCC {id}", covered, preferred, score, priceScore, purchases);

    [Fact(DisplayName = "SupplierRankingPolicy – NCC có đủ 2/2 mặt hàng đứng trên NCC 1/2 mặt hàng dù điểm thấp hơn")]
    [Trait("Function", Function)]
    public void Order_CoverageFirst()
    {
        var ordered = SupplierRankingPolicy.Order(new[] { Agg(1, 1, 99m), Agg(2, 2, 40m) }, SupplierSortMode.Recommended);
        Assert.Equal(new[] { 2, 1 }, ordered.Select(s => s.PartnerId));
    }

    [Fact(DisplayName = "SupplierRankingPolicy – đổi cách xếp: Giá thấp nhất chọn A, Mua nhiều nhất chọn B")]
    [Trait("Function", Function)]
    public void Order_SortModes()
    {
        var a = Agg(1, 1, 64m, priceScore: 100m, purchases: 2);
        var b = Agg(2, 1, 97.1m, priceScore: 95.2m, purchases: 20);

        Assert.Equal(2, SupplierRankingPolicy.Order(new[] { a, b }, SupplierSortMode.Recommended)[0].PartnerId);
        Assert.Equal(1, SupplierRankingPolicy.Order(new[] { a, b }, SupplierSortMode.LowestPrice)[0].PartnerId);
        Assert.Equal(2, SupplierRankingPolicy.Order(new[] { a, b }, SupplierSortMode.MostPurchased)[0].PartnerId);
    }

    [Fact(DisplayName = "SupplierRankingPolicy – Đề xuất: NCC được đánh dấu ưu tiên đứng trước khi cùng số mặt hàng")]
    [Trait("Function", Function)]
    public void Order_PreferredFirstInRecommended()
    {
        var ordered = SupplierRankingPolicy.Order(new[] { Agg(1, 1, 90m), Agg(2, 1, 50m, preferred: true) }, SupplierSortMode.Recommended);
        Assert.Equal(2, ordered[0].PartnerId);
    }
}

public class GetSupplierSuggestionsTests
{
    private const string Function = "GetSupplierSuggestions";
    private const int InactiveSupplier = 44;

    private static TestStockFlowDbContext Db()
    {
        var db = PurchaseData.Db();
        db.MstBusinessPartners.Add(new MstBusinessPartner
        {
            PartnerId = InactiveSupplier, PartnerCode = "NCC-OFF", PartnerName = "NCC ngừng giao dịch", PartnerType = "SUPPLIER",
            CurrentPayable = 0, CurrentDebt = 0, IsActive = false,
        });
        TestData.SaveAndDetach(db);
        return db;
    }

    private static void Link(TestStockFlowDbContext db, int partnerId, int productId, decimal quoted, bool preferred = false)
    {
        db.MstProductSuppliers.Add(new MstProductSupplier
        {
            PartnerId = partnerId, ProductId = productId, QuotedPrice = quoted, IsPreferred = preferred, LeadTimeDays = 5,
        });
        TestData.SaveAndDetach(db);
    }

    private static async Task<List<SupplierSuggestionDto>> Suggest(
        TestStockFlowDbContext db, int[] productIds, SupplierSortMode sort = SupplierSortMode.Recommended)
    {
        var r = await new GetSupplierSuggestionsQueryHandler(db)
            .Handle(new GetSupplierSuggestionsQuery(productIds, sort), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        return r.Value!;
    }

    [Fact(DisplayName = "GetSupplierSuggestions – liệt kê mọi NCC có mặt hàng: đã từng mua (giá nhập gần nhất) và chỉ khai báo (giá chào)")]
    [Trait("Function", Function)]
    public async Task ListsPurchasedAndDeclaredSuppliers()
    {
        var db = Db();
        // NCC-01: 1 lần mua giá 10.000; NCC-02: 4 lần mua giá 10.500; DT-BOTH: chưa mua, giá chào 9.000
        PurchaseData.AddReceipt(db, "PN000001", "COMPLETED", new[] { (TestData.PTest, 10m, 10_000m) });
        for (var i = 1; i <= 4; i++)
            PurchaseData.AddReceipt(db, $"PN00010{i}", "COMPLETED", new[] { (TestData.PTest, 10m, 10_500m) }, partnerId: PurchaseData.Supplier2);
        Link(db, PurchaseData.BothPartner, TestData.PTest, 9_000m);

        var list = await Suggest(db, new[] { TestData.PTest });

        Assert.Equal(new[] { PurchaseData.Supplier2, PurchaseData.Supplier1, PurchaseData.BothPartner }, list.Select(s => s.PartnerId));
        Assert.Equal(new[] { 1, 2, 3 }, list.Select(s => s.Rank));
        var both = list.Single(s => s.PartnerId == PurchaseData.BothPartner).Lines.Single();
        Assert.Equal("QUOTED", both.PriceSource);
        Assert.Equal(9_000m, both.Price);
        Assert.Equal(100m, both.PriceScore);
        var s2 = list[0].Lines.Single();
        Assert.Equal("LAST_PURCHASE", s2.PriceSource);
        Assert.Equal(10_500m, s2.Price);
        Assert.Equal(4, s2.PurchaseCount12M);
        Assert.Equal(91.4m, s2.Score); // 0,6 × 85,7 + 0,4 × 100
    }

    [Fact(DisplayName = "GetSupplierSuggestions – không gợi ý khách hàng và NCC ngừng giao dịch")]
    [Trait("Function", Function)]
    public async Task ExcludesCustomersAndInactiveSuppliers()
    {
        var db = Db();
        Link(db, PurchaseData.Customer, TestData.PTest, 5_000m);
        Link(db, InactiveSupplier, TestData.PTest, 5_000m);
        Link(db, PurchaseData.Supplier1, TestData.PTest, 7_000m);

        var list = await Suggest(db, new[] { TestData.PTest });

        Assert.Equal(new[] { PurchaseData.Supplier1 }, list.Select(s => s.PartnerId));
    }

    [Fact(DisplayName = "GetSupplierSuggestions – tỷ lệ lỗi = SL lỗi ÷ SL nhận: 9 đạt + 1 lỗi → 10%")]
    [Trait("Function", Function)]
    public async Task DefectRate()
    {
        var db = Db();
        PurchaseData.AddReceipt(db, "PN000001", "COMPLETED", new[] { (TestData.PTest, 9m, 10_000m) }, defect: 1m);

        var line = (await Suggest(db, new[] { TestData.PTest })).Single().Lines.Single();

        Assert.Equal(10m, line.DefectRatePercent);
    }

    [Fact(DisplayName = "GetSupplierSuggestions – phiếu nhập quá 12 tháng: vẫn lấy giá nhưng không tính vào số lần mua; phiếu tạm không tính")]
    [Trait("Function", Function)]
    public async Task OldAndDraftReceipts()
    {
        var db = Db();
        var (oldGr, _) = PurchaseData.AddReceipt(db, "PN000001", "COMPLETED", new[] { (TestData.PTest, 10m, 8_000m) });
        var old = db.TrxGoodsReceipts.Single(r => r.GrId == oldGr);
        old.ReceivedDate = VietnamTime.Now.AddMonths(-13);
        TestData.SaveAndDetach(db);
        PurchaseData.AddReceipt(db, "PN000002", "DRAFT", new[] { (TestData.PTest, 10m, 1_000m) });

        var line = (await Suggest(db, new[] { TestData.PTest })).Single().Lines.Single();

        Assert.Equal(8_000m, line.Price);
        Assert.Equal(0, line.PurchaseCount12M);
    }

    [Fact(DisplayName = "GetSupplierSuggestions – 2 mặt hàng: NCC có đủ 2/2 đứng đầu, NCC 1/2 ghi rõ mặt hàng còn thiếu")]
    [Trait("Function", Function)]
    public async Task MultiProduct_CoverageFirst()
    {
        var db = Db();
        PurchaseData.AddReceipt(db, "PN000001", "COMPLETED", new[] { (TestData.PTest, 10m, 12_000m) });
        Link(db, PurchaseData.Supplier1, SalesData.PTest2, 20_000m);
        for (var i = 1; i <= 3; i++)
            PurchaseData.AddReceipt(db, $"PN00010{i}", "COMPLETED", new[] { (TestData.PTest, 10m, 9_000m) }, partnerId: PurchaseData.Supplier2);

        var list = await Suggest(db, new[] { TestData.PTest, SalesData.PTest2 });

        Assert.Equal(PurchaseData.Supplier1, list[0].PartnerId);
        Assert.Equal(2, list[0].CoveredCount);
        Assert.Empty(list[0].MissingProductIds);
        Assert.Equal(1, list[1].CoveredCount);
        Assert.Equal(new[] { SalesData.PTest2 }, list[1].MissingProductIds);
        Assert.Equal(2, list[1].RequestedCount);
    }

    [Fact(DisplayName = "GetSupplierSuggestions – không có mặt hàng: trả danh sách rỗng")]
    [Trait("Function", Function)]
    public async Task NoProducts_Empty()
    {
        Assert.Empty(await Suggest(Db(), Array.Empty<int>()));
    }
}

public class SupplierProfileTests
{
    private const string Function = "SupplierProfile";

    private static SupplierProfileRequest Profile(string? taxCode = "0101234567", string? account = "0123456789") => new()
    {
        ContactName = "Chị Lan", ContactPhone = "0987654321", TaxCode = taxCode, SupplierGroup = "PACKAGING",
        PaymentTermDays = 30, DefaultPaymentMethod = "BANK_TRANSFER", BankName = "Vietcombank", BankAccountNo = account,
        BankAccountHolder = "CONG TY BAO BI MINH PHAT", DefaultLeadTimeDays = 3, MinOrderValue = 2_000_000,
    };

    private static SupplierProductRequest Product(int productId = TestData.PTest, decimal? price = 10_000m) =>
        new() { ProductId = productId, SupplierSku = "MP-01", QuotedPrice = price, MinOrderQty = 100, LeadTimeDays = 2, IsPreferred = true };

    private static CreateSupplierRequest CreateReq(SupplierProfileRequest? profile, List<SupplierProductRequest>? products) => new()
    {
        Name = "Bao bì Minh Phát", Phone = "0912345678", Profile = profile, Products = products,
    };

    private static IEnumerable<string> CreateErrors(CreateSupplierRequest req) =>
        new CreateSupplierCommandValidator().Validate(new CreateSupplierCommand(req)).Errors.Select(e => e.ErrorMessage);

    private static Task<Result<SupplierDto>> Create(TestStockFlowDbContext db, CreateSupplierRequest req) =>
        new CreateSupplierCommandHandler(db, CurrentUser.WithWarehouses(TestData.UserId, TestData.K001).Object)
            .Handle(new CreateSupplierCommand(req), CancellationToken.None);

    [Fact(DisplayName = "SupplierProfile – tạo NCC kèm hồ sơ và 1 mặt hàng cung cấp: lưu đủ các trường")]
    [Trait("Function", Function)]
    public async Task Create_WithProfileAndProducts()
    {
        var db = PurchaseData.Db();
        var req = CreateReq(Profile(), new() { Product() });
        Assert.Empty(CreateErrors(req));

        var r = await Create(db, req);

        Assert.True(r.IsSuccess, r.Error);
        var saved = await db.MstBusinessPartners.AsNoTracking().SingleAsync(p => p.PartnerId == r.Value!.PartnerId);
        Assert.Equal("0101234567", saved.TaxCode);
        Assert.Equal(30, saved.PaymentTermDays);
        Assert.Equal("BANK_TRANSFER", saved.DefaultPaymentMethod);
        var link = await db.MstProductSuppliers.AsNoTracking().SingleAsync(l => l.PartnerId == saved.PartnerId);
        Assert.Equal(TestData.PTest, link.ProductId);
        Assert.Equal(10_000m, link.QuotedPrice);
        Assert.True(link.IsPreferred);
    }

    [Theory(DisplayName = "SupplierProfile – mã số thuế: 10 số hoặc 13 số hợp lệ, sai định dạng bị chặn")]
    [Trait("Function", Function)]
    [InlineData("0101234567", true)]
    [InlineData("0101234567-001", true)]
    [InlineData("0101234567001", true)]
    [InlineData("12345", false)]
    [InlineData("01012345AB", false)]
    public void TaxCodeFormat(string taxCode, bool valid)
    {
        var errors = CreateErrors(CreateReq(Profile(taxCode: taxCode), null)).ToList();
        Assert.Equal(valid, !errors.Contains("Mã số thuế gồm 10 số, hoặc 13 số với đơn vị phụ thuộc (VD 0101234567 hoặc 0101234567-001)."));
    }

    [Fact(DisplayName = "SupplierProfile – số tài khoản có chữ, giá chào 0, mặt hàng khai báo 2 lần: bị chặn")]
    [Trait("Function", Function)]
    public void InvalidBankAccountPriceAndDuplicate()
    {
        var errors = CreateErrors(CreateReq(Profile(account: "12AB34"), new() { Product(price: 0), Product() })).ToList();

        Assert.Contains("Số tài khoản chỉ gồm chữ số, từ 6 đến 20 số.", errors);
        Assert.Contains("Giá chào phải lớn hơn 0.", errors);
        Assert.Contains("Mỗi mặt hàng chỉ khai báo một dòng cho nhà cung cấp.", errors);
    }

    [Fact(DisplayName = "SupplierProfile – mã số thuế trùng với NCC khác (khác dấu gạch): không tạo được")]
    [Trait("Function", Function)]
    public async Task DuplicateTaxCode_Rejected()
    {
        var db = PurchaseData.Db();
        var s1 = db.MstBusinessPartners.Single(p => p.PartnerId == PurchaseData.Supplier1);
        s1.TaxCode = "0101234567-001";
        TestData.SaveAndDetach(db);

        var r = await Create(db, CreateReq(Profile(taxCode: "0101234567001"), null));

        Assert.False(r.IsSuccess);
        Assert.Equal("Mã số thuế 0101234567001 đã được dùng cho Nhà cung cấp 01 (NCC-01).", r.Error);
    }

    [Fact(DisplayName = "SupplierProfile – sửa NCC: danh sách mặt hàng mới thay danh sách cũ; không gửi danh sách thì giữ nguyên")]
    [Trait("Function", Function)]
    public async Task Update_ReplacesOrKeepsProducts()
    {
        var db = PurchaseData.Db();
        db.MstProductSuppliers.Add(new MstProductSupplier { PartnerId = PurchaseData.Supplier1, ProductId = TestData.PTest, QuotedPrice = 5_000m });
        TestData.SaveAndDetach(db);
        var handler = new UpdateSupplierCommandHandler(db);

        var keep = await handler.Handle(new UpdateSupplierCommand(PurchaseData.Supplier1,
            new UpdateSupplierRequest { Name = "Nhà cung cấp 01" }), CancellationToken.None);
        Assert.True(keep.IsSuccess, keep.Error);
        Assert.Single(db.MstProductSuppliers.AsNoTracking().Where(l => l.PartnerId == PurchaseData.Supplier1 && l.ProductId == TestData.PTest));

        var replace = await handler.Handle(new UpdateSupplierCommand(PurchaseData.Supplier1,
            new UpdateSupplierRequest { Name = "Nhà cung cấp 01", Products = new() { Product(SalesData.PTest2, 20_000m) } }), CancellationToken.None);
        Assert.True(replace.IsSuccess, replace.Error);
        var links = db.MstProductSuppliers.AsNoTracking().Where(l => l.PartnerId == PurchaseData.Supplier1).ToList();
        Assert.Equal(new[] { SalesData.PTest2 }, links.Select(l => l.ProductId));
    }
}

public class ReceiptAddsSupplierProductTests
{
    private const string Function = "ReceiptAddsSupplierProduct";

    private static Task<Result<PurchaseDetailDto>> Receive(TestStockFlowDbContext db, string status) =>
        new CreatePurchaseCommandHandler(db, CurrentUser.WithWarehouses(TestData.UserId, TestData.K001).Object, new InventoryLedger(db))
            .Handle(new CreatePurchaseCommand(new CreatePurchaseRequest(
                TestData.K001, PurchaseData.Supplier1, null, null, status, 0, null, null,
                new() { new(TestData.PTest, 10, 6_000) }, null, 0, null)), CancellationToken.None);

    [Fact(DisplayName = "ReceiptAddsSupplierProduct – nhập hàng hoàn thành: NCC được ghi nhận có bán mặt hàng, giá chào = giá nhập")]
    [Trait("Function", Function)]
    public async Task CompletedReceipt_AddsLink()
    {
        var db = PurchaseData.Db();

        var r = await Receive(db, "COMPLETED");

        Assert.True(r.IsSuccess, r.Error);
        var link = await db.MstProductSuppliers.AsNoTracking().SingleAsync();
        Assert.Equal((PurchaseData.Supplier1, TestData.PTest), (link.PartnerId, link.ProductId));
        Assert.Equal(6_000m, link.QuotedPrice);
    }

    [Fact(DisplayName = "ReceiptAddsSupplierProduct – đã khai báo sẵn: giữ nguyên giá chào; phiếu tạm không thêm")]
    [Trait("Function", Function)]
    public async Task ExistingLinkKept_DraftIgnored()
    {
        var db = PurchaseData.Db();
        Assert.True((await Receive(db, "DRAFT")).IsSuccess);
        Assert.Empty(db.MstProductSuppliers.AsNoTracking());

        db.MstProductSuppliers.Add(new MstProductSupplier { PartnerId = PurchaseData.Supplier1, ProductId = TestData.PTest, QuotedPrice = 5_500m });
        TestData.SaveAndDetach(db);
        Assert.True((await Receive(db, "COMPLETED")).IsSuccess);

        var link = await db.MstProductSuppliers.AsNoTracking().SingleAsync();
        Assert.Equal(5_500m, link.QuotedPrice);
    }
}
