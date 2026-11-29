using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Features.Production.Commands;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Production.Helpers;
using StockFlow.UnitTests.Common;
using StockFlow.Domain.Entities;
using Xunit;

namespace StockFlow.UnitTests.Production.Plans;

/// <summary>
/// Luật nút thao tác kế hoạch (29–30/11/2026): chỉ hủy kế hoạch Nháp (người lập / người duyệt); Chờ duyệt chỉ Từ chối; Bị từ chối là kết thúc;
/// kế hoạch đã duyệt không điều chỉnh / không hủy nữa; đã lập lệnh đủ thì không đóng tay mà tự đóng khi mọi lệnh hoàn thành.
/// </summary>
public class PlanActionRulesTests
{
    private const int Staff = 5;
    private const int Manager = 2;

    private static TrxProductionPlan Plan(string status, int createdBy = Staff) => new() { Status = status, CreatedBy = createdBy };
    private static PlanUserContext StaffUser => new(Staff, CanPlan: true, CanApprove: false, CanCreateOrders: false);
    private static PlanUserContext ManagerUser => new(Manager, CanPlan: true, CanApprove: true, CanCreateOrders: true);

    private static PlanUserContext OtherStaff => new(9, CanPlan: true, CanApprove: false, CanCreateOrders: false);

    [Fact(DisplayName = "PlanRules/01 – Nháp: người lập và người duyệt hủy được, nhân viên khác không; Chờ duyệt / Bị từ chối: không ai hủy")]
    public void Cancel_DraftOnly()
    {
        var draft = Plan(ProductionPlanStatus.Draft);
        Assert.Null(ProductionPlanPermissions.CheckCancel(draft, StaffUser, hasActiveOrders: false));
        Assert.Null(ProductionPlanPermissions.CheckCancel(draft, ManagerUser, hasActiveOrders: false));
        Assert.NotNull(ProductionPlanPermissions.CheckCancel(draft, OtherStaff, hasActiveOrders: false));

        Assert.Equal(ProductionPlanMessages.PendingNoCancel,
            ProductionPlanPermissions.CheckCancel(Plan(ProductionPlanStatus.PendingApproval), StaffUser, hasActiveOrders: false));
        Assert.Equal(ProductionPlanMessages.PendingNoCancel,
            ProductionPlanPermissions.CheckCancel(Plan(ProductionPlanStatus.PendingApproval), ManagerUser, hasActiveOrders: false));
        Assert.Equal(ProductionPlanMessages.RejectedFinal,
            ProductionPlanPermissions.CheckCancel(Plan(ProductionPlanStatus.Rejected, Manager), ManagerUser, hasActiveOrders: false));
    }

    [Fact(DisplayName = "PlanRules/07 – Bị từ chối là kết thúc: không sửa, không gửi duyệt, không duyệt (kể cả người lập / người duyệt)")]
    public void Rejected_IsFinal()
    {
        var rejected = Plan(ProductionPlanStatus.Rejected, Manager);
        Assert.Equal(ProductionPlanMessages.RejectedFinal, ProductionPlanPermissions.CheckEdit(rejected, ManagerUser));
        Assert.Equal(ProductionPlanMessages.RejectedFinal, ProductionPlanPermissions.CheckSubmit(rejected, ManagerUser));
        Assert.NotNull(ProductionPlanPermissions.CheckApproveOrReject(rejected, ManagerUser));
        Assert.NotNull(ProductionPlanPermissions.CheckEdit(Plan(ProductionPlanStatus.Rejected), StaffUser));
    }

