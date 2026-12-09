namespace StockFlow.Application.Features.Suppliers.DTOs;

/// <summary>
/// DTO đại diện cho một Nhà cung cấp trong danh sách.
/// </summary>
public record WarehouseDebtBreakdownDto(
    int WarehouseId,
    string WarehouseCode,
    string WarehouseName,
    decimal TotalPurchasedAmount,
    decimal BranchPayableAmount,
    int ReceiptsCount
);

public record SupplierDto(
    string Id,
    int PartnerId,
    string Code,
    string Name,
    string Type,
    string? Phone,
    string? Email,
    string? Address,
    decimal CreditLimit,
    decimal CurrentPayable,
    decimal CurrentDebt,
    string Status,
    decimal TotalPurchased = 0m,
    decimal? BranchPayable = null,
    int? BranchReceiptsCount = null
);

/// <summary>
/// DTO thể hiện chứng từ nhập kho gần đây từ Nhà cung cấp.
/// </summary>
public record SupplierRecentReceiptDto(
    int ReceiptId,
    string ReceiptNumber,
    DateTime? ReceiptDate,
    int? WarehouseId,
    string? WarehouseName,
    decimal TotalAmount,
    string? Status,
    string? CreatedByName = null,
    string Type = "GOODS_RECEIPT"   // GOODS_RECEIPT (phiếu nhập) | PURCHASE_RETURN (phiếu trả hàng nhập)
);

/// <summary>
/// Một dòng trong sổ "Nợ cần trả nhà cung cấp": phiếu nhập làm tăng nợ, thanh toán làm giảm nợ.
/// </summary>
public record SupplierDebtLedgerEntryDto(
    string Code,
    DateTime? Date,
    string Type,          // GOODS_RECEIPT | PAYMENT | SUPPLIER_RETURN | SUPPLIER_REFUND | ADJUST | OPENING
    string TypeLabel,     // Nhập hàng | Thanh toán | Nợ đầu kỳ
    int? ReferenceId,
    decimal Amount,       // + tăng nợ, - giảm nợ
    decimal BalanceAfter  // Nợ cần trả NCC sau giao dịch
);

/// <summary>
/// DTO chi tiết đầy đủ thông tin hồ sơ và các giao dịch nhập hàng của Nhà cung cấp.
/// </summary>
public record SupplierDetailDto(
    string Id,
    int PartnerId,
    string Code,
    string Name,
    string Type,
    string? Phone,
    string? Email,
    string? Address,
    decimal CreditLimit,
    decimal CurrentPayable,
    decimal CurrentDebt,
    string Status,
    int TotalReceiptsCount,
    decimal TotalPurchasedAmount,
    List<SupplierRecentReceiptDto> RecentReceipts,
    List<WarehouseDebtBreakdownDto> WarehouseBreakdown,
    List<SupplierDebtLedgerEntryDto>? DebtLedger = null,
    DateTime? CreatedAt = null,
    string? CreatedByName = null,
    List<SupplierOpenReceiptDto>? OpenReceipts = null,
    SupplierProfileDto? Profile = null,
    List<SupplierProductDto>? Products = null
);

/// <summary>Hồ sơ NCC: liên hệ, pháp lý, thanh toán, cung ứng.</summary>
public record SupplierProfileDto(
    string? ContactName,
    string? ContactPhone,
    string? TaxCode,
    string? SupplierGroup,
    int? PaymentTermDays,
    string? DefaultPaymentMethod,
    string? BankName,
    string? BankAccountNo,
    string? BankAccountHolder,
    int? DefaultLeadTimeDays,
    decimal? MinOrderValue
);

/// <summary>Một mặt hàng NCC có bán (tab "Mặt hàng cung cấp").</summary>
public record SupplierProductDto(
    int ProductId,
    string ProductCode,
    string ProductName,
    string UnitName,
    string? SupplierSku,
    decimal? QuotedPrice,
    decimal? MinOrderQty,
    int? LeadTimeDays,
    bool IsPreferred,
    DateTime? PriceUpdatedAt
);

/// <summary>Phiếu nhập (COMPLETED) còn nợ — dùng để phân bổ khi tạo phiếu chi thanh toán NCC.</summary>
public record SupplierOpenReceiptDto(
    int ReceiptId,
    string ReceiptNumber,
    DateTime? ReceiptDate,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal RemainingAmount
);

public record SupplierPaymentAllocationRequest(int ReceiptId, decimal Amount);

/// <summary>Tạo phiếu chi thanh toán nợ cho nhà cung cấp.</summary>
public record CreateSupplierPaymentRequest(
    decimal Amount,
    DateTime? PaymentDate,
    string? PaymentMethod,
    string? Notes,
    List<SupplierPaymentAllocationRequest>? Allocations
);

public record SupplierPaymentResultDto(
    string VoucherCode,
    decimal Amount,
    decimal AllocatedAmount,
    decimal RemainingPayable
);

