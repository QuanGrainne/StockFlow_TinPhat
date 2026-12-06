using StockFlow.Application.Common;
using StockFlow.Application.Features.CreditRequests.Commands;
using StockFlow.Application.Features.CreditRequests.DTOs;
using StockFlow.Application.Features.Customers.Commands;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Orders.Commands;
using StockFlow.Application.Features.Orders.DTOs;
using StockFlow.Application.Features.PriceBooks.Commands;
using StockFlow.Application.Features.PriceBooks.Services;
using StockFlow.Application.Features.Products.Helpers;
using StockFlow.Infrastructure.Services;
using StockFlow.UnitTests.Common;
using Xunit;

namespace StockFlow.UnitTests.Validation;

/// <summary>
/// Giới hạn tiền tệ (phương án A, nhóm duyệt 07/12/2026):
/// đơn giá ≤ 10^12 (MoneyLimits.MaxUnitPrice), thành tiền / tổng tiền ≤ 10^15 (MoneyLimits.MaxTotalAmount).
/// Tổng tiền không lên 10^24 như đề xuất ban đầu vì cột numeric(18,2) chỉ chứa ~10^16 và JS Number chỉ chính xác tới ~9×10^15.
/// Đơn giá 0 vẫn hợp lệ (hàng tặng / chưa có giá) – nghiệp vụ POS, nhập hàng, bảng giá hiện cho phép.
/// </summary>
public class MoneyLimitsTests
{
    private const decimal TenPow12 = 1_000_000_000_000m;
    private const decimal TenPow15 = 1_000_000_000_000_000m;

    // ===== Đơn giá =====

    [Theory(DisplayName = "Đơn giá hợp lệ: 0, 1, 1.000.000, 10^12")]
    [InlineData("0")]
    [InlineData("1")]
    [InlineData("1000000")]
    [InlineData("1000000000000")]
    public void UnitPrice_WithinLimit_IsValid(string value)
    {
        Assert.True(MoneyLimits.IsValidUnitPrice(decimal.Parse(value)));
    }

    [Theory(DisplayName = "Đơn giá không hợp lệ: 10^12 + 1, 10^13 (hơn 12 số 0), số âm")]
    [InlineData("1000000000001")]
    [InlineData("10000000000000")]
    [InlineData("-1")]
    public void UnitPrice_OutOfRange_IsInvalid(string value)
    {
        Assert.False(MoneyLimits.IsValidUnitPrice(decimal.Parse(value)));
    }

    // ===== Thành tiền / tổng tiền =====

    [Theory(DisplayName = "Tổng tiền hợp lệ: 0, 1.000.000, 10^12, 10^15")]
    [InlineData("0")]
    [InlineData("1000000")]
    [InlineData("1000000000000")]
    [InlineData("1000000000000000")]
    public void TotalAmount_WithinLimit_IsValid(string value)
    {
        Assert.True(MoneyLimits.IsValidAmount(decimal.Parse(value)));
    }

    [Theory(DisplayName = "Tổng tiền không hợp lệ: 10^15 + 1, 10^16, 10^23, 10^24, số âm")]
    [InlineData("1000000000000001")]
    [InlineData("10000000000000000")]
    [InlineData("100000000000000000000000")]
    [InlineData("1000000000000000000000000")]
    [InlineData("-1")]
    public void TotalAmount_OutOfRange_IsInvalid(string value)
    {
        Assert.False(MoneyLimits.IsValidAmount(decimal.Parse(value)));
    }

    // ===== Tính toán =====

    [Fact(DisplayName = "SL × đơn giá vượt 10^15 → thành tiền không hợp lệ")]
    public void LineTotal_ExceedsLimit_ReturnsFalse()
    {
        Assert.True(MoneyLimits.TryLineTotal(1_000, TenPow12, out var ok));
        Assert.Equal(TenPow15, ok);
        Assert.False(MoneyLimits.TryLineTotal(1_001, TenPow12, out _));
    }

    [Fact(DisplayName = "SL × đơn giá tràn decimal → trả false, không ném OverflowException")]
    public void LineTotal_DecimalOverflow_DoesNotThrow()
    {
        Assert.False(MoneyLimits.TryLineTotal(decimal.MaxValue, decimal.MaxValue, out _));
    }

