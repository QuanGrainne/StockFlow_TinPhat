using System;

namespace StockFlow.Domain.Entities;

/// <summary>
/// Mặt hàng mà một nhà cung cấp có bán (bảng mst_product_suppliers): trả lời câu "NCC nào phân phối mặt hàng này".
/// Nhập tay ở tab "Mặt hàng cung cấp" của form nhà cung cấp, và tự thêm khi nhập hàng hoàn thành từ NCC đó.
/// Giá chào là giá NCC báo; giá nhập thực tế vẫn lấy từ phiếu nhập.
/// </summary>
public partial class MstProductSupplier
{
    public int ProductSupplierId { get; set; }

    public int ProductId { get; set; }

    public int PartnerId { get; set; }

    /// <summary>Mã hàng bên NCC (để đối chiếu báo giá, hóa đơn).</summary>
    public string? SupplierSku { get; set; }

    /// <summary>Giá chào hiện tại của NCC (chưa VAT).</summary>
    public decimal? QuotedPrice { get; set; }

    /// <summary>Số lượng đặt tối thiểu (đơn vị cơ bản).</summary>
    public decimal? MinOrderQty { get; set; }

    /// <summary>Số ngày giao hàng của NCC cho mặt hàng này.</summary>
    public int? LeadTimeDays { get; set; }

    /// <summary>Người dùng đánh dấu NCC ưu tiên cho mặt hàng (VD có hợp đồng khung).</summary>
    public bool IsPreferred { get; set; }

    /// <summary>Ngày cập nhật giá chào gần nhất (giờ Việt Nam).</summary>
    public DateTime? PriceUpdatedAt { get; set; }

    public DateTime? CreatedAt { get; set; }

    public virtual MstProduct Product { get; set; } = null!;

    public virtual MstBusinessPartner Partner { get; set; } = null!;
}
