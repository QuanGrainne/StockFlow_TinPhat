using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.IntegrationTests.Infrastructure;
using Xunit;
using Xunit.Abstractions;

namespace StockFlow.IntegrationTests.MasterData;

/// <summary>
/// Chống trùng số điện thoại đối tác qua API thật (luật mới 12/12/2026, VR-04 / VR-05b) – chưa có trong
/// workbook Report 5.2, cần bổ sung sheet. Kiểm cả tiền tố lỗi mà frontend dựa vào để tô đỏ đúng ô
/// ("PHONE_EXISTS:" / "PHONE2_EXISTS:") và việc so trùng tách theo loại đối tác (khách ↔ khách, NCC ↔ NCC).
/// User: Admin (PARTNER_CREATE / PARTNER_UPDATE). Bảng: mst_business_partners (phone, phone2).
/// </summary>
public sealed class PartnerPhoneTests : IntegrationTestBase
{
    public PartnerPhoneTests(IntegrationTestFixture fixture, ITestOutputHelper output) : base(fixture, output) { }

    private const string Phone = "0912345678";

    /// <summary>
    /// Số dùng cho ca nhà cung cấp. KHÔNG dùng lại <see cref="Phone"/> vì DatabaseSeeder đã gán
    /// "0912 345 678" cho NCC000003 (Phân xưởng Bao bì Đông Anh) → cùng khóa so trùng, mọi môi trường
    /// có dữ liệu mẫu đều coi số đó là đã có ở phạm vi nhà cung cấp.
    /// </summary>
    private const string SupplierPhone = "0955555555";

    /// <summary>Số của NCC000003 trong dữ liệu mẫu (DatabaseSeeder), gõ liền không dấu cách.</summary>
    private const string SeededSupplierPhone = "0912345678";

    private static CreateCustomerRequest Customer(string name, string? phone = null, string? phone2 = null) =>
        new() { Name = name, Phone = phone, Phone2 = phone2 };

    private static CreateSupplierRequest Supplier(string name, string? phone = null) =>
        new() { Name = name, Phone = phone };

    /// <summary>Tạo sẵn một khách hàng đang giữ <paramref name="phone"/>; trả về client Admin.</summary>
    private async Task<HttpClient> ArrangeCustomerAsync(string phone, string? phone2 = null)
    {
        var admin = await ClientAsync(TestDataSeeder.Admin);
        var created = await PostAsync(admin, "/api/customers", Customer("Khách giữ số", phone, phone2));
        Assert.True(created.IsSuccess, $"Arrange tạo khách hàng: {created.StatusCode} {created.Body}");
        return admin;
    }

    private Task<int> CountPartnersAsync(string namePrefix) =>
        QueryAsync(db => db.MstBusinessPartners.CountAsync(p => p.PartnerName != null && p.PartnerName.StartsWith(namePrefix)));

