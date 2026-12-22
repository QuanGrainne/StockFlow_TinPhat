using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.PriceBooks.Services;

internal static class LinkedPrices
{
    // Caller saves the source and all linked prices together.
    public static async Task<string?> PropagateAsync(IStockFlowDbContext db, int? sourceId, bool standard,
        Dictionary<int, decimal> prices, CancellationToken ct)
    {
        if (prices.Count == 0) return null;
        var books = await db.MstPriceBooks.Where(b => b.IsActive && !b.IsDefault &&
            (b.FormulaBaseType == "STANDARD" || b.FormulaBaseType == "PRICE_BOOK")).ToListAsync(ct);
        var pending = new Queue<(int? Id, bool Standard, Dictionary<int, decimal> Prices)>();
        pending.Enqueue((sourceId, standard, prices));
        var visited = new HashSet<int>();
        if (sourceId.HasValue) visited.Add(sourceId.Value);
        var productIds = prices.Keys.ToArray();
        while (pending.TryDequeue(out var source))
        {
            foreach (var book in books.Where(b => b.FormulaBaseType == "STANDARD"
                ? source.Standard : source.Id.HasValue && b.FormulaBasePriceBookId == source.Id))
            {
                if (!visited.Add(book.PriceBookId)) return "Công thức bảng giá có vòng lặp.";
                var items = await db.DtlPriceBookItems
                    .Where(i => i.PriceBookId == book.PriceBookId && productIds.Contains(i.ProductId))
                    .ToDictionaryAsync(i => i.ProductId, ct);
                var updated = new Dictionary<int, decimal>();
                foreach (var (productId, price) in source.Prices)
                {
                    var value = PriceFormulaCalculator.CalculatePrice(price, book.FormulaOperator, book.FormulaValue, book.FormulaUnit);
                    var error = PriceBookFormulaRules.ValidateResultPrice(value, $"#{productId}", book.PriceBookName);
                    if (error != null) return error;
                    if (!items.TryGetValue(productId, out var item))
                    {
                        item = new DtlPriceBookItem { PriceBookId = book.PriceBookId, ProductId = productId };
                        db.DtlPriceBookItems.Add(item);
                    }
                    item.Price = value;
                    item.UpdatedAt = VietnamTime.Now;
                    updated.Add(productId, value);
                }
                book.UpdatedAt = VietnamTime.Now;
                pending.Enqueue((book.PriceBookId, false, updated));
            }
        }
        return null;
    }
}
