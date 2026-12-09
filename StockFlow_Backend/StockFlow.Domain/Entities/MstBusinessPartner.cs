using System;
using System.Collections.Generic;

namespace StockFlow.Domain.Entities;

public partial class MstBusinessPartner
{
    public int PartnerId { get; set; }

    public string? PartnerCode { get; set; }

    public string? PartnerName { get; set; }

    public string? PartnerType { get; set; }

    public string? Phone { get; set; }

    public string? Email { get; set; }

    public string? Address { get; set; }

    public decimal? CreditLimit { get; set; }

    public decimal? CurrentDebt { get; set; }

    public decimal? CurrentPayable { get; set; }

    public bool? IsActive { get; set; }

    /// <summary>Thời điểm tạo đối tác (giờ Việt Nam). Null với dữ liệu tạo trước khi có cột này.</summary>
    public DateTime? CreatedAt { get; set; }

    /// <summary>UserId tài khoản đã tạo đối tác (sec_users.user_id).</summary>
    public int? CreatedBy { get; set; }

    /// <summary>Hồ sơ khách hàng: điện thoại 2</summary>
    public string? Phone2 { get; set; }

    /// <summary>Hồ sơ khách hàng: giới tính MALE / FEMALE</summary>
    public string? Gender { get; set; }

    /// <summary>Hồ sơ khách hàng: sinh nhật</summary>
    public DateTime? BirthDate { get; set; }

    /// <summary>Hồ sơ khách hàng: link Facebook</summary>
    public string? Facebook { get; set; }

    /// <summary>Ghi chú đối tác</summary>
    public string? Notes { get; set; }

    /// <summary>Chi nhánh (kho) đang làm việc lúc tạo hồ sơ</summary>
    public int? CreatedWarehouseId { get; set; }

    /// <summary>Hồ sơ NCC: người liên hệ</summary>
    public string? ContactName { get; set; }

    /// <summary>Hồ sơ NCC: số điện thoại người liên hệ</summary>
    public string? ContactPhone { get; set; }

    /// <summary>Mã số thuế (10 số, hoặc 13 số với chi nhánh)</summary>
    public string? TaxCode { get; set; }

    /// <summary>Nhóm NCC: RAW_MATERIAL / PACKAGING / FINISHED_GOODS / SERVICE / OTHER</summary>
    public string? SupplierGroup { get; set; }

    /// <summary>Hạn thanh toán: số ngày công nợ được NCC cho nợ</summary>
    public int? PaymentTermDays { get; set; }

    /// <summary>Hình thức thanh toán mặc định: CASH / BANK_TRANSFER</summary>
    public string? DefaultPaymentMethod { get; set; }

    public string? BankName { get; set; }

    public string? BankAccountNo { get; set; }

    public string? BankAccountHolder { get; set; }

    /// <summary>Số ngày giao hàng mặc định của NCC (dùng khi mặt hàng chưa khai báo riêng)</summary>
    public int? DefaultLeadTimeDays { get; set; }

    /// <summary>Giá trị đơn tối thiểu NCC nhận (chưa VAT)</summary>
    public decimal? MinOrderValue { get; set; }

    public virtual ICollection<MstProductSupplier> MstProductSuppliers { get; set; } = new List<MstProductSupplier>();

    public virtual ICollection<TrxCreditLimitRequest> TrxCreditLimitRequests { get; set; } = new List<TrxCreditLimitRequest>();

    public virtual ICollection<TrxFinancialTransaction> TrxFinancialTransactions { get; set; } = new List<TrxFinancialTransaction>();

    public virtual ICollection<TrxGoodsReceipt> TrxGoodsReceipts { get; set; } = new List<TrxGoodsReceipt>();

    public virtual ICollection<TrxOrder> TrxOrders { get; set; } = new List<TrxOrder>();

    public virtual ICollection<TrxReturnRequest> TrxReturnRequests { get; set; } = new List<TrxReturnRequest>();
}

