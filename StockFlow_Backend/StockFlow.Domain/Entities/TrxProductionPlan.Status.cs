using System;

namespace StockFlow.Domain.Entities;

// Luật chuyển trạng thái kế hoạch sản xuất (BR-PP-12, BR-PP-13, BR-PP-16, BR-PP-22). Chỉ kiểm tra và đổi Status;
// quyền, số đã lập lệnh, thời gian, người duyệt và DbContext do handler xử lý.
public partial class TrxProductionPlan
{
    private bool StatusIs(string status) =>
        string.Equals(Status, status, StringComparison.OrdinalIgnoreCase);

    public bool IsDraft() => StatusIs(ProductionPlanStatus.Draft);

    public bool IsPendingApproval() => StatusIs(ProductionPlanStatus.PendingApproval);

    public bool IsApproved() => StatusIs(ProductionPlanStatus.Approved);

    public bool IsRejected() => StatusIs(ProductionPlanStatus.Rejected);

    /// <summary>
    /// Sửa toàn bộ (tên, kỳ, thêm / xóa / đổi dòng) khi Nháp (BR-PP-12). 30/11/2026: Bị từ chối là kết thúc, không sửa nữa.
    /// </summary>
    public bool CanEditAll() => IsDraft();

    /// <summary>
    /// Điều chỉnh trước khi duyệt: kế hoạch Chờ duyệt được người duyệt sửa toàn bộ, giữ nguyên trạng thái Chờ duyệt
    /// (yêu cầu nhóm 19/11/2026; quyền người duyệt do handler kiểm).
    /// </summary>
    public bool CanAdjustBeforeApproval() => IsPendingApproval();

    /// <summary>Sửa hạn chế khi Đã duyệt: số lượng, ngày, kho nhận, ghi chú, thêm dòng (BR-PP-13, Q5).</summary>
    public bool CanEditLimited() => IsApproved();

    /// <summary>Gửi duyệt từ Nháp (30/11/2026: kế hoạch Bị từ chối không gửi duyệt lại).</summary>
    public bool CanSubmit() => IsDraft();

    public bool CanApprove() => IsPendingApproval();

    public bool CanReject() => IsPendingApproval();

    /// <summary>
    /// Hủy chỉ khi Nháp (30/11/2026): đã gửi duyệt thì người duyệt dùng Từ chối; Bị từ chối là kết thúc;
    /// Đã duyệt không sản xuất tiếp thì dùng Đóng kế hoạch.
    /// </summary>
    public bool CanCancel() => IsDraft();

    /// <summary>Đóng kế hoạch Đã duyệt (Manager, đóng bằng tay — Q9).</summary>
    public bool CanClose() => IsApproved();

    /// <summary>Chỉ kế hoạch Đã duyệt mới được dùng để lập lệnh (BR-PP-16).</summary>
    public bool CanCreateOrder() => IsApproved();

    // Mark*: handler đã kiểm tra Can*() trước, ở đây chỉ gán trạng thái.
    public void MarkPendingApproval() => Status = ProductionPlanStatus.PendingApproval;

    public void MarkApproved() => Status = ProductionPlanStatus.Approved;

    public void MarkRejected() => Status = ProductionPlanStatus.Rejected;

    public void MarkClosed() => Status = ProductionPlanStatus.Closed;

    public void MarkCancelled() => Status = ProductionPlanStatus.Cancelled;
}