    [Theory(DisplayName = "INT-PTN-54-01 | Duplicate customer phone is rejected in every spelling")]
    [InlineData("0912345678")]
    [InlineData("0912 345 678")]
    [InlineData("0912.345.678")]
    [InlineData("+84912345678")]
    public async Task INT_PTN_54_01_DuplicateCustomerPhone(string typed)
    {
        var admin = await ArrangeCustomerAsync(Phone);

        var res = await PostAsync(admin, "/api/customers", Customer("Khách trùng số", typed));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Message("Thông báo", $"PHONE_EXISTS:Số điện thoại '{typed}' đã tồn tại trong hệ thống.", res);
        check.Equal("Không tạo khách hàng mới", 0, await CountPartnersAsync("Khách trùng số"));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-02 | Phone matching another customer's second phone is rejected")]
    public async Task INT_PTN_54_02_DuplicateAgainstPhone2()
    {
        // Không lách được bằng cách bỏ số vào ô Điện thoại 2
        var admin = await ArrangeCustomerAsync("0987654321", phone2: Phone);

        var res = await PostAsync(admin, "/api/customers", Customer("Khách trùng số", Phone));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Equal("Không tạo khách hàng mới", 0, await CountPartnersAsync("Khách trùng số"));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-03 | Duplicate second phone returns the PHONE2 prefix")]
    public async Task INT_PTN_54_03_DuplicatePhone2Prefix()
    {
        var admin = await ArrangeCustomerAsync(Phone);

        var res = await PostAsync(admin, "/api/customers", Customer("Khách trùng số", "0987654321", phone2: Phone));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố riêng cho ô Điện thoại 2", "PHONE2_EXISTS:", res);
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-04 | Only the second phone is a valid contact method (VR-04)")]
    public async Task INT_PTN_54_04_OnlyPhone2IsEnough()
    {
        // Trước 12/12/2026 VR-04 chỉ đếm Điện thoại 1 + Email nên ca này bị chặn
        var admin = await ClientAsync(TestDataSeeder.Admin);

        var res = await PostAsync(admin, "/api/customers", Customer("Khách chỉ có SĐT2", phone2: Phone));

        var check = new Checks(Output);
        check.Success(res);
        var saved = await QueryAsync(db => db.MstBusinessPartners.SingleOrDefaultAsync(p => p.PartnerName == "Khách chỉ có SĐT2"));
        check.Equal("Lưu đúng ô Điện thoại 2", Phone, saved?.Phone2);
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-05 | Editing a customer onto another customer's phone is rejected")]
    public async Task INT_PTN_54_05_UpdateOntoDuplicatePhone()
    {
        // Chặn ở lệnh tạo mà không chặn ở lệnh sửa thì vẫn lách được: tạo số khác rồi sửa sang số trùng
        var admin = await ArrangeCustomerAsync(Phone);
        var mine = await PostAsync(admin, "/api/customers", Customer("Khách sẽ sửa", "0987654321"));
        Assert.True(mine.IsSuccess, $"Arrange: {mine.StatusCode} {mine.Body}");
        var id = await QueryAsync(db => db.MstBusinessPartners.Where(p => p.PartnerName == "Khách sẽ sửa")
            .Select(p => p.PartnerId).SingleAsync());

        var res = await PutAsync(admin, $"/api/customers/{id}", new UpdateCustomerRequest { Name = "Khách sẽ sửa", Phone = Phone });

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Equal("Số điện thoại cũ giữ nguyên", "0987654321",
            await QueryAsync(async db => (await db.MstBusinessPartners.SingleAsync(p => p.PartnerId == id)).Phone));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-06 | Saving a customer with its own phone unchanged still works")]
    public async Task INT_PTN_54_06_UpdateKeepsOwnPhone()
    {
        var admin = await ClientAsync(TestDataSeeder.Admin);
        var mine = await PostAsync(admin, "/api/customers", Customer("Khách giữ số của mình", Phone));
        Assert.True(mine.IsSuccess, $"Arrange: {mine.StatusCode} {mine.Body}");
        var id = await QueryAsync(db => db.MstBusinessPartners.Where(p => p.PartnerName == "Khách giữ số của mình")
            .Select(p => p.PartnerId).SingleAsync());

        var res = await PutAsync(admin, $"/api/customers/{id}",
            new UpdateCustomerRequest { Name = "Khách giữ số của mình (đổi tên)", Phone = Phone });

        var check = new Checks(Output);
        check.Success(res);
        check.Equal("Vẫn giữ số cũ", Phone,
            await QueryAsync(async db => (await db.MstBusinessPartners.SingleAsync(p => p.PartnerId == id)).Phone));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-07 | Duplicate supplier phone is rejected")]
    public async Task INT_PTN_54_07_DuplicateSupplierPhone()
    {
        var admin = await ClientAsync(TestDataSeeder.Admin);
        var first = await PostAsync(admin, "/api/suppliers", Supplier("NCC giữ số", SupplierPhone));
        Assert.True(first.IsSuccess, $"Arrange tạo NCC: {first.StatusCode} {first.Body}");

        var res = await PostAsync(admin, "/api/suppliers", Supplier("NCC trùng số", "0955 555 555"));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Equal("Không tạo NCC mới", 0, await CountPartnersAsync("NCC trùng số"));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-08 | Editing a supplier onto another supplier's phone is rejected")]
    public async Task INT_PTN_54_08_UpdateSupplierOntoDuplicatePhone()
    {
        var admin = await ClientAsync(TestDataSeeder.Admin);
        var first = await PostAsync(admin, "/api/suppliers", Supplier("NCC giữ số", SupplierPhone));
        Assert.True(first.IsSuccess, $"Arrange tạo NCC: {first.StatusCode} {first.Body}");

        var res = await PutAsync(admin, $"/api/suppliers/{Ids.Ncc01}",
            new UpdateSupplierRequest { Name = "Nhà cung cấp NCC-01", Phone = SupplierPhone });

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Equal<string?>("NCC-01 chưa bị gán số", null,
            await QueryAsync(async db => (await db.MstBusinessPartners.SingleAsync(p => p.PartnerId == Ids.Ncc01)).Phone));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-09 | A customer and a supplier may share a phone (scope split by partner type)")]
    public async Task INT_PTN_54_09_CustomerAndSupplierMayShare()
    {
        // Quyết định ghi trong XML doc của PartnerPhoneCheck: không so chéo vì hệ thống không tạo được
        // đối tác BOTH, chặn chéo sẽ đẩy người dùng vào thế không có cách xử lý. Ca này khóa lại quyết định.
        var admin = await ArrangeCustomerAsync(SupplierPhone);

        var res = await PostAsync(admin, "/api/suppliers", Supplier("NCC dùng chung số", SupplierPhone));

        var check = new Checks(Output);
        check.Success(res);
        check.Equal("Hai hồ sơ cùng số, khác loại", 2,
            await QueryAsync(db => db.MstBusinessPartners.CountAsync(p => p.Phone == SupplierPhone)));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-11 | A phone already used by seeded supplier NCC000003 is rejected")]
    public async Task INT_PTN_54_11_SeededSupplierPhoneRejected()
    {
        // Dữ liệu mẫu của DatabaseSeeder lưu "0912 345 678" (có dấu cách); gõ liền vẫn phải bắt được trùng
        var admin = await ClientAsync(TestDataSeeder.Admin);

        var res = await PostAsync(admin, "/api/suppliers", Supplier("NCC trùng số mẫu", SeededSupplierPhone));

        var check = new Checks(Output);
        check.Equal("HTTP status", 400, res.StatusCode);
        check.Contains("Tiền tố cho frontend", "PHONE_EXISTS:", res);
        check.Equal("Không tạo NCC mới", 0, await CountPartnersAsync("NCC trùng số mẫu"));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-12 | A customer may use the seeded supplier's phone")]
    public async Task INT_PTN_54_12_CustomerMayUseSeededSupplierPhone()
    {
        // Mặt kia của quyết định tách phạm vi: cùng số đó nhưng tạo KHÁCH HÀNG thì không bị chặn
        var admin = await ClientAsync(TestDataSeeder.Admin);

        var res = await PostAsync(admin, "/api/customers", Customer("Khách dùng số của NCC mẫu", SeededSupplierPhone));

        var check = new Checks(Output);
        check.Success(res);
        check.Equal("Tạo được khách hàng", 1, await CountPartnersAsync("Khách dùng số của NCC mẫu"));
        check.Assert();
    }

    [Fact(DisplayName = "INT-PTN-54-10 | A phone nobody uses is accepted")]
    public async Task INT_PTN_54_10_FreePhoneAccepted()
    {
        var admin = await ArrangeCustomerAsync("0987654321");

        var res = await PostAsync(admin, "/api/customers", Customer("Khách số mới", Phone));

        var check = new Checks(Output);
        check.Success(res);
        check.Equal("Tạo được khách hàng", 1, await CountPartnersAsync("Khách số mới"));
        check.Assert();
    }
}
