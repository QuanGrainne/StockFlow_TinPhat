using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Customers.Helpers;
using StockFlow.Application.Features.Suppliers.Commands;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Domain.Entities;
using StockFlow.UnitTests.Common;
using StockFlow.UnitTests.Finance;
using Xunit;

namespace StockFlow.UnitTests.MasterData;

/// <summary>
/// Report 5.1 – sheet CreateCustomer (DatTD): tạo khách hàng (UC-54, BR-06). Ca 03–06 là luật của CreateCustomerCommandValidator.
/// UTCID07 theo câu chữ D.1 (tiền tố "CUSTOMER_CODE_EXISTS:" để FE nhận diện).
/// </summary>
public class CreateCustomerTests
{
    private const string Function = "CreateCustomer";

    private static CreateCustomerRequest Req(string name = "Công ty Hoa Mai", string? phone = "0912345678", string? email = null,
        string? code = null, decimal? creditLimit = null, string? phone2 = null) =>
        new() { Name = name, Phone = phone, Email = email, Code = code, CreditLimit = creditLimit, Phone2 = phone2 };

    /// <summary><paramref name="arrange"/> dùng để gắn sẵn số điện thoại cho đối tác đã có (ca so trùng VR-05b).</summary>
    private static async Task<(TestStockFlowDbContext Db, Result<CustomerDto> R)> Create(
        CreateCustomerRequest req, Action<TestStockFlowDbContext>? arrange = null)
    {
        var db = ReceiptData.Db(0);
        arrange?.Invoke(db);
        var r = await new CreateCustomerCommandHandler(db, ReceiptData.User().Object).Handle(new CreateCustomerCommand(req), CancellationToken.None);
        return (db, r);
    }

    /// <summary>Gắn số điện thoại cho một đối tác đã seed (KH-HM02 mặc định), mô phỏng dữ liệu đang có trong hệ thống.</summary>
    internal static Action<TestStockFlowDbContext> WithPhone(string? phone, string? phone2 = null, int partnerId = SalesData.KhHm02) => db =>
    {
        var partner = db.MstBusinessPartners.Single(p => p.PartnerId == partnerId);
        partner.Phone = phone;
        partner.Phone2 = phone2;
        TestData.SaveAndDetach(db);
    };

    private static IEnumerable<string> Errors(CreateCustomerRequest req) =>
        new CreateCustomerCommandValidator().Validate(new CreateCustomerCommand(req)).Errors.Select(e => e.ErrorMessage);

    [Fact(DisplayName = "CreateCustomer/UTCID01 – \"Công ty Hoa Mai\", 0912345678, không nhập mã: mã KHxxxxx, ACTIVE, hạn mức mặc định")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_ValidCustomer_Created()
    {
        Assert.Empty(Errors(Req()));
        var (db, r) = await Create(Req());
        Assert.True(r.IsSuccess, r.Error);
        var saved = await db.MstBusinessPartners.AsNoTracking().SingleAsync(p => p.PartnerName == "Công ty Hoa Mai");
        Assert.Matches(@"^KH\d{5}$", saved.PartnerCode);
        Assert.Equal("CUSTOMER", saved.PartnerType);
        Assert.True(saved.IsActive);
        Assert.Equal(CustomerCreditPolicy.DefaultCreditLimit, saved.CreditLimit);
        Assert.Single(db.TrxCreditLimitHistories.AsNoTracking());
    }

    [Fact(DisplayName = "CreateCustomer/UTCID02 – tên 2 ký tự \"An\", email an@tinphat.vn: tạo được")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID02")][Trait("Type", "B")]
    public async Task UTCID02_TwoCharName_Created()
    {
        var req = Req(name: "An", phone: null, email: "an@tinphat.vn");
        Assert.Empty(Errors(req));
        var (db, r) = await Create(req);
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "An" && p.Email == "an@tinphat.vn"));
    }

    [Fact(DisplayName = "CreateCustomer/UTCID03 – tên chỉ có khoảng trắng (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID03")][Trait("Type", "A")]
    public void UTCID03_BlankName_ValidatorRejects() =>
        // Nhóm chốt 24/11/2026 theo thực tế: FluentValidation NotEmpty coi chuỗi toàn khoảng trắng là rỗng và dừng ở luật đầu
        Assert.Contains("Tên khách hàng không được để trống.", Errors(Req(name: "   ")));

