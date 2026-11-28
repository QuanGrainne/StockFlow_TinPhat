using StockFlow.Application.Common;
using StockFlow.Application.Features.Reports.Queries;
using Xunit;

namespace StockFlow.UnitTests.Reports;

/// <summary>
/// UC-86 – Mốc số ngày nợ lấy từ sổ công nợ (GetDebtReportQueryHandler.LedgerDebtSince), dùng khi khách còn nợ
/// nhưng không có hóa đơn còn nợ (VD nợ do điều chỉnh công nợ).
/// </summary>
public class DebtAgingLedgerTests
{
    private const string Function = "LedgerDebtSince";

    private static DebtMovement Move(int day, decimal amount, int seq) =>
        new(1, $"M{seq}", new DateTime(2026, 11, day, 10, 0, 0), "ADJUST", "Điều chỉnh", null, amount, 1, seq);

    /// <summary>Sổ của "test 15": điều chỉnh −200.000 (21/11) → trả tiền khách +200.000 (21/11) → điều chỉnh +200.000 (23/11).</summary>
    private static readonly DebtMovement[] Test15 = { Move(21, -200_000, 1), Move(21, 200_000, 2), Move(23, 200_000, 3) };

    [Fact(DisplayName = "LedgerDebtSince/UTCID01 – nợ do điều chỉnh: mốc là lần số dư chuyển từ ≤ 0 sang > 0 gần nhất")]
    [Trait("Function", Function)][Trait("UTCID", "LedgerDebtSince/UTCID01")][Trait("Type", "N")]
    public void UTCID01_FirstDebt_FromAdjustment()
    {
        Assert.Equal(new DateTime(2026, 11, 23, 10, 0, 0), GetDebtReportQueryHandler.LedgerDebtSince(Test15, fromFirstDebt: true));
    }

    [Fact(DisplayName = "LedgerDebtSince/UTCID02 – trả hết nợ rồi nợ lại: mốc tính lại từ lần nợ mới")]
    [Trait("Function", Function)][Trait("UTCID", "LedgerDebtSince/UTCID02")][Trait("Type", "N")]
    public void UTCID02_PaidOffThenDebtAgain_ResetsStart()
    {
        var moves = new[] { Move(1, 500_000, 1), Move(5, -500_000, 2), Move(10, 300_000, 3), Move(12, 100_000, 4) };
        Assert.Equal(new DateTime(2026, 11, 10, 10, 0, 0), GetDebtReportQueryHandler.LedgerDebtSince(moves, fromFirstDebt: true));
    }

    [Fact(DisplayName = "LedgerDebtSince/UTCID03 – theo giao dịch cuối: mốc là giao dịch gần nhất; hết nợ thì không có mốc")]
    [Trait("Function", Function)][Trait("UTCID", "LedgerDebtSince/UTCID03")][Trait("Type", "B")]
    public void UTCID03_LastTransaction_And_NoDebt()
    {
        Assert.Equal(new DateTime(2026, 11, 23, 10, 0, 0), GetDebtReportQueryHandler.LedgerDebtSince(Test15, fromFirstDebt: false));
        var paidOff = new[] { Move(1, 500_000, 1), Move(5, -500_000, 2) };
        Assert.Null(GetDebtReportQueryHandler.LedgerDebtSince(paidOff, fromFirstDebt: true));
    }
}
