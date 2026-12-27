using System.Text.RegularExpressions;
using FluentValidation;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Common;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Suppliers.Helpers;

/// <summary>
/// Quy tắc hồ sơ nhà cung cấp và tab "Mặt hàng cung cấp" (BUG-03), dùng chung cho tạo mới và sửa NCC.
/// </summary>
public static class SupplierProfileRules
{
    public const int MaxDays = 365;

    /// <summary>Nhóm NCC cho phép (mã lưu DB → nhãn hiển thị ở frontend).</summary>
    public static readonly string[] SupplierGroups = { "RAW_MATERIAL", "PACKAGING", "FINISHED_GOODS", "SERVICE", "OTHER" };

    /// <summary>Hình thức thanh toán, trùng mã của phiếu chi NCC.</summary>
    public static readonly string[] PaymentMethods = { "CASH", "BANK_TRANSFER" };

    public const string TaxCodeInvalidMessage =
        "Mã số thuế gồm 10 số, hoặc 13 số với đơn vị phụ thuộc (VD 0101234567 hoặc 0101234567-001).";

    /// <summary>Mã số thuế VN: 10 số, hoặc 10 số + 3 số đơn vị phụ thuộc (có hoặc không có dấu gạch).</summary>
    public static bool IsValidTaxCode(string? taxCode) =>
        !string.IsNullOrWhiteSpace(taxCode) && Regex.IsMatch(taxCode.Trim(), @"^\d{10}(-?\d{3})?$");

    /// <summary>Mã số thuế chỉ còn chữ số, để so trùng (0101234567-001 = 0101234567001).</summary>
    public static string TaxCodeDigits(string taxCode) => Regex.Replace(taxCode, @"\D", "");

    public static bool IsValidBankAccount(string? accountNo) =>
        !string.IsNullOrWhiteSpace(accountNo) && Regex.IsMatch(accountNo.Trim(), @"^\d{6,20}$");

    /// <summary>Chuỗi rỗng / khoảng trắng → null, còn lại cắt khoảng trắng hai đầu.</summary>
    public static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    /// <summary>Ghi hồ sơ từ form vào đối tác (chuỗi rỗng = xoá giá trị).</summary>
    public static void Apply(MstBusinessPartner partner, SupplierProfileRequest profile)
    {
        partner.ContactName = Clean(profile.ContactName);
        partner.ContactPhone = Clean(profile.ContactPhone);
        partner.TaxCode = Clean(profile.TaxCode);
        partner.SupplierGroup = Clean(profile.SupplierGroup)?.ToUpperInvariant();
        partner.PaymentTermDays = profile.PaymentTermDays;
        partner.DefaultPaymentMethod = Clean(profile.DefaultPaymentMethod)?.ToUpperInvariant();
        partner.BankName = Clean(profile.BankName);
        partner.BankAccountNo = Clean(profile.BankAccountNo);
        partner.BankAccountHolder = Clean(profile.BankAccountHolder);
        partner.DefaultLeadTimeDays = profile.DefaultLeadTimeDays;
        partner.MinOrderValue = profile.MinOrderValue;
    }

    public static SupplierProfileDto ToDto(MstBusinessPartner partner) => new(
        partner.ContactName,
        partner.ContactPhone,
        partner.TaxCode,
        partner.SupplierGroup,
        partner.PaymentTermDays,
        partner.DefaultPaymentMethod,
        partner.BankName,
        partner.BankAccountNo,
        partner.BankAccountHolder,
        partner.DefaultLeadTimeDays,
        partner.MinOrderValue);
}

