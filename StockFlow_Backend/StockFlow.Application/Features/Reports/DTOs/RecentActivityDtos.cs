namespace StockFlow.Application.Features.Reports.DTOs;

/// <summary>Loại hoạt động trên màn Báo cáo tổng quan (mỗi loại ứng với một chứng từ đã hoàn thành).</summary>
public static class RecentActivityType
{
    public const string Invoice = "INVOICE";
    public const string Booking = "BOOKING";
    public const string SalesReturn = "SALES_RETURN";
    public const string Purchase = "PURCHASE";
    public const string PurchaseReturn = "PURCHASE_RETURN";
    public const string TransferOut = "TRANSFER_OUT";
    public const string TransferIn = "TRANSFER_IN";
    public const string Stocktake = "STOCKTAKE";
    public const string Disposal = "DISPOSAL";
    public const string MaterialIssue = "MATERIAL_ISSUE";
    public const string FinishedGoods = "FINISHED_GOODS";
}

/// <summary>Một hoạt động gần đây: ai, làm gì, chứng từ nào, ở kho nào, lúc nào, giá trị bao nhiêu (nếu có).</summary>
public class RecentActivityDto
{
    /// <summary>Một trong RecentActivityType</summary>
    public string Type { get; set; } = "";
    /// <summary>true = hoạt động hủy chứng từ loại Type (VD hủy phiếu chuyển hàng)</summary>
    public bool Cancelled { get; set; }
    public int DocumentId { get; set; }
    public string DocumentCode { get; set; } = "";
    public DateTime OccurredAt { get; set; }
    /// <summary>Người thực hiện; null khi chứng từ không lưu người thực hiện (VD nhận hàng chuyển)</summary>
    public int? UserId { get; set; }
    public string? UserName { get; set; }
    public int WarehouseId { get; set; }
    public string WarehouseName { get; set; } = "";
    /// <summary>Giá trị chứng từ (tiền chưa VAT); null với loại không có giá trị (kiểm kho, xuất hủy, sản xuất)</summary>
    public decimal? Value { get; set; }
}