/// <summary>Phiếu thu tiền từ nhà cung cấp khi NCC đang nợ cửa hàng (Nợ cần trả &lt; 0).</summary>
public record CreateSupplierRefundReceiptRequest(
    decimal Amount,
    DateTime? ReceiptDate,
    string? PaymentMethod,
    string? Notes
);

public record SupplierRefundReceiptResultDto(
    string VoucherCode,
    decimal Amount,
    decimal RemainingPayable // Nợ cần trả NCC sau phiếu thu (âm = NCC vẫn còn nợ cửa hàng)
);

/// <summary>
/// Request payload khi tạo mới Nhà cung cấp.
/// </summary>
public class CreateSupplierRequest
{
    public string? Code { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? Address { get; set; }
    public decimal? CreditLimit { get; set; }
    public decimal? InitialPayable { get; set; }

    /// <summary>Hồ sơ NCC (không gửi = để trống).</summary>
    public SupplierProfileRequest? Profile { get; set; }

    /// <summary>Mặt hàng NCC có bán (không gửi = chưa khai báo).</summary>
    public List<SupplierProductRequest>? Products { get; set; }
}

/// <summary>
/// Hồ sơ NCC gửi lên từ form. Chuỗi rỗng = xoá giá trị.
/// Khi sửa NCC: không gửi cả khối Profile thì giữ nguyên hồ sơ cũ.
/// </summary>
public class SupplierProfileRequest
{
    public string? ContactName { get; set; }
    public string? ContactPhone { get; set; }
    public string? TaxCode { get; set; }
    public string? SupplierGroup { get; set; }
    public int? PaymentTermDays { get; set; }
    public string? DefaultPaymentMethod { get; set; }
    public string? BankName { get; set; }
    public string? BankAccountNo { get; set; }
    public string? BankAccountHolder { get; set; }
    public int? DefaultLeadTimeDays { get; set; }
    public decimal? MinOrderValue { get; set; }
}

/// <summary>Một dòng ở tab "Mặt hàng cung cấp".</summary>
public class SupplierProductRequest
{
    public int ProductId { get; set; }
    public string? SupplierSku { get; set; }
    public decimal? QuotedPrice { get; set; }
    public decimal? MinOrderQty { get; set; }
    public int? LeadTimeDays { get; set; }
    public bool IsPreferred { get; set; }
}

/// <summary>
/// Request payload khi cập nhật thông tin Nhà cung cấp.
/// </summary>
public class UpdateSupplierRequest
{
    public string Name { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? Address { get; set; }
    public decimal? CreditLimit { get; set; }
    public decimal? CurrentPayable { get; set; }
    public bool? IsActive { get; set; }

    /// <summary>Hồ sơ NCC; null = giữ nguyên.</summary>
    public SupplierProfileRequest? Profile { get; set; }

    /// <summary>Danh sách mặt hàng NCC có bán; null = giữ nguyên, danh sách (kể cả rỗng) = thay toàn bộ.</summary>
    public List<SupplierProductRequest>? Products { get; set; }
}

/// <summary>NCC đã từng giao mặt hàng này (phiếu nhập hoàn thành): số phiếu nhập và lần nhập gần nhất.</summary>
public record SupplierProductLinkDto(int PartnerId, int ProductId, int ReceiptCount, DateTime? LastReceivedDate);

/// <summary>
/// Một NCC được gợi ý cho các mặt hàng đang lập phiếu đặt hàng nhập / phiếu nhập (BUG-03).
/// Rank bắt đầu từ 1 theo cách xếp đã chọn. Score / PriceScore là trung bình trên các mặt hàng NCC có (thang 0–100).
/// </summary>
public record SupplierSuggestionDto(
    int PartnerId,
    string Code,
    string Name,
    string? Phone,
    int Rank,
    int CoveredCount,
    int RequestedCount,
    decimal Score,
    decimal PriceScore,
    int PurchaseCount12M,
    bool IsPreferred,
    int? PaymentTermDays,
    decimal? MinOrderValue,
    List<int> MissingProductIds,
    List<SupplierSuggestionLineDto> Lines
);

/// <summary>
/// Số liệu của 1 NCC cho 1 mặt hàng. Price = giá nhập gần nhất (PriceSource = LAST_PURCHASE),
/// chưa từng mua thì giá chào (QUOTED), không có giá thì null (NONE).
/// </summary>
public record SupplierSuggestionLineDto(
    int ProductId,
    decimal? Price,
    string PriceSource,
    decimal? QuotedPrice,
    decimal? LastPurchasePrice,
    DateTime? LastPurchaseDate,
    int PurchaseCount12M,
    decimal? DefectRatePercent,
    int? LeadTimeDays,
    decimal? MinOrderQty,
    string? SupplierSku,
    bool IsPreferred,
    decimal PriceScore,
    decimal PurchaseScore,
    decimal Score
);