    [Fact(DisplayName = "CreateCustomer/UTCID04 – không có số điện thoại và email (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID04")][Trait("Type", "A")]
    public void UTCID04_NoContact_ValidatorRejects() =>
        Assert.Contains("Cần cung cấp ít nhất một phương thức liên hệ (Số điện thoại hoặc Email).", Errors(Req(phone: null)));

    [Fact(DisplayName = "CreateCustomer/UTCID05 – số điện thoại \"12345\" (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID05")][Trait("Type", "A")]
    public void UTCID05_InvalidPhone_ValidatorRejects() =>
        Assert.Contains("Số điện thoại không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678 hoặc +84912345678).", Errors(Req(phone: "12345")));

    [Fact(DisplayName = "CreateCustomer/UTCID06 – hạn mức −1 (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID06")][Trait("Type", "A")]
    public void UTCID06_NegativeLimit_ValidatorRejects() =>
        Assert.Contains("Hạn mức tín dụng không được âm.", Errors(Req(creditLimit: -1)));

    [Fact(DisplayName = "CreateCustomer/UTCID07 – mã KH-HM01 đã tồn tại (câu chữ D.1)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID07")][Trait("Type", "A")]
    public async Task UTCID07_DuplicateCode_ReturnsError()
    {
        var (db, r) = await Create(Req(code: "KH-HM01"));
        Assert.False(r.IsSuccess);
        Assert.Equal("CUSTOMER_CODE_EXISTS:Mã khách hàng 'KH-HM01' đã tồn tại trong hệ thống.", r.Error);
        Assert.False(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "Công ty Hoa Mai"));
    }

    // ───── Ca bổ sung 12/12/2026 (VR-04 mở rộng + VR-05b): chưa có trong workbook Report 5.1, cần bổ sung sheet ─────

    [Fact(DisplayName = "CreateCustomer/UTCID08 – chỉ nhập Điện thoại 2, không SĐT1 / email: hợp lệ (VR-04 mở rộng)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID08")][Trait("Type", "N")]
    public async Task UTCID08_OnlyPhone2_Created()
    {
        // Trước 12/12/2026 ca này bị chặn vì VR-04 chỉ đếm SĐT1 + Email
        var req = Req(phone: null, phone2: "0912345678");
        Assert.Empty(Errors(req));
        var (db, r) = await Create(req);
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "Công ty Hoa Mai" && p.Phone2 == "0912345678"));
    }

    [Fact(DisplayName = "CreateCustomer/UTCID09 – Điện thoại 2 sai định dạng \"12345\" (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID09")][Trait("Type", "A")]
    public void UTCID09_InvalidPhone2_ValidatorRejects() =>
        Assert.Contains($"Điện thoại 2: {PhoneRules.InvalidMessage}", Errors(Req(phone2: "12345")));

    [Theory(DisplayName = "CreateCustomer/UTCID10 – Điện thoại 1 và Điện thoại 2 trùng nhau (validator)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID10")][Trait("Type", "A")]
    [InlineData("0912345678", "0912345678")]
    [InlineData("0912345678", "0912 345 678")]      // khác cách gõ vẫn là một số
    [InlineData("0912345678", "+84912345678")]
    public void UTCID10_SamePhoneTwice_ValidatorRejects(string phone, string phone2) =>
        Assert.Contains("Điện thoại 1 và Điện thoại 2 không được trùng nhau.", Errors(Req(phone: phone, phone2: phone2)));

    [Theory(DisplayName = "CreateCustomer/UTCID11 – SĐT đã thuộc khách hàng khác, mọi cách gõ (VR-05b)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID11")][Trait("Type", "A")]
    [InlineData("0912345678", "0912345678")]
    [InlineData("0912345678", "0912 345 678")]
    [InlineData("0912345678", "0912.345.678")]
    [InlineData("0912345678", "+84912345678")]      // gõ kiểu +84, dữ liệu cũ lưu kiểu 0
    [InlineData("+84912345678", "0912345678")]      // dữ liệu cũ lưu kiểu +84, gõ kiểu 0
    public async Task UTCID11_PhoneOfAnotherCustomer_ReturnsError(string existing, string typed)
    {
        var (db, r) = await Create(Req(phone: typed), WithPhone(existing));

        Assert.False(r.IsSuccess);
        Assert.Equal($"PHONE_EXISTS:Số điện thoại '{typed}' đã tồn tại trong hệ thống.", r.Error);
        Assert.False(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "Công ty Hoa Mai"));
    }

    [Fact(DisplayName = "CreateCustomer/UTCID12 – SĐT1 trùng ô Điện thoại 2 của khách khác: vẫn chặn")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID12")][Trait("Type", "A")]
    public async Task UTCID12_PhoneMatchesOtherCustomerPhone2_ReturnsError()
    {
        // Không lách được bằng cách bỏ số vào ô phụ
        var (_, r) = await Create(Req(phone: "0912345678"), WithPhone("0987654321", phone2: "0912345678"));

        Assert.False(r.IsSuccess);
        Assert.StartsWith("PHONE_EXISTS:", r.Error);
    }

    [Fact(DisplayName = "CreateCustomer/UTCID13 – Điện thoại 2 trùng khách khác: lỗi mang tiền tố PHONE2_EXISTS")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID13")][Trait("Type", "A")]
    public async Task UTCID13_Phone2OfAnotherCustomer_ReturnsPhone2Error()
    {
        // Tiền tố riêng để frontend tô đỏ đúng ô Điện thoại 2
        var (_, r) = await Create(Req(phone: "0987654321", phone2: "0912345678"), WithPhone("0912345678"));

        Assert.False(r.IsSuccess);
        Assert.Equal("PHONE2_EXISTS:Số điện thoại '0912345678' đã tồn tại trong hệ thống.", r.Error);
    }

    [Fact(DisplayName = "CreateCustomer/UTCID14 – SĐT đang thuộc NHÀ CUNG CẤP: vẫn tạo được (so trùng tách theo loại đối tác)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID14")][Trait("Type", "B")]
    public async Task UTCID14_PhoneOfSupplier_Created()
    {
        // Quyết định ghi trong XML doc của PartnerPhoneCheck: khách so với khách, NCC so với NCC, không so chéo
        // (hệ thống không tạo được đối tác BOTH nên chặn chéo sẽ không có cách xử lý). Ca này khóa lại quyết định đó.
        var (db, r) = await Create(Req(phone: "0912345678"), d =>
        {
            d.MstBusinessPartners.Add(new MstBusinessPartner
            {
                PartnerId = 90, PartnerCode = "NCC-90", PartnerName = "Nhà cung cấp 90", PartnerType = "SUPPLIER",
                Phone = "0912345678", IsActive = true,
            });
            TestData.SaveAndDetach(d);
        });

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(2, await db.MstBusinessPartners.CountAsync(p => p.Phone == "0912345678"));
    }

    [Fact(DisplayName = "CreateCustomer/UTCID15 – SĐT chưa ai dùng: tạo được bình thường")]
    [Trait("Function", Function)][Trait("UTCID", "CreateCustomer/UTCID15")][Trait("Type", "N")]
    public async Task UTCID15_FreePhone_Created()
    {
        var (db, r) = await Create(Req(phone: "0912345678"), WithPhone("0987654321"));

        Assert.True(r.IsSuccess, r.Error);
        Assert.True(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "Công ty Hoa Mai" && p.Phone == "0912345678"));
    }
}

