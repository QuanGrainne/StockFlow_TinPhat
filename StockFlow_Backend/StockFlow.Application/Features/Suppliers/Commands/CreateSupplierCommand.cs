using System.Text.RegularExpressions;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Suppliers.DTOs;
using StockFlow.Application.Features.Suppliers.Helpers;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Suppliers.Commands;

public record CreateSupplierCommand(CreateSupplierRequest Request) : IRequest<Result<SupplierDto>>;

public class CreateSupplierCommandValidator : AbstractValidator<CreateSupplierCommand>
{
    public CreateSupplierCommandValidator()
    {
        RuleFor(x => x.Request.Address).MustNotExceed(TextLengthRules.ShortText, "Địa chỉ");

        // Công nợ / hạn mức dùng mốc tổng tiền; nợ được phép âm (NCC đang nợ lại công ty)
        RuleFor(x => x.Request.CreditLimit)
            .InclusiveBetween(0, MoneyValidationConstants.MaxAggregateAmount).When(x => x.Request.CreditLimit.HasValue)
            .WithMessage($"Hạn mức công nợ từ 0 đến {MoneyLimits.MaxAmountText}.");
        RuleFor(x => x.Request.InitialPayable)
            .InclusiveBetween(-MoneyValidationConstants.MaxAggregateAmount, MoneyValidationConstants.MaxAggregateAmount)
            .When(x => x.Request.InitialPayable.HasValue)
            .WithMessage($"Nợ đầu kỳ không được vượt quá {MoneyLimits.MaxAmountText}.");

        RuleFor(x => x.Request.Name)
            .NotEmpty().WithMessage("Tên nhà cung cấp không được để trống.")
            .MaximumLength(150).WithMessage("Tên nhà cung cấp tối đa 150 ký tự.");

        When(x => !string.IsNullOrWhiteSpace(x.Request.Email), () =>
        {
            RuleFor(x => x.Request.Email)
                .EmailAddress().WithMessage("Địa chỉ email không đúng định dạng.");
        });

        // Số điện thoại NCC bắt buộc khi tạo và đúng định dạng VN (nhận xét Hội đồng: form tạo nhanh NCC
        // cho nhập linh tinh hoặc để trống). Cùng quy tắc với khách hàng (PhoneRules).
        RuleFor(x => x.Request.Phone)
            .NotEmpty().WithMessage("Vui lòng nhập số điện thoại nhà cung cấp.")
            .Must(PhoneRules.IsValid).WithMessage(PhoneRules.InvalidMessage)
            .When(x => !string.IsNullOrWhiteSpace(x.Request.Phone), ApplyConditionTo.CurrentValidator);

        // Hồ sơ NCC và tab "Mặt hàng cung cấp" (BUG-03)
        RuleFor(x => x.Request.Profile!)
            .SetValidator(new SupplierProfileRequestValidator())
            .When(x => x.Request.Profile != null);
        RuleFor(x => x.Request.Products!)
            .SetValidator(new SupplierProductListValidator())
            .When(x => x.Request.Products != null);
    }
}