    [Theory(DisplayName = "PlanRules/04 – kế hoạch đã duyệt (có hay chưa có lệnh): không ai hủy được, dùng Đóng kế hoạch")]
    [InlineData(false)]
    [InlineData(true)]
    public void Cancel_Approved_Blocked(bool hasActiveOrders)
    {
        Assert.Equal(ProductionPlanMessages.ApprovedNoCancel,
            ProductionPlanPermissions.CheckCancel(Plan(ProductionPlanStatus.Approved), ManagerUser, hasActiveOrders));
        Assert.Equal(ProductionPlanMessages.ApprovedNoCancel,
            ProductionPlanPermissions.CheckCancel(Plan(ProductionPlanStatus.Approved, Manager), ManagerUser, hasActiveOrders));
    }

    private static async Task<string> CloseOrderThenPlanStatus(decimal orderQty)
    {
        var db = TestStockFlowDbContext.Create();
        TestData.SeedMasterData(db);
        ProductionData.SeedProducts(db);
        var bomId = ProductionData.AddBom(db, ProductionData.Fg01, "V1", active: true);
        var today = DateOnly.FromDateTime(DateTime.Today);
        var planId = ProductionData.AddPlan(db, "KH-AUTO", ProductionPlanStatus.Approved, ProductionData.Fg01, today, today.AddDays(5));
        var (orderId, _, _) = ProductionData.AddOrder(db, "LSX-A", ProductionOrderStatus.InProgress, bomId, planned: orderQty, planId: planId);

        var user = CurrentUser.WithWarehouses(TestData.UserId, TestData.K001);
        var r = await new CloseProductionOrderCommandHandler(db, user.Object)
            .Handle(new CloseProductionOrderCommand(orderId, new CloseProductionOrderRequest("Không sản xuất tiếp")), CancellationToken.None);
        Assert.True(r.IsSuccess, r.Error);
        return (await db.TrxProductionPlans.AsNoTracking().SingleAsync(p => p.ProductionPlanId == planId)).Status;
    }

    [Fact(DisplayName = "PlanRules/05 – lập lệnh đủ 100, lệnh cuối kết thúc → kế hoạch tự chuyển Đã đóng")]
    public async Task AutoClose_WhenFullyOrderedAndAllOrdersCompleted() =>
        Assert.Equal(ProductionPlanStatus.Closed, await CloseOrderThenPlanStatus(100));

    [Fact(DisplayName = "PlanRules/06 – mới lập lệnh 40/100, lệnh kết thúc → kế hoạch vẫn Đã duyệt (còn phần chưa lập lệnh)")]
    public async Task NoAutoClose_WhenRemaining() =>
        Assert.Equal(ProductionPlanStatus.Approved, await CloseOrderThenPlanStatus(40));

    [Fact(DisplayName = "PlanRules/02 – kế hoạch đã duyệt: không điều chỉnh; chờ duyệt người duyệt vẫn điều chỉnh được")]
    public void Edit_ApprovedBlocked_PendingAllowedForApprover()
    {
        Assert.Equal(ProductionPlanMessages.ApprovedNoEdit,
            ProductionPlanPermissions.CheckEdit(Plan(ProductionPlanStatus.Approved), ManagerUser));
        Assert.Null(ProductionPlanPermissions.CheckEdit(Plan(ProductionPlanStatus.PendingApproval), ManagerUser));
        Assert.NotNull(ProductionPlanPermissions.CheckEdit(Plan(ProductionPlanStatus.PendingApproval), StaffUser));
    }

    [Fact(DisplayName = "PlanRules/03 – đóng kế hoạch: còn phần chưa lập lệnh thì được, đã lập lệnh đủ thì không")]
    public void Close_OnlyWhenRemaining()
    {
        var plan = Plan(ProductionPlanStatus.Approved);
        Assert.Null(ProductionPlanPermissions.CheckClose(plan, ManagerUser, anyRemaining: true));
        Assert.Equal(ProductionPlanMessages.FullyOrderedNoClose, ProductionPlanPermissions.CheckClose(plan, ManagerUser, anyRemaining: false));
        Assert.NotNull(ProductionPlanPermissions.CheckClose(plan, StaffUser, anyRemaining: true));
    }
}