/// <summary>
/// Cập nhật khách hàng – ca bổ sung 12/12/2026 cho VR-05b (chưa có trong workbook Report 5.1; trước đó
/// UpdateCustomerCommand không có test nào). Chặn ở lệnh tạo mà không chặn ở lệnh sửa thì vẫn lách được
/// bằng cách tạo số khác rồi sửa sang số trùng.
/// </summary>
public class UpdateCustomerPhoneTests
{
    private const string Function = "UpdateCustomer";

    private static UpdateCustomerRequest Req(string name = "Khách hàng HM01", string? phone = null, string? phone2 = null) =>
        new() { Name = name, Phone = phone, Phone2 = phone2 };

    /// <summary>KH-HM01 (đang sửa) giữ <paramref name="ownPhone"/>, KH-HM02 giữ <paramref name="otherPhone"/>.</summary>
    private static async Task<(TestStockFlowDbContext Db, Result<CustomerDto> R)> Update(
        UpdateCustomerRequest req, string? ownPhone = null, string? otherPhone = null, string? otherPhone2 = null)
    {
        var db = ReceiptData.Db(0);
        var own = db.MstBusinessPartners.Single(p => p.PartnerId == SalesData.KhHm01);
        own.Phone = ownPhone;
        var other = db.MstBusinessPartners.Single(p => p.PartnerId == SalesData.KhHm02);
        other.Phone = otherPhone;
        other.Phone2 = otherPhone2;
        TestData.SaveAndDetach(db);

        var r = await new UpdateCustomerCommandHandler(db)
            .Handle(new UpdateCustomerCommand(SalesData.KhHm01, req), CancellationToken.None);
        return (db, r);
    }

