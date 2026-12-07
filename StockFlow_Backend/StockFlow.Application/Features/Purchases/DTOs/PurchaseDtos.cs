using System;
using System.Collections.Generic;

namespace StockFlow.Application.Features.Purchases.DTOs;

public record PurchaseItemDto(
    int GrItemId,
    int ProductId,
    string ProductCode,
    string ProductName,
    string Unit,
    decimal Quantity,
    decimal UnitPrice,
    decimal DiscountPercent,
    decimal TotalPrice,
    int? LotId,
    string? LotNumber,
    decimal DefectQuantity = 0, // SL lỗi khi nhận hàng: không vào tồn kho, không tính tiền trả NCC
    decimal DefectReturnedQty = 0 // SL lỗi đã trả NCC ở các phiếu trả hàng lỗi đã hoàn thành
);

/// <summary>
/// Cách tính giá vốn bình quân gia quyền của 1 dòng phiếu nhập đã hoàn thành (lấy từ thẻ kho):
/// Giá vốn sau = (Tồn trước × Giá vốn trước + SL nhập × Giá nhập) / (Tồn trước + SL nhập).
/// </summary>
public record PurchaseCostingDto(
    int ProductId,
    string ProductCode,
    string ProductName,
    decimal QtyBefore,
    decimal CostBefore,
    decimal QtyIn,
    decimal PriceIn,
    decimal QtyAfter,
    decimal CostAfter
);

public record PurchaseListDto(
    int GrId,
    string GrCode,
    string? ExternalPoNumber,
    int WarehouseId,
    string WarehouseCode,
    string WarehouseName,
    int PartnerId,
    string PartnerCode,
    string PartnerName,
    DateTime? ReceivedDate,
    string Status,
    int ReceivedBy,
    string ReceivedByName,
    int TotalItemsCount,
    decimal TotalQuantity,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal DebtAmount,
    string? Notes,
    /// <summary>PURCHASE = phiếu nhập hàng; PRODUCTION_RETURN = phiếu nhập lại NVL thừa của lệnh sản xuất (GrId = −id phiếu, không NCC, không công nợ)</summary>
    string Source = "PURCHASE",
    int? StockIssueId = null,
    int? ProductionOrderId = null,
    string? ProductionOrderCode = null
);

public record PurchaseDetailDto(
    int GrId,
    string GrCode,
    string? ExternalPoNumber,
    int WarehouseId,
    string WarehouseCode,
    string WarehouseName,
    int PartnerId,
    string PartnerCode,
    string PartnerName,
    string? PartnerPhone,
    string? PartnerAddress,
    decimal PartnerCurrentPayable,
    DateTime? ReceivedDate,
    string Status,
    int ReceivedBy,
    string ReceivedByName,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal DebtAmount,
    string? PaymentMethod,
    string? Notes,
    List<PurchaseItemDto> Items,
    decimal TotalGoodsAmount = 0,   // Tổng tiền hàng (trước giảm giá phiếu)
    decimal DiscountAmount = 0,     // Giảm giá phiếu
    List<PurchasePaymentDto>? Payments = null,
    List<PurchaseReturnSummaryDto>? Returns = null,
    decimal ReturnOffsetAmount = 0, // Trả hàng nhập được trừ vào công nợ của phiếu này
    List<PurchaseCostingDto>? Costing = null, // Cách tính giá vốn BQ gia quyền (chỉ phiếu đã hoàn thành)
    int? PurchaseOrderId = null, // Phiếu nhập theo phiếu đặt: màn sửa phiếu khoá hàng hóa / giá theo phiếu đặt
    // Tiền trả ngay lúc nhập hàng (thanh toán không mã phiếu chi). Sổ "Nợ cần trả NCC" ghi dòng phiếu nhập
    // = Tổng cộng − khoản này (SupplierDebtLedger); phiếu chi PC... trả sau là dòng riêng trên sổ.
    decimal PaidAtReceiptAmount = 0,
    // Phần tiền trả trước NCC theo phiếu đặt (mã TT...) đã trừ vào phiếu nhập này
    decimal DepositAmount = 0
);

/// <summary>Lịch sử trả hàng của phiếu nhập (các phiếu trả hàng nhập THN lập từ phiếu này).</summary>
public record PurchaseReturnSummaryDto(
    int PurchaseReturnId,
    string ReturnCode,
    DateTime? ReturnDate,
    string CreatedByName,
    decimal TotalAmount,
    string Status,
    // STOCK | DEFECT (trả hàng lỗi)
    string ReturnType = "STOCK",
    // Phần tiền của phiếu trả đã trừ vào công nợ phiếu nhập này (ReturnOffsetCalculator)
    decimal OffsetAmount = 0
);

/// <summary>Lịch sử thanh toán của phiếu nhập (trả lúc nhập + các phiếu chi PC phân bổ vào phiếu).</summary>
public record PurchasePaymentDto(
    string Code,
    DateTime? PaymentDate,
    string CreatedByName,
    string PaymentMethod,
    string Status,
    decimal Amount
);

public record CreatePurchaseItemRequest(
    int ProductId,
    decimal Quantity,
    decimal UnitPrice,
    decimal DiscountPercent = 0,
    int? LotId = null,
    string? LotNumber = null,
    decimal DefectQuantity = 0 // SL lỗi: Quantity là SL đạt (vào kho, tính tiền); SL thực nhận = Quantity + DefectQuantity
);

public record CreatePurchaseRequest(
    int? WarehouseId,
    int PartnerId,
    string? ExternalPoNumber,
    DateTime? ReceivedDate,
    string Status, // "DRAFT" hoặc "COMPLETED"
    decimal PaidAmount,
    string? PaymentMethod, // "CASH", "BANK_TRANSFER"
    string? Notes,
    List<CreatePurchaseItemRequest> Items,
    string? PurchaseCode = null,
    decimal DiscountAmount = 0, // Giảm giá toàn phiếu (VND)
    int? PurchaseOrderId = null, // Nhập hàng theo phiếu đặt hàng nhập
    // Phiên bản phiếu đặt lúc mở màn nhập hàng: khác phiên bản hiện tại = phiếu đặt vừa được người khác nhập hàng / sửa → chặn
    uint? PurchaseOrderVersion = null
);

public record UpdatePurchaseRequest(
    int PartnerId,
    string? ExternalPoNumber,
    DateTime? ReceivedDate,
    string? Notes,
    List<CreatePurchaseItemRequest> Items,
    decimal DiscountAmount = 0 // Giảm giá toàn phiếu (VND)
);

public record CompletePurchaseRequest(
    decimal PaidAmount = 0,
    string? PaymentMethod = "CASH"
);

public record CancelPurchaseRequest(
    string? Reason = null
);
