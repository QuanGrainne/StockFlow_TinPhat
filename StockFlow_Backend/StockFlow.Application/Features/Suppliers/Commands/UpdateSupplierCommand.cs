using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Application.Features.Suppliers.Helpers;

namespace StockFlow.Application.Features.Suppliers.Commands;

public record UpdateSupplierCommand(int PartnerId, UpdateSupplierRequest Request) : IRequest<Result<SupplierDto>>, IRetryOnConcurrencyConflict;

public class UpdateSupplierCommandValidator : AbstractValidator<UpdateSupplierCommand>
{
    public UpdateSupplierCommandValidator()
    {
        RuleFor(x => x.Request.Address).MustNotExceed(TextLengthRules.ShortText, "Địa chỉ");

        // Công nợ / hạn mức dùng mốc tổng tiền; nợ được phép âm (NCC đang nợ lại công ty)
        RuleFor(x => x.Request.CreditLimit)
            .InclusiveBetween(0, MoneyValidationConstants.MaxAggregateAmount).When(x => x.Request.CreditLimit.HasValue)
            .WithMessage($"Hạn mức công nợ từ 0 đến {MoneyLimits.MaxAmountText}.");
        RuleFor(x => x.Request.CurrentPayable)
            .InclusiveBetween(-MoneyValidationConstants.MaxAggregateAmount, MoneyValidationConstants.MaxAggregateAmount)
            .When(x => x.Request.CurrentPayable.HasValue)
            .WithMessage($"Nợ cần trả hiện tại không được vượt quá {MoneyLimits.MaxAmountText}.");

        RuleFor(x => x.Request.Name)
            .NotEmpty().WithMessage("Tên nhà cung cấp không được để trống.")
            .MaximumLength(150).WithMessage("Tên nhà cung cấp tối đa 150 ký tự.");

        When(x => !string.IsNullOrWhiteSpace(x.Request.Email), () =>
        {
            RuleFor(x => x.Request.Email)
                .EmailAddress().WithMessage("Địa chỉ email không đúng định dạng.");
        });

        // Sửa NCC: nếu nhập số điện thoại thì phải đúng định dạng VN (NCC cũ chưa có SĐT vẫn sửa được)
        When(x => !string.IsNullOrWhiteSpace(x.Request.Phone), () =>
        {
            RuleFor(x => x.Request.Phone)
                .Must(PhoneRules.IsValid).WithMessage(PhoneRules.InvalidMessage);
        });

        // Hồ sơ NCC và tab "Mặt hàng cung cấp" (BUG-03)
        RuleFor(x => x.Request.Profile!)
            .SetValidator(new SupplierProfileRequestValidator())
            .When(x => x.Request.Profile != null);
        RuleFor(x => x.Request.Products!)
            .SetValidator(new SupplierProductListValidator())
            .When(x => x.Request.Products != null);
    }
}

public class UpdateSupplierCommandHandler : IRequestHandler<UpdateSupplierCommand, Result<SupplierDto>>
{
    private readonly IStockFlowDbContext _context;

    public UpdateSupplierCommandHandler(IStockFlowDbContext context)
    {
        _context = context;
    }

    public async Task<Result<SupplierDto>> Handle(UpdateSupplierCommand command, CancellationToken cancellationToken)
    {
        var partner = await _context.MstBusinessPartners
            .FirstOrDefaultAsync(p => p.PartnerId == command.PartnerId, cancellationToken);

        if (partner == null)
        {
            return Result.Failure<SupplierDto>("Không tìm thấy thông tin nhà cung cấp.");
        }

        var req = command.Request;

        partner.PartnerName = req.Name.Trim();
        partner.Phone = req.Phone?.Trim();
        partner.Email = req.Email?.Trim();
        partner.Address = req.Address?.Trim();

        if (req.CreditLimit.HasValue)
        {
            partner.CreditLimit = req.CreditLimit.Value;
        }

        if (req.CurrentPayable.HasValue)
        {
            partner.CurrentPayable = req.CurrentPayable.Value;
        }

        if (req.IsActive.HasValue)
        {
            partner.IsActive = req.IsActive.Value;
        }

        // Sửa sang số điện thoại của NCC khác cũng bị chặn (bỏ qua chính NCC đang sửa)
        var phoneError = await PartnerPhoneCheck.DuplicateErrorAsync(
            _context, req.Phone, PartnerPhoneCheck.SupplierTypes, partner.PartnerId, cancellationToken);
        if (phoneError != null) return Result.Failure<SupplierDto>($"PHONE_EXISTS:{phoneError}");

        // Hồ sơ NCC + mặt hàng cung cấp: không gửi thì giữ nguyên (VD cập nhật hàng loạt từ file Excel)
        if (req.Profile != null)
        {
            var taxError = await SupplierTaxCodeCheck.DuplicateErrorAsync(_context, req.Profile.TaxCode, partner.PartnerId, cancellationToken);
            if (taxError != null) return Result.Failure<SupplierDto>(taxError);
            SupplierProfileRules.Apply(partner, req.Profile);
        }
        if (req.Products != null)
        {
            var productError = await ProductSupplierLinks.ValidateProductsAsync(_context, req.Products, cancellationToken);
            if (productError != null) return Result.Failure<SupplierDto>(productError);
            await ProductSupplierLinks.ReplaceAsync(_context, partner, req.Products, cancellationToken);
        }

        await _context.SaveChangesAsync(cancellationToken);

        var dto = new SupplierDto(
            Id: partner.PartnerId.ToString(),
            PartnerId: partner.PartnerId,
            Code: partner.PartnerCode ?? $"NCC{partner.PartnerId:D6}",
            Name: partner.PartnerName,
            Type: partner.PartnerType ?? "SUPPLIER",
            Phone: partner.Phone,
            Email: partner.Email,
            Address: partner.Address,
            CreditLimit: partner.CreditLimit ?? 0m,
            CurrentPayable: partner.CurrentPayable ?? 0m,
            CurrentDebt: partner.CurrentDebt ?? 0m,
            Status: partner.IsActive != false ? "ACTIVE" : "INACTIVE"
        );

        return Result.Success(dto);
    }
}