    private static string? PhoneOf(TestStockFlowDbContext db, int partnerId) =>
        db.MstBusinessPartners.AsNoTracking().Single(p => p.PartnerId == partnerId).Phone;

    [Fact(DisplayName = "UpdateCustomer/UTCID01 – đổi sang SĐT của khách khác: bị chặn, dữ liệu không đổi")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateCustomer/UTCID01")][Trait("Type", "A")]
    public async Task UTCID01_PhoneOfAnotherCustomer_ReturnsError()
    {
        var (db, r) = await Update(Req(phone: "0912345678"), ownPhone: "0987654321", otherPhone: "0912345678");

        Assert.False(r.IsSuccess);
        Assert.Equal("PHONE_EXISTS:Số điện thoại '0912345678' đã tồn tại trong hệ thống.", r.Error);
        Assert.Equal("0987654321", PhoneOf(db, SalesData.KhHm01));
    }

    [Fact(DisplayName = "UpdateCustomer/UTCID02 – lưu lại chính số của mình: không tự báo trùng (excludePartnerId)")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateCustomer/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_KeepOwnPhone_Updated()
    {
        var (db, r) = await Update(Req(name: "Khách hàng HM01 sửa tên", phone: "0912345678"), ownPhone: "0912345678");

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("0912345678", PhoneOf(db, SalesData.KhHm01));
    }

    [Fact(DisplayName = "UpdateCustomer/UTCID03 – đổi sang SĐT của khách khác nhưng gõ kiểu +84: vẫn chặn")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateCustomer/UTCID03")][Trait("Type", "A")]
    public async Task UTCID03_SamePhoneOtherFormat_ReturnsError()
    {
        var (_, r) = await Update(Req(phone: "+84912345678"), otherPhone: "0912345678");

        Assert.False(r.IsSuccess);
        Assert.StartsWith("PHONE_EXISTS:", r.Error);
    }

    [Fact(DisplayName = "UpdateCustomer/UTCID04 – đổi Điện thoại 2 sang số của khách khác: tiền tố PHONE2_EXISTS")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateCustomer/UTCID04")][Trait("Type", "A")]
    public async Task UTCID04_Phone2OfAnotherCustomer_ReturnsPhone2Error()
    {
        var (_, r) = await Update(Req(phone: "0987654321", phone2: "0912345678"), otherPhone: "0912345678");

        Assert.False(r.IsSuccess);
        Assert.Equal("PHONE2_EXISTS:Số điện thoại '0912345678' đã tồn tại trong hệ thống.", r.Error);
    }

    [Fact(DisplayName = "UpdateCustomer/UTCID05 – đổi sang SĐT chưa ai dùng: lưu được")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateCustomer/UTCID05")][Trait("Type", "N")]
    public async Task UTCID05_FreePhone_Updated()
    {
        var (db, r) = await Update(Req(phone: "0912345678"), ownPhone: "0900000000", otherPhone: "0987654321");

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("0912345678", PhoneOf(db, SalesData.KhHm01));
    }
}

/// <summary>Report 5.1 – sheet DeleteCustomer (DatTD): xóa hẳn khi chưa có đơn và dư nợ 0; ngược lại chỉ ngừng hoạt động.</summary>
public class DeleteCustomerTests
{
    private const string Function = "DeleteCustomer";

    private static Task<Result<bool>> Delete(TestStockFlowDbContext db, int id) =>
        new CustomerStatusCommandsHandler(db).Handle(new DeleteCustomerCommand(id), CancellationToken.None);

    private static MstBusinessPartner? Find(TestStockFlowDbContext db, int id) =>
        db.MstBusinessPartners.AsNoTracking().SingleOrDefault(p => p.PartnerId == id);

    [Fact(DisplayName = "DeleteCustomer/UTCID01 – khách chưa có đơn, dư nợ 0: xóa dòng")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteCustomer/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_NoOrdersNoDebt_HardDeleted()
    {
        var db = ReceiptData.Db(0);
        var r = await Delete(db, SalesData.KhHm01);
        Assert.True(r.IsSuccess, r.Error);
        Assert.True(r.Value);
        Assert.Null(Find(db, SalesData.KhHm01));
    }

    [Fact(DisplayName = "DeleteCustomer/UTCID02 – khách đã có đơn: giữ lại, IsActive = false")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteCustomer/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_HasOrders_SoftDeleted()
    {
        var db = ReceiptData.Db(0);
        SalesData.AddBooking(db, "DH0001", SalesData.KhHm01, TestData.K001, "DRAFT", new[] { (TestData.PTest, 1m, 10_000m) });
        var r = await Delete(db, SalesData.KhHm01);
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(Find(db, SalesData.KhHm01)!.IsActive);
    }

    [Fact(DisplayName = "DeleteCustomer/UTCID03 – khách chưa có đơn, dư nợ 1 đ: giữ lại, IsActive = false")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteCustomer/UTCID03")][Trait("Type", "B")]
    public async Task UTCID03_DebtOne_SoftDeleted()
    {
        var db = ReceiptData.Db(1);
        var r = await Delete(db, SalesData.KhHm01);
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(Find(db, SalesData.KhHm01)!.IsActive);
    }

    [Fact(DisplayName = "DeleteCustomer/UTCID04 – PartnerId 999999 không tồn tại")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteCustomer/UTCID04")][Trait("Type", "A")]
    public async Task UTCID04_Unknown_ReturnsError()
    {
        var r = await Delete(ReceiptData.Db(0), 999_999);
        Assert.False(r.IsSuccess);
        Assert.Equal("Không tìm thấy khách hàng #999999", r.Error);
    }

    [Fact(DisplayName = "DeleteCustomer/UTCID05 – PartnerId của nhà cung cấp")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteCustomer/UTCID05")][Trait("Type", "A")]
    public async Task UTCID05_SupplierId_ReturnsError()
    {
        var db = ReceiptData.Db(0);
        PurchaseData.SeedPartners(db);
        var r = await Delete(db, PurchaseData.Supplier1);
        Assert.False(r.IsSuccess);
        Assert.Equal($"Không tìm thấy khách hàng #{PurchaseData.Supplier1}", r.Error);
        Assert.NotNull(Find(db, PurchaseData.Supplier1));
    }
}

/// <summary>Report 5.1 – sheet DeleteSupplier (DatTD): xóa hẳn NCC chưa có phiếu nhập và công nợ 0; ngược lại ngừng hoạt động.</summary>
public class DeleteSupplierTests
{
    private const string Function = "DeleteSupplier";

    private static Task<Result<bool>> Delete(TestStockFlowDbContext db, int id) =>
        new DeleteSupplierCommandHandler(db).Handle(new DeleteSupplierCommand(id), CancellationToken.None);

    private static MstBusinessPartner? Find(TestStockFlowDbContext db, int id) =>
        db.MstBusinessPartners.AsNoTracking().SingleOrDefault(p => p.PartnerId == id);

    [Fact(DisplayName = "DeleteSupplier/UTCID01 – NCC chưa có phiếu nhập, công nợ 0: xóa dòng")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteSupplier/UTCID01")][Trait("Type", "N")]
    public async Task UTCID01_NoReceiptsNoPayable_HardDeleted()
    {
        var db = PurchaseData.Db();
        var r = await Delete(db, PurchaseData.Supplier1);
        Assert.True(r.IsSuccess, r.Error);
        Assert.Null(Find(db, PurchaseData.Supplier1));
    }

    [Fact(DisplayName = "DeleteSupplier/UTCID02 – NCC đã có phiếu nhập: giữ lại, IsActive = false")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteSupplier/UTCID02")][Trait("Type", "N")]
    public async Task UTCID02_HasReceipts_Deactivated()
    {
        var db = PurchaseData.Db();
        PurchaseData.AddReceipt(db, "PN000001", "DRAFT", new[] { (TestData.PTest, 1m, 1000m) });
        var r = await Delete(db, PurchaseData.Supplier1);
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(Find(db, PurchaseData.Supplier1)!.IsActive);
    }

    [Fact(DisplayName = "DeleteSupplier/UTCID03 – NCC chưa có phiếu nhập, công nợ 1 đ: giữ lại, IsActive = false")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteSupplier/UTCID03")][Trait("Type", "B")]
    public async Task UTCID03_PayableOne_Deactivated()
    {
        var db = PurchaseData.Db(supplier1Payable: 1);
        var r = await Delete(db, PurchaseData.Supplier1);
        Assert.True(r.IsSuccess, r.Error);
        Assert.False(Find(db, PurchaseData.Supplier1)!.IsActive);
    }

    [Fact(DisplayName = "DeleteSupplier/UTCID04 – PartnerId 999999 không tồn tại")]
    [Trait("Function", Function)][Trait("UTCID", "DeleteSupplier/UTCID04")][Trait("Type", "A")]
    public async Task UTCID04_Unknown_ReturnsError()
    {
        var r = await Delete(PurchaseData.Db(), 999_999);
        Assert.False(r.IsSuccess);
        Assert.Equal("Không tìm thấy thông tin nhà cung cấp.", r.Error);
    }
}

/// <summary>
/// Chống trùng số điện thoại nhà cung cấp – ca bổ sung 12/12/2026 (chưa có trong workbook Report 5.1).
/// Phạm vi so trùng tách theo loại đối tác, xem XML doc của <see cref="PartnerPhoneCheck"/>.
/// Dữ liệu nền: NCC-01, NCC-02 (SUPPLIER), DT-BOTH (BOTH), KH-01 (CUSTOMER).
/// </summary>
public class SupplierPhoneTests
{
    private const string Function = "SupplierPhone";

    private static Task<Result<SupplierDto>> Create(TestStockFlowDbContext db, string? phone, string name = "Nhà cung cấp mới") =>
        new CreateSupplierCommandHandler(db, ReceiptData.User().Object)
            .Handle(new CreateSupplierCommand(new CreateSupplierRequest { Name = name, Phone = phone }), CancellationToken.None);

    private static Task<Result<SupplierDto>> Update(TestStockFlowDbContext db, int partnerId, string? phone, string name = "Nhà cung cấp 01") =>
        new UpdateSupplierCommandHandler(db)
            .Handle(new UpdateSupplierCommand(partnerId, new UpdateSupplierRequest { Name = name, Phone = phone }), CancellationToken.None);

    /// <summary>Gắn số điện thoại cho một đối tác đã seed.</summary>
    private static void SetPhone(TestStockFlowDbContext db, int partnerId, string? phone, string? phone2 = null)
    {
        var partner = db.MstBusinessPartners.Single(p => p.PartnerId == partnerId);
        partner.Phone = phone;
        partner.Phone2 = phone2;
        TestData.SaveAndDetach(db);
    }

    private static string? PhoneOf(TestStockFlowDbContext db, int partnerId) =>
        db.MstBusinessPartners.AsNoTracking().Single(p => p.PartnerId == partnerId).Phone;

    [Theory(DisplayName = "CreateSupplier/UTCID-P01 – SĐT đã thuộc NCC khác, mọi cách gõ: bị chặn và không thêm dòng nào")]
    [Trait("Function", Function)][Trait("UTCID", "CreateSupplier/UTCID-P01")][Trait("Type", "A")]
    [InlineData("0912345678", "0912345678")]
    [InlineData("0912345678", "0912 345 678")]
    [InlineData("0912345678", "0912.345.678")]
    [InlineData("0912345678", "+84912345678")]
    [InlineData("+84912345678", "0912345678")]
    public async Task CreateSupplier_DuplicatePhone_ReturnsError(string existing, string typed)
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier2, existing);
        var before = await db.MstBusinessPartners.CountAsync();

        var r = await Create(db, typed);

        Assert.False(r.IsSuccess);
        Assert.Equal($"PHONE_EXISTS:Số điện thoại '{typed}' đã tồn tại trong hệ thống.", r.Error);
        // Kiểm trùng đặt TRƯỚC AddAsync nên không có hồ sơ dở dang
        Assert.Equal(before, await db.MstBusinessPartners.CountAsync());
    }

    [Fact(DisplayName = "CreateSupplier/UTCID-P02 – SĐT trùng ô Điện thoại 2 của NCC cũ (dữ liệu nhập từ Excel): vẫn chặn")]
    [Trait("Function", Function)][Trait("UTCID", "CreateSupplier/UTCID-P02")][Trait("Type", "A")]
    public async Task CreateSupplier_DuplicateWithLegacyPhone2_ReturnsError()
    {
        // CreateSupplierRequest không có ô Điện thoại 2, nhưng truy vấn vẫn soi cột phone2 để bắt dữ liệu cũ
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier2, "0987654321", phone2: "0912345678");

        var r = await Create(db, "0912345678");

        Assert.False(r.IsSuccess);
        Assert.StartsWith("PHONE_EXISTS:", r.Error);
    }

    [Fact(DisplayName = "CreateSupplier/UTCID-P03 – SĐT đang thuộc KHÁCH HÀNG: vẫn tạo được (tách phạm vi theo loại)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateSupplier/UTCID-P03")][Trait("Type", "B")]
    public async Task CreateSupplier_PhoneOfCustomer_Created()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Customer, "0912345678");

        var r = await Create(db, "0912345678");

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal(2, await db.MstBusinessPartners.CountAsync(p => p.Phone == "0912345678"));
    }

    [Fact(DisplayName = "CreateSupplier/UTCID-P04 – SĐT đang thuộc đối tác loại BOTH: bị chặn (BOTH nằm trong cả hai phạm vi)")]
    [Trait("Function", Function)][Trait("UTCID", "CreateSupplier/UTCID-P04")][Trait("Type", "B")]
    public async Task CreateSupplier_PhoneOfBothPartner_ReturnsError()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.BothPartner, "0912345678");

        var r = await Create(db, "0912345678");

        Assert.False(r.IsSuccess);
        Assert.StartsWith("PHONE_EXISTS:", r.Error);
    }

    [Fact(DisplayName = "CreateSupplier/UTCID-P05 – SĐT chưa ai dùng: tạo được bình thường")]
    [Trait("Function", Function)][Trait("UTCID", "CreateSupplier/UTCID-P05")][Trait("Type", "N")]
    public async Task CreateSupplier_FreePhone_Created()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier2, "0987654321");

        var r = await Create(db, "0912345678");

        Assert.True(r.IsSuccess, r.Error);
        Assert.True(await db.MstBusinessPartners.AnyAsync(p => p.PartnerName == "Nhà cung cấp mới" && p.Phone == "0912345678"));
    }

    [Fact(DisplayName = "UpdateSupplier/UTCID-P06 – đổi sang SĐT của NCC khác: bị chặn, số cũ giữ nguyên")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateSupplier/UTCID-P06")][Trait("Type", "A")]
    public async Task UpdateSupplier_DuplicatePhone_ReturnsError()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier1, "0900000000");
        SetPhone(db, PurchaseData.Supplier2, "0912345678");

        var r = await Update(db, PurchaseData.Supplier1, "0912345678");

        Assert.False(r.IsSuccess);
        Assert.Equal("PHONE_EXISTS:Số điện thoại '0912345678' đã tồn tại trong hệ thống.", r.Error);
        // Handler gán partner.Phone trước khi kiểm trùng; vì không SaveChanges nên dữ liệu đã lưu phải còn nguyên
        Assert.Equal("0900000000", PhoneOf(db, PurchaseData.Supplier1));
    }

    [Fact(DisplayName = "UpdateSupplier/UTCID-P07 – lưu lại chính số của mình: không tự báo trùng")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateSupplier/UTCID-P07")][Trait("Type", "N")]
    public async Task UpdateSupplier_KeepOwnPhone_Updated()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier1, "0912345678");

        var r = await Update(db, PurchaseData.Supplier1, "0912345678", name: "Nhà cung cấp 01 sửa tên");

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("0912345678", PhoneOf(db, PurchaseData.Supplier1));
    }

    [Fact(DisplayName = "UpdateSupplier/UTCID-P08 – đổi sang SĐT chưa ai dùng: lưu được")]
    [Trait("Function", Function)][Trait("UTCID", "UpdateSupplier/UTCID-P08")][Trait("Type", "N")]
    public async Task UpdateSupplier_FreePhone_Updated()
    {
        var db = PurchaseData.Db();
        SetPhone(db, PurchaseData.Supplier1, "0900000000");
        SetPhone(db, PurchaseData.Supplier2, "0987654321");

        var r = await Update(db, PurchaseData.Supplier1, "0912345678");

        Assert.True(r.IsSuccess, r.Error);
        Assert.Equal("0912345678", PhoneOf(db, PurchaseData.Supplier1));
    }
}