    [Fact(DisplayName = "Từng dòng hợp lệ nhưng tổng nhiều dòng vượt 10^15 → không hợp lệ")]
    public void ManyLines_SumExceedsLimit_ReturnsFalse()
    {
        var lines = Enumerable.Repeat((Quantity: 600m, UnitPrice: TenPow12), 2); // 2 × 6×10^14 = 1,2×10^15
        Assert.False(MoneyLimits.TotalIsWithin(lines));
        Assert.True(MoneyLimits.TotalIsWithin(new[] { (500m, TenPow12), (500m, TenPow12) })); // đúng 10^15
    }

    [Fact(DisplayName = "Đơn giá một dòng > 10^12 → chứng từ không hợp lệ dù SL nhỏ")]
    public void Line_UnitPriceOverLimit_ReturnsFalse()
    {
        Assert.False(MoneyLimits.TotalIsWithin(new[] { (1m, TenPow12 + 1) }));
    }

    [Fact(DisplayName = "Tổng + thuế/phí vượt 10^15 → không hợp lệ; tràn decimal không ném lỗi")]
    public void Sum_WithTaxExceedsLimit_ReturnsFalse()
    {
        Assert.True(MoneyLimits.TrySum(out var s, TenPow15 - 100, 100));
        Assert.Equal(TenPow15, s);
        Assert.False(MoneyLimits.TrySum(out _, TenPow15, 1)); // thuế 1 đ đẩy tổng vượt giới hạn
        Assert.False(MoneyLimits.TrySum(out _, decimal.MaxValue, decimal.MaxValue));
    }

    [Fact(DisplayName = "Thông báo lỗi tiếng Việt theo quy ước")]
    public void Messages_AreVietnamese()
    {
        Assert.Equal("Đơn giá không được vượt quá 1.000.000.000.000 VNĐ.", MoneyLimits.UnitPriceTooLargeMessage);
        Assert.Equal("Thành tiền vượt quá giới hạn cho phép.", MoneyLimits.LineTotalTooLargeMessage);
        Assert.Equal("Vui lòng nhập số tiền hợp lệ.", MoneyLimits.InvalidAmountMessage);
        Assert.StartsWith("Tổng tiền đơn hàng không được vượt quá 1.000.000.000.000.000 VNĐ.", MoneyLimits.TotalTooLargeMessage("đơn hàng"));
    }

    // ===== POS (validator + handler) =====

    private static CreatePosOrderRequest PosSale(decimal quantity, decimal unitPrice) => new()
    {
        PartnerId = 0,
        WarehouseId = TestData.K001,
        PaymentMethod = "CASH",
        PaidAmount = 0,
        Items = new List<PosOrderItemRequest> { new() { ProductId = TestData.PTest, Quantity = quantity, UnitPrice = unitPrice } },
    };

    private static List<string> PosErrors(CreatePosOrderRequest r) =>
        new CreatePosOrderCommandValidator().Validate(new CreatePosOrderCommand(r)).Errors.Select(e => e.ErrorMessage).ToList();

    [Fact(DisplayName = "POS: đơn giá 10^12 hợp lệ, 10^12 + 1 bị chặn")]
    public void Pos_UnitPriceBoundary()
    {
        Assert.DoesNotContain(MoneyLimits.UnitPriceTooLargeMessage, PosErrors(PosSale(1, TenPow12)));
        Assert.Contains(MoneyLimits.UnitPriceTooLargeMessage, PosErrors(PosSale(1, TenPow12 + 1)));
    }

    [Fact(DisplayName = "POS: SL × đơn giá vượt 10^15 bị chặn ở validator")]
    public void Pos_LineTotalOverLimit_Rejected()
    {
        Assert.Contains(MoneyLimits.TotalTooLargeMessage("đơn hàng"), PosErrors(PosSale(1_001, TenPow12)));
    }

    [Fact(DisplayName = "POS: giảm giá % / VAT cực lớn bị chặn, không gây tràn số")]
    public void Pos_HugeDiscountOrVat_Rejected()
    {
        var r = PosSale(1, 100_000);
        r.Items[0].DiscountType = "PERCENT";
        r.Items[0].DiscountValue = decimal.MaxValue;
        r.VatAmount = decimal.MaxValue;
        var errors = PosErrors(r);
        Assert.Contains(MoneyLimits.UnitPriceTooLargeMessage, errors);
        Assert.Contains(MoneyLimits.AmountTooLargeMessage("Tiền thuế VAT"), errors);
    }

