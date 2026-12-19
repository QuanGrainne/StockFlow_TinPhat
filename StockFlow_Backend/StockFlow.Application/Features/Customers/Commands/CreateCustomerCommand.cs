using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Application.Common.Validation;
using StockFlow.Application.Features.Customers.DTOs;
using StockFlow.Application.Features.Customers.Helpers;
using StockFlow.Domain.Entities;
using System.Text.RegularExpressions;

namespace StockFlow.Application.Features.Customers.Commands;

public record CreateCustomerCommand(CreateCustomerRequest Request) : IRequest<Result<CustomerDto>>;

public class CreateCustomerCommandValidator : AbstractValidator<CreateCustomerCommand>
{
    public CreateCustomerCommandValidator()
    {
        // VR-01: Tên khách hàng (Bắt buộc, 2-200 ký tự sau khi trim)
        RuleFor(x => x.Request.Name)
            .Cascade(CascadeMode.Stop)
            .NotEmpty().WithMessage("Tên khách hàng không được để trống.")
            .Must(n => !string.IsNullOrWhiteSpace(n)).WithMessage("Tên khách hàng không được chỉ chứa khoảng trắng.")
            .Must(n => n.Trim().Length >= 2).WithMessage("Tên khách hàng phải có từ 2 ký tự trở lên.")
            .Must(n => n.Trim().Length <= 200).WithMessage("Tên khách hàng tối đa 200 ký tự.");

        // VR-04: Phương thức liên hệ (bắt buộc ít nhất một: Điện thoại 1, Điện thoại 2 hoặc Email)
        RuleFor(x => x.Request)
            .Must(r => !string.IsNullOrWhiteSpace(r.Phone)
                       || !string.IsNullOrWhiteSpace(r.Phone2)
                       || !string.IsNullOrWhiteSpace(r.Email))
            .WithMessage("Cần cung cấp ít nhất một phương thức liên hệ (Số điện thoại hoặc Email).")
            .WithName("Contact");

        // VR-05: Số điện thoại (Nếu nhập thì phải đúng định dạng)
        When(x => !string.IsNullOrWhiteSpace(x.Request.Phone), () =>
        {
            RuleFor(x => x.Request.Phone)
                .Must(p =>
                {
                    var clean = Regex.Replace(p!, @"[\s\-\.]+", "");
                    return Regex.IsMatch(clean, @"^(?:\+84|0)[1-9]\d{8,9}$");
                })
                .WithMessage("Số điện thoại không đúng định dạng (từ 10-11 số, ví dụ: 0912 345 678 hoặc +84912345678).");
        });

        // VR-05b: Điện thoại 2 nay cũng được coi là phương thức liên hệ nên phải đúng định dạng,
        // và không được trùng chính Điện thoại 1 của cùng hồ sơ
        When(x => !string.IsNullOrWhiteSpace(x.Request.Phone2), () =>
        {
            RuleFor(x => x.Request.Phone2)
                .Must(PhoneRules.IsValid)
                .WithMessage($"Điện thoại 2: {PhoneRules.InvalidMessage}");
            RuleFor(x => x.Request)
                .Must(r => !PhoneRules.AreSame(r.Phone, r.Phone2))
                .WithMessage("Điện thoại 1 và Điện thoại 2 không được trùng nhau.")
                .WithName("Phone2");
        });

        // VR-06: Email (Nếu nhập thì phải đúng định dạng và tối đa 254 ký tự)
        When(x => !string.IsNullOrWhiteSpace(x.Request.Email), () =>
        {
            RuleFor(x => x.Request.Email)
                .Cascade(CascadeMode.Stop)
                .Must(e => e!.Trim().Length <= 254).WithMessage("Email không được vượt quá 254 ký tự.")
                .Must(e => Regex.IsMatch(e!.Trim(), @"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$"))
                .WithMessage("Địa chỉ email không đúng định dạng (ví dụ: contact@nama.vn).");
        });

        // VR-07: Địa chỉ (Tùy chọn, tối đa 255 ký tự = cột address varchar(255)); ghi chú tối đa 500 ký tự
        RuleFor(x => x.Request.Address).MustNotExceed(TextLengthRules.ShortText, "Địa chỉ");
        RuleFor(x => x.Request.Notes).MustNotExceed(TextLengthRules.Note, "Ghi chú");

        // VR-08: Mã khách hàng (Nếu nhập thủ công: không khoảng trắng ở giữa, tối đa 30 ký tự)
        When(x => !string.IsNullOrWhiteSpace(x.Request.Code) && 
                  !x.Request.Code.Trim().Equals("Tự động", StringComparison.OrdinalIgnoreCase) && 
                  !x.Request.Code.Trim().Equals("AUTO", StringComparison.OrdinalIgnoreCase), () =>
        {
            RuleFor(x => x.Request.Code)
                .Cascade(CascadeMode.Stop)
                .Must(c => !c!.Contains(' ')).WithMessage("Mã khách hàng không được chứa khoảng trắng ở giữa.")
                .Must(c => c!.Trim().Length <= 30).WithMessage("Mã khách hàng tối đa 30 ký tự.")
                .Matches(@"^[a-zA-Z0-9\-_]+$").WithMessage("Mã khách hàng chỉ được chứa chữ cái, số và dấu gạch.");
        });

        // VR-09: Hạn mức tín dụng (Không âm, không vượt giới hạn tối đa — nhất quán với UpdateCustomerCreditLimitCommand)
        When(x => x.Request.CreditLimit.HasValue, () =>
        {
            RuleFor(x => x.Request.CreditLimit!.Value)
                .GreaterThanOrEqualTo(0).WithMessage("Hạn mức tín dụng không được âm.")
                .MustBeValidAggregateAmount();
        });

        // VR-10: Trạng thái (ACTIVE hoặc INACTIVE)
        When(x => !string.IsNullOrWhiteSpace(x.Request.Status), () =>
        {
            RuleFor(x => x.Request.Status)
                .Must(s => s!.Equals("ACTIVE", StringComparison.OrdinalIgnoreCase) || s.Equals("INACTIVE", StringComparison.OrdinalIgnoreCase))
                .WithMessage("Trạng thái chỉ chấp nhận 'ACTIVE' hoặc 'INACTIVE'.");
        });
    }
}