/// <summary>Kiểm tra khối hồ sơ NCC (dùng qua SetValidator trong validator tạo / sửa NCC).</summary>
public class SupplierProfileRequestValidator : AbstractValidator<SupplierProfileRequest>
{
    public SupplierProfileRequestValidator()
    {
        RuleFor(x => x.ContactName)
            .MaximumLength(100).WithMessage("Tên người liên hệ tối đa 100 ký tự.");

        RuleFor(x => x.ContactPhone)
            .Must(PhoneRules.IsValid).WithMessage("Số điện thoại người liên hệ không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678).")
            .When(x => !string.IsNullOrWhiteSpace(x.ContactPhone));

        RuleFor(x => x.TaxCode)
            .Must(SupplierProfileRules.IsValidTaxCode).WithMessage(SupplierProfileRules.TaxCodeInvalidMessage)
            .When(x => !string.IsNullOrWhiteSpace(x.TaxCode));

        RuleFor(x => x.SupplierGroup)
            .Must(g => SupplierProfileRules.SupplierGroups.Contains(g!.Trim().ToUpperInvariant()))
            .WithMessage("Nhóm nhà cung cấp không hợp lệ.")
            .When(x => !string.IsNullOrWhiteSpace(x.SupplierGroup));

        RuleFor(x => x.PaymentTermDays)
            .InclusiveBetween(0, SupplierProfileRules.MaxDays)
            .WithMessage($"Hạn thanh toán từ 0 đến {SupplierProfileRules.MaxDays} ngày.")
            .When(x => x.PaymentTermDays.HasValue);

        RuleFor(x => x.DefaultPaymentMethod)
            .Must(m => SupplierProfileRules.PaymentMethods.Contains(m!.Trim().ToUpperInvariant()))
            .WithMessage("Hình thức thanh toán không hợp lệ.")
            .When(x => !string.IsNullOrWhiteSpace(x.DefaultPaymentMethod));

        RuleFor(x => x.BankName)
            .MaximumLength(100).WithMessage("Tên ngân hàng tối đa 100 ký tự.");
        RuleFor(x => x.BankName)
            .NotEmpty().WithMessage("Vui lòng nhập tên ngân hàng của số tài khoản.")
            .When(x => !string.IsNullOrWhiteSpace(x.BankAccountNo));

        RuleFor(x => x.BankAccountNo)
            .Must(SupplierProfileRules.IsValidBankAccount)
            .WithMessage("Số tài khoản chỉ gồm chữ số, từ 6 đến 20 số.")
            .When(x => !string.IsNullOrWhiteSpace(x.BankAccountNo));

        RuleFor(x => x.BankAccountHolder)
            .MaximumLength(100).WithMessage("Tên chủ tài khoản tối đa 100 ký tự.");

        RuleFor(x => x.DefaultLeadTimeDays)
            .InclusiveBetween(0, SupplierProfileRules.MaxDays)
            .WithMessage($"Số ngày giao hàng từ 0 đến {SupplierProfileRules.MaxDays} ngày.")
            .When(x => x.DefaultLeadTimeDays.HasValue);

        // Cột min_order_value / quoted_price là numeric(18,2) nên dùng mốc 10^12, không dùng mốc tổng tiền 10^24
        RuleFor(x => x.MinOrderValue)
            .InclusiveBetween(0, MoneyLimits.MaxUnitPrice)
            .WithMessage($"Giá trị đơn tối thiểu từ 0 đến {MoneyLimits.MaxUnitPrice:N0} đ.")
            .When(x => x.MinOrderValue.HasValue);
    }
}

/// <summary>Kiểm tra một dòng "Mặt hàng cung cấp".</summary>
public class SupplierProductRequestValidator : AbstractValidator<SupplierProductRequest>
{
    public SupplierProductRequestValidator()
    {
        RuleFor(x => x.ProductId)
            .GreaterThan(0).WithMessage("Vui lòng chọn mặt hàng cung cấp.");

        RuleFor(x => x.QuotedPrice)
            .NotNull().WithMessage("Vui lòng nhập giá chào của mặt hàng.")
            .GreaterThan(0).WithMessage("Giá chào phải lớn hơn 0.")
            .LessThanOrEqualTo(MoneyLimits.MaxUnitPrice).WithMessage(MoneyLimits.UnitPriceTooLargeMessage);

        RuleFor(x => x.MinOrderQty)
            .Must(q => q == null || (q > 0 && StockQuantity.HasValidScale(q.Value))).WithMessage($"Số lượng đặt tối thiểu phải lớn hơn 0, {StockQuantity.ScaleMessage}.")
            .InclusiveBetween(0, QuantityLimits.MaxLineQuantity)
            .WithMessage($"Số lượng đặt tối thiểu từ 0 đến {QuantityLimits.MaxLineQuantityText}.")
            .When(x => x.MinOrderQty.HasValue);

        RuleFor(x => x.LeadTimeDays)
            .InclusiveBetween(0, SupplierProfileRules.MaxDays)
            .WithMessage($"Số ngày giao hàng từ 0 đến {SupplierProfileRules.MaxDays} ngày.")
            .When(x => x.LeadTimeDays.HasValue);

        RuleFor(x => x.SupplierSku)
            .MaximumLength(50).WithMessage("Mã hàng của nhà cung cấp tối đa 50 ký tự.");
    }
}

/// <summary>Kiểm tra cả danh sách mặt hàng cung cấp: từng dòng + không trùng mặt hàng.</summary>
public class SupplierProductListValidator : AbstractValidator<List<SupplierProductRequest>>
{
    public SupplierProductListValidator()
    {
        RuleForEach(x => x).SetValidator(new SupplierProductRequestValidator());
        RuleFor(x => x)
            .Must(list => list.Select(p => p.ProductId).Distinct().Count() == list.Count)
            .WithMessage("Mỗi mặt hàng chỉ khai báo một dòng cho nhà cung cấp.");
    }
}