public class CreateSupplierCommandHandler : IRequestHandler<CreateSupplierCommand, Result<SupplierDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUserService;

    public CreateSupplierCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUserService)
    {
        _context = context;
        _currentUserService = currentUserService;
    }

    public async Task<Result<SupplierDto>> Handle(CreateSupplierCommand command, CancellationToken cancellationToken)
    {
        var req = command.Request;

        string codeNormalized;
        var rawCode = req.Code;
        if (MasterCode.Validate(rawCode, CodeKind.Supplier) is { } codeError)
            return Result.Failure<SupplierDto>(codeError);

        // 1. Tự động sinh mã NCC kế tiếp nếu để trống
        if (string.IsNullOrWhiteSpace(rawCode))
        {
            var existingCodes = await _context.MstBusinessPartners
                .Where(p => p.PartnerCode != null && p.PartnerCode.StartsWith("NCC"))
                .Select(p => p.PartnerCode!)
                .ToListAsync(cancellationToken);

            long maxNum = 0;
            foreach (var c in existingCodes)
            {
                var match = Regex.Match(c, @"^NCC([0-9]{6,15})$", RegexOptions.IgnoreCase);
                if (match.Success && long.TryParse(match.Groups[1].Value, out var n))
                {
                    if (n > maxNum) maxNum = n;
                }
            }

            long nextNum = maxNum + 1;
            codeNormalized = $"NCC{nextNum:D6}";

            while (await _context.MstBusinessPartners.AnyAsync(p => p.PartnerCode != null && p.PartnerCode.ToUpper() == codeNormalized, cancellationToken))
            {
                nextNum++;
                codeNormalized = $"NCC{nextNum:D6}";
            }
        }
        else
        {
            codeNormalized = rawCode.ToUpperInvariant();
            var exists = await _context.MstBusinessPartners
                .AnyAsync(p => p.PartnerCode != null && p.PartnerCode.ToUpper() == codeNormalized, cancellationToken);

            if (exists)
            {
                return Result.Failure<SupplierDto>($"Mã nhà cung cấp '{codeNormalized}' đã tồn tại trong hệ thống.");
            }
        }

        // 2. Khởi tạo đối tượng MstBusinessPartner
        var partner = new MstBusinessPartner
        {
            PartnerCode = codeNormalized,
            PartnerName = req.Name.Trim(),
            PartnerType = "SUPPLIER",
            Phone = req.Phone?.Trim(),
            Email = req.Email?.Trim(),
            Address = req.Address?.Trim(),
            CreditLimit = req.CreditLimit ?? 0m,
            CurrentPayable = req.InitialPayable ?? 0m,
            CurrentDebt = 0m,
            IsActive = true,
            // Người tạo = tài khoản đang đăng nhập, Ngày tạo = thời điểm hiện tại (giờ Việt Nam)
            CreatedAt = VietnamTime.Now,
            CreatedBy = _currentUserService.UserId
        };

        // Một số điện thoại chỉ thuộc về một nhà cung cấp (so trong phạm vi NCC, xem PartnerPhoneCheck)
        var phoneError = await PartnerPhoneCheck.DuplicateErrorAsync(
            _context, req.Phone, PartnerPhoneCheck.SupplierTypes, null, cancellationToken);
        if (phoneError != null) return Result.Failure<SupplierDto>($"PHONE_EXISTS:{phoneError}");

        // 3. Hồ sơ NCC + mặt hàng cung cấp
        if (req.Profile != null)
        {
            var taxError = await SupplierTaxCodeCheck.DuplicateErrorAsync(_context, req.Profile.TaxCode, null, cancellationToken);
            if (taxError != null) return Result.Failure<SupplierDto>(taxError);
            SupplierProfileRules.Apply(partner, req.Profile);
        }
        if (req.Products is { Count: > 0 })
        {
            var productError = await ProductSupplierLinks.ValidateProductsAsync(_context, req.Products, cancellationToken);
            if (productError != null) return Result.Failure<SupplierDto>(productError);
            await ProductSupplierLinks.ReplaceAsync(_context, partner, req.Products, cancellationToken);
        }

        await _context.MstBusinessPartners.AddAsync(partner, cancellationToken);
        await _context.SaveChangesAsync(cancellationToken);

        var dto = new SupplierDto(
            Id: partner.PartnerId.ToString(),
            PartnerId: partner.PartnerId,
            Code: partner.PartnerCode ?? codeNormalized,
            Name: partner.PartnerName,
            Type: partner.PartnerType,
            Phone: partner.Phone,
            Email: partner.Email,
            Address: partner.Address,
            CreditLimit: partner.CreditLimit ?? 0m,
            CurrentPayable: partner.CurrentPayable ?? 0m,
            CurrentDebt: partner.CurrentDebt ?? 0m,
            Status: "ACTIVE"
        );

        return Result.Success(dto);
    }
}