    [Fact(DisplayName = "POS: VAT hợp lệ nhưng đẩy tổng sau thuế vượt 10^15 → handler từ chối, không ghi hóa đơn")]
    public async Task Pos_VatPushesTotalOverLimit_HandlerRejects()
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        SalesData.SeedCustomers(db, 10_000_000m, 0);
        TestData.SetStock(db, TestData.K001, TestData.PTest, 50, 10_000m);
        var user = CurrentUser.WithWarehouses(TestData.UserId, TestData.K001);
        var handler = new CreatePosOrderCommandHandler(db, new TransactionCodeGenerator(db), user.Object);

        var r = PosSale(1, SalesData.PTestPrice);
        r.VatAmount = TenPow15; // từng khoản ≤ 10^15, nhưng 100.000 + 10^15 > 10^15
        r.PaidAmount = TenPow15;
        Assert.Empty(PosErrors(r));

        var result = await handler.Handle(new CreatePosOrderCommand(r), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(MoneyLimits.TotalTooLargeMessage("đơn hàng"), result.Error);
        Assert.Empty(db.TrxOrders.ToList());
    }

    // ===== Hàng hóa / bảng giá =====

    [Fact(DisplayName = "Hàng hóa: giá bán / giá vốn 10^12 hợp lệ, 10^12 + 1 và số âm bị chặn")]
    public void ProductPrice_Boundaries()
    {
        Assert.Null(ProductPriceRules.Validate(TenPow12, TenPow12));
        Assert.Null(ProductPriceRules.Validate(null, null));
        Assert.Null(ProductPriceRules.Validate(0, 0));
        Assert.Equal("Giá bán không được vượt quá 1.000.000.000.000 VNĐ.", ProductPriceRules.Validate(TenPow12 + 1, null));
        Assert.Equal("Giá vốn không được vượt quá 1.000.000.000.000 VNĐ.", ProductPriceRules.Validate(null, TenPow12 + 1));
        Assert.Equal("Giá bán không được âm.", ProductPriceRules.Validate(-1, null));
    }

    [Fact(DisplayName = "Bảng giá: giá tính theo công thức vượt 10^12 → báo lỗi, không tự cắt")]
    public void PriceFormula_ResultOverLimit_ReportsError()
    {
        var price = PriceFormulaCalculator.CalculatePrice(TenPow12, "+", 10, "PERCENT");
        Assert.Equal(1_100_000_000_000m, price); // giá giữ nguyên, không bị cắt về 10^12
        Assert.NotNull(PriceFormulaCalculator.LimitError(price, "SP001"));
        Assert.Null(PriceFormulaCalculator.LimitError(TenPow12, "SP001"));
    }

    [Fact(DisplayName = "Bảng giá: giá trị điều chỉnh của công thức > 10^12 bị chặn ở validator")]
    public void PriceBookFormulaValue_OverLimit_Rejected()
    {
        var cmd = new CreatePriceBookCommand("BG test", FormulaBaseType: "STANDARD", FormulaOperator: "+",
            FormulaValue: TenPow12 + 1, FormulaUnit: "PERCENT");
        var errors = new CreatePriceBookCommandValidator().Validate(cmd).Errors.Select(e => e.ErrorMessage);
        Assert.Contains("Giá trị điều chỉnh không được vượt quá 1.000.000.000.000 VNĐ.", errors);
    }

    // ===== Thanh toán / công nợ / hạn mức =====

    [Fact(DisplayName = "Phiếu thu khách: 10^15 hợp lệ, 10^15 + 1 bị chặn; phân bổ vượt giới hạn bị chặn")]
    public void CustomerPayment_Boundaries()
    {
        var v = new CreateCustomerPaymentCommandValidator();
        Assert.True(v.Validate(new CreateCustomerPaymentCommand(1, new CreateCustomerPaymentRequest(TenPow15, null, "CASH", null, null))).IsValid);
        Assert.False(v.Validate(new CreateCustomerPaymentCommand(1, new CreateCustomerPaymentRequest(TenPow15 + 1, null, "CASH", null, null))).IsValid);
        var alloc = new List<CustomerPaymentAllocationRequest> { new(1, TenPow15 + 1) };
        Assert.False(v.Validate(new CreateCustomerPaymentCommand(1, new CreateCustomerPaymentRequest(1, null, "CASH", null, alloc))).IsValid);
    }

