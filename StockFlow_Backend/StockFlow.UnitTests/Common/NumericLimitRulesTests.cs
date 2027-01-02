using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Moq;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Features.CreditRequests.Commands;
using StockFlow.Application.Features.CreditRequests.Common;
using StockFlow.Application.Features.CreditRequests.DTOs;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Products.Commands;
using StockFlow.Application.Features.Products.DTOs;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Application.Features.Suppliers.Commands;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Application.Features.Suppliers.Helpers;
using Xunit;

namespace StockFlow.UnitTests.Common;

/// <summary>Chặn số quá lớn / số âm ở backend: đúng mốc thì qua, quá mốc thì báo tiếng Việt rõ ô nào sai.</summary>
public class NumericLimitRulesTests
{
    private const decimal Trillion = 1_000_000_000_000m;
    private const decimal Aggregate = 1_000_000_000_000_000_000_000_000m;

    private static List<string> Errors<T>(IValidator<T> validator, T command) =>
        validator.Validate(command).Errors.Select(e => e.ErrorMessage).ToList();

    [Theory(DisplayName = "Sửa phiếu điều chỉnh nợ – ±10^12 hợp lệ, quá mốc bị từ chối (khách hàng và NCC)")]
    [InlineData(0, true)]
    [InlineData(1, false)]
    public void UpdateDebtAdjustment_Limit(int over, bool valid)
    {
        foreach (var sign in new[] { 1, -1 })
        {
            var debt = sign * (Trillion + over);
            var customer = Errors(new UpdateCustomerDebtAdjustmentCommandValidator(),
                new UpdateCustomerDebtAdjustmentCommand(1, "DC1", new AdjustCustomerDebtRequest { NewDebt = debt }));
            var supplier = Errors(new UpdateSupplierDebtAdjustmentCommandValidator(),
                new UpdateSupplierDebtAdjustmentCommand(1, "DC1", new AdjustSupplierDebtRequest { NewDebt = debt }));
            Assert.Equal(valid, !customer.Contains("Giá trị nợ điều chỉnh không hợp lệ."));
            Assert.Equal(valid, !supplier.Contains("Giá trị nợ điều chỉnh không hợp lệ."));
        }
    }

    [Fact(DisplayName = "Yêu cầu / duyệt hạn mức – quá 10^24 bị từ chối")]
    public void CreditRequest_Limit()
    {
        var approve = new ApproveCreditRequestCommandValidator();
        Assert.DoesNotContain(CreditRequestMessages.LimitTooLarge("Mức duyệt"),
            Errors(approve, new ApproveCreditRequestCommand(1, new ApproveCreditRequestRequest { ApprovedLimit = Aggregate })));
        Assert.Contains(CreditRequestMessages.LimitTooLarge("Mức duyệt"),
            Errors(approve, new ApproveCreditRequestCommand(1, new ApproveCreditRequestRequest { ApprovedLimit = Aggregate + 1 })));
        Assert.Contains(CreditRequestMessages.LimitTooLarge("Nợ mới dự kiến"),
            Errors(new CreateCreditRequestCommandValidator(),
                new CreateCreditRequestCommand(new CreateCreditRequestRequest { PartnerId = 1, ExpectedNewDebt = Aggregate + 1, Reason = "x" })));
    }

    [Fact(DisplayName = "Sửa khách hàng / NCC – nợ âm hợp lệ, nợ quá 10^24 và hạn mức âm bị từ chối")]
    public void Partner_Debt_Limit()
    {
        var customer = new UpdateCustomerCommandValidator();
        Assert.Empty(Errors(customer, new UpdateCustomerCommand(1, new UpdateCustomerRequest { Name = "A", CurrentDebt = -5_000 })));
        Assert.Single(Errors(customer, new UpdateCustomerCommand(1, new UpdateCustomerRequest { Name = "A", CurrentDebt = Aggregate + 1 })));

        var supplier = new UpdateSupplierCommandValidator();
        Assert.Empty(Errors(supplier, new UpdateSupplierCommand(1, new UpdateSupplierRequest { Name = "A", CurrentPayable = -5_000 })));
        Assert.Single(Errors(supplier, new UpdateSupplierCommand(1, new UpdateSupplierRequest { Name = "A", CurrentPayable = Aggregate + 1 })));
        Assert.Single(Errors(supplier, new UpdateSupplierCommand(1, new UpdateSupplierRequest { Name = "A", CreditLimit = -1 })));
    }