public class CreateCustomerCommandHandler : IRequestHandler<CreateCustomerCommand, Result<CustomerDto>>
{
    private readonly IStockFlowDbContext _context;
    private readonly ICurrentUserService _currentUser;

    public CreateCustomerCommandHandler(IStockFlowDbContext context, ICurrentUserService currentUser)
    {
        _context = context;
        _currentUser = currentUser;
    }

    public async Task<Result<CustomerDto>> Handle(CreateCustomerCommand command, CancellationToken cancellationToken)
    {
        var req = command.Request;

        string codeNormalized;
        var rawCode = req.Code?.Trim();

        if (string.IsNullOrWhiteSpace(rawCode) || 
            rawCode.Equals("Tự động", StringComparison.OrdinalIgnoreCase) || 
            rawCode.Equals("AUTO", StringComparison.OrdinalIgnoreCase))
        {
            // Cấp mã an toàn, nguyên tử thông qua PostgreSQL Sequence (CON-01, CON-08)
            try
            {
                var seqVal = await _context.GetNextSequenceValueAsync("stockflow.seq_customer_code", cancellationToken);
                if (seqVal <= 0) seqVal = 909;
                codeNormalized = $"KH{seqVal.ToString().PadLeft(5, '0')}";
            }
            catch
            {
                // Fallback nếu sequence chưa khởi tạo
                var existingCodes = await _context.MstBusinessPartners
                    .Where(p => p.PartnerCode != null && p.PartnerCode.StartsWith("KH"))
                    .Select(p => p.PartnerCode!)
                    .ToListAsync(cancellationToken);

                var maxNum = 908;
                foreach (var code in existingCodes)
                {
                    var numPart = code.Substring(2);
                    if (int.TryParse(numPart, out var n) && n > maxNum)
                    {
                        maxNum = n;
                    }
                }
                codeNormalized = $"KH{(maxNum + 1).ToString().PadLeft(5, '0')}";
            }
        }
        else
        {
            codeNormalized = rawCode.ToUpperInvariant();
            var exists = await _context.MstBusinessPartners
                .AnyAsync(p => p.PartnerCode != null && p.PartnerCode.ToUpper() == codeNormalized, cancellationToken);
            if (exists)
            {
                return Result<CustomerDto>.Failure($"CUSTOMER_CODE_EXISTS:Mã khách hàng '{codeNormalized}' đã tồn tại trong hệ thống.");
            }
        }

        // VR-05b: một số điện thoại chỉ thuộc về một khách hàng; soi cả hai ô điện thoại
        var phoneError = await PartnerPhoneCheck.DuplicateErrorAsync(
            _context, req.Phone, PartnerPhoneCheck.CustomerTypes, null, cancellationToken);
        if (phoneError != null)
        {
            return Result<CustomerDto>.Failure($"PHONE_EXISTS:{phoneError}");
        }

        var phone2Error = await PartnerPhoneCheck.DuplicateErrorAsync(
            _context, req.Phone2, PartnerPhoneCheck.CustomerTypes, null, cancellationToken);
        if (phone2Error != null)
        {
            return Result<CustomerDto>.Failure($"PHONE2_EXISTS:{phone2Error}");
        }

        var normalizedPhone = string.IsNullOrWhiteSpace(req.Phone)
            ? null
            : Regex.Replace(req.Phone.Trim(), @"\s+", " ");

        var normalizedEmail = string.IsNullOrWhiteSpace(req.Email)
            ? null
            : req.Email.Trim().ToLowerInvariant();

        var normalizedAddress = string.IsNullOrWhiteSpace(req.Address)
            ? null
            : req.Address.Trim();

        var isActive = string.IsNullOrWhiteSpace(req.Status) || !req.Status.Equals("INACTIVE", StringComparison.OrdinalIgnoreCase);

        // Hạn mức mặc định do Manager cài trong "Thiết lập công nợ"; form không gửi hạn mức.
        var defaultLimit = await CustomerCreditPolicy.GetDefaultCreditLimitAsync(_context, cancellationToken);

        var partner = new MstBusinessPartner
        {
            PartnerCode = codeNormalized,
            PartnerName = req.Name.Trim(),
            PartnerType = "CUSTOMER", // VR-12 / Nghiệp vụ: Phân loại đối tác là khách hàng
            Phone = normalizedPhone,
            Email = normalizedEmail,
            Address = normalizedAddress,
            CreditLimit = defaultLimit,
            CurrentDebt = 0,
            CurrentPayable = 0,
            IsActive = isActive,
            Phone2 = CustomerProfileHelper.Clean(req.Phone2, 20),
            Gender = CustomerProfileHelper.NormalizeGender(req.Gender),
            BirthDate = req.BirthDate?.Date,
            Facebook = CustomerProfileHelper.Clean(req.Facebook, 255),
            Notes = CustomerProfileHelper.Clean(req.Notes, 500),
            // Người tạo / ngày tạo / chi nhánh tạo (bộ lọc "Chi nhánh tạo", "Ngày tạo")
            CreatedAt = VietnamTime.Now,
            CreatedBy = _currentUser.UserId,
            CreatedWarehouseId = req.CreatedWarehouseId is > 0 ? req.CreatedWarehouseId : null,
        };

        try
        {
            await _context.MstBusinessPartners.AddAsync(partner, cancellationToken);
            // Dòng đầu tiên của lịch sử hạn mức (cùng SaveChanges với khách → cùng transaction)
            _context.TrxCreditLimitHistories.Add(new TrxCreditLimitHistory
            {
                Partner = partner,
                OldLimit = 0,
                NewLimit = defaultLimit,
                Source = CreditLimitChangeSource.Initial,
                Reason = "Hạn mức mặc định khi tạo khách hàng",
                ChangedBy = _currentUser.UserId,
                ChangedAt = VietnamTime.Now,
            });
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex)
        {
            // Bảo vệ toàn vẹn dữ liệu (VR-13 / CON-02)
            var msg = ex.InnerException?.Message ?? ex.Message;
            if (msg.Contains("23505") || msg.Contains("ux_customers_code_normalized") || msg.Contains("uq_mst_business_partners"))
            {
                return Result<CustomerDto>.Failure($"CUSTOMER_CODE_EXISTS:Mã khách hàng '{codeNormalized}' đã tồn tại trong hệ thống.");
            }
            throw;
        }

        var lookups = await CustomerProfileHelper.LoadLookupsAsync(_context, new[] { partner }, null, null, cancellationToken);
        var dto = CustomerProfileHelper.ToDto(partner, lookups);

        return Result<CustomerDto>.Success(dto);
    }
}