    [Fact(DisplayName = "Điều chỉnh công nợ khách: ±10^15 hợp lệ, vượt ±10^15 bị chặn")]
    public void AdjustCustomerDebt_Boundaries()
    {
        var v = new AdjustCustomerDebtCommandValidator();
        Assert.True(v.Validate(new AdjustCustomerDebtCommand(1, new AdjustCustomerDebtRequest { NewDebt = TenPow15 })).IsValid);
        Assert.True(v.Validate(new AdjustCustomerDebtCommand(1, new AdjustCustomerDebtRequest { NewDebt = -TenPow15 })).IsValid);
        Assert.False(v.Validate(new AdjustCustomerDebtCommand(1, new AdjustCustomerDebtRequest { NewDebt = TenPow15 + 1 })).IsValid);
        Assert.False(v.Validate(new AdjustCustomerDebtCommand(1, new AdjustCustomerDebtRequest { NewDebt = -TenPow15 - 1 })).IsValid);
    }

    [Fact(DisplayName = "Sửa khách hàng: công nợ ±10^15 hợp lệ, vượt giới hạn bị chặn")]
    public void UpdateCustomerDebt_Boundaries()
    {
        var v = new UpdateCustomerCommandValidator();
        UpdateCustomerCommand Cmd(decimal? debt) => new(1, new UpdateCustomerRequest { Name = "KH test", CurrentDebt = debt });
        Assert.True(v.Validate(Cmd(null)).IsValid);
        Assert.True(v.Validate(Cmd(TenPow15)).IsValid);
        Assert.True(v.Validate(Cmd(-TenPow15)).IsValid);
        Assert.False(v.Validate(Cmd(TenPow15 + 1)).IsValid);
    }

    [Fact(DisplayName = "Nhà cung cấp: nợ cần trả ban đầu 10^15 hợp lệ, 10^15 + 1 bị chặn")]
    public void SupplierInitialPayable_Boundaries()
    {
        var v = new StockFlow.Application.Features.Suppliers.Commands.CreateSupplierCommandValidator();
        StockFlow.Application.Features.Suppliers.Commands.CreateSupplierCommand Cmd(decimal? payable) =>
            new(new StockFlow.Application.Features.Suppliers.DTOs.CreateSupplierRequest { Name = "NCC test", Phone = "0912345678", InitialPayable = payable });
        Assert.True(v.Validate(Cmd(TenPow15)).IsValid);
        Assert.Contains("Nợ cần trả ban đầu không được vượt quá 1.000.000.000.000.000 VNĐ.",
            v.Validate(Cmd(TenPow15 + 1)).Errors.Select(e => e.ErrorMessage));
    }

    [Fact(DisplayName = "Yêu cầu nâng hạn mức: hạn mức đề xuất / mức duyệt > 999.999.999.999 bị chặn (mức riêng của hạn mức nợ)")]
    public void CreditRequest_LimitOverMax_Rejected()
    {
        var create = new CreateCreditRequestCommandValidator().Validate(new CreateCreditRequestCommand(new CreateCreditRequestRequest
        {
            PartnerId = 1, ExpectedNewDebt = 1_000_000, RequestedLimit = TenPow12, Reason = "Tăng doanh số",
        }));
        Assert.Contains("Hạn mức đề xuất không được vượt quá 999.999.999.999 đ.", create.Errors.Select(e => e.ErrorMessage));

        var approve = new ApproveCreditRequestCommandValidator().Validate(new ApproveCreditRequestCommand(1, new ApproveCreditRequestRequest
        {
            ApprovalType = "NEW_LIMIT", ApprovedLimit = TenPow12,
        }));
        Assert.Contains("Mức duyệt không được vượt quá 999.999.999.999 đ.", approve.Errors.Select(e => e.ErrorMessage));
    }
}