    [Fact(DisplayName = "Giá chào và giá trị đơn tối thiểu của NCC – tối đa 10^12 (vừa cột numeric(18,2))")]
    public void SupplierProfile_Money_Limit()
    {
        var product = new SupplierProductRequestValidator();
        Assert.Empty(Errors(product, new SupplierProductRequest { ProductId = 1, QuotedPrice = Trillion }));
        Assert.Single(Errors(product, new SupplierProductRequest { ProductId = 1, QuotedPrice = Trillion + 1 }));

        var profile = new SupplierProfileRequestValidator();
        Assert.Empty(Errors(profile, new SupplierProfileRequest { MinOrderValue = Trillion }));
        Assert.Single(Errors(profile, new SupplierProfileRequest { MinOrderValue = Trillion + 1 }));
        Assert.Single(Errors(profile, new SupplierProfileRequest { MinOrderValue = -1 }));
    }

    [Fact(DisplayName = "Hàng hóa – giá / tồn âm và số quá 10^12 bị từ chối")]
    public void Product_Limits()
    {
        Assert.Null(ProductNumericLimits.Validate(Trillion, Trillion, 0, 0, Trillion, 0, 0));
        Assert.Equal("Giá vốn và giá bán không được âm.", ProductNumericLimits.Validate(0, -1, 0, 0, 0, 0, 0));
        Assert.Equal("Tồn kho và định mức tồn không được âm.", ProductNumericLimits.Validate(0, 0, -5, 0, 0, 0, 0));
        Assert.StartsWith("Giá bán không được vượt quá", ProductNumericLimits.Validate(0, Trillion + 1, 0, 0, 0, 0, 0));
    }

    // Import nhận tồn âm như KiotViet (file xuất có hàng bán vượt tồn); form tạo hàng vẫn chặn tồn âm qua ProductNumericLimits.
    [Fact(DisplayName = "Import hàng hóa – tồn -5: nhập được, giữ tồn âm như KiotViet")]
    public async Task Import_NegativeStock_Accepted()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        var request = new ImportProductsRequest
        {
            Products = [new ImportProductItemRequest { Code = "SP-AM", Name = "Hàng âm tồn", StandardPrice = 1_000, StockQuantity = -5 }],
        };
        var result = await new ImportProductsCommandHandler(db, new Mock<IImageStorage>(MockBehavior.Strict).Object)
            .Handle(new ImportProductsCommand(request), CancellationToken.None);
        Assert.True(result.IsSuccess, result.Error);
        var id = db.MstProducts.AsNoTracking().Single(p => p.ProductCode == "SP-AM").ProductId;
        Assert.Equal(-5m, db.TrxInventoryBalances.AsNoTracking().Single(b => b.ProductId == id).Quantity);
    }

    [Fact(DisplayName = "Import hàng hóa – giá quá lớn: báo đúng số dòng sai")]
    public async Task Import_TooLarge_ReportsRow()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        var request = new ImportProductsRequest
        {
            Products =
            [
                new ImportProductItemRequest { Code = "SP-OK", Name = "Hàng đúng", StandardPrice = 1_000 },
                new ImportProductItemRequest { Code = "SP-SAI", Name = "Hàng sai", StandardPrice = Trillion + 1 },
            ],
        };
        var result = await new ImportProductsCommandHandler(db, new Mock<IImageStorage>(MockBehavior.Strict).Object)
            .Handle(new ImportProductsCommand(request), CancellationToken.None);
        Assert.False(result.IsSuccess);
        Assert.StartsWith("Dòng 2: Giá bán không được vượt quá", result.Error);
    }

    [Fact(DisplayName = "Nhập thêm tồn – SL quá 10^12 hoặc tồn sau khi cộng quá 10^12 đều bị từ chối")]
    public async Task AdjustStock_TooLarge()
    {
        Assert.Single(Errors(new AdjustProductStockCommandValidator(),
            new AdjustProductStockCommand(1, new AdjustProductStockRequest(1, Trillion + 1))));

        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        TestData.SetStock(db, TestData.K001, TestData.PTest, 100, 10_000m);
        var user = CurrentUser.WithWarehouses(TestData.UserId, [TestData.K001]);
        var result = await new AdjustProductStockHandler(db, user.Object).Handle(
            new AdjustProductStockCommand(TestData.PTest, new AdjustProductStockRequest(TestData.K001, Trillion)), CancellationToken.None);
        Assert.False(result.IsSuccess);
        Assert.StartsWith("Tồn kho sau khi nhập thêm", result.Error);
        Assert.Equal(100, TestData.StockOf(db, TestData.K001));
    }
}
