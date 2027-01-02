using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using StockFlow.Application.Common;
using StockFlow.Application.Common.Interfaces;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Products.Helpers;

// Products and their conversion units share the SP number series.
internal sealed class ProductCodes
{
    private readonly Dictionary<string, int> owners = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, HashSet<int>> barcodes = new(StringComparer.OrdinalIgnoreCase);
    private void ReserveBarcode(string? value, int id)
    {
        if (string.IsNullOrWhiteSpace(value)) return;
        if (!barcodes.TryGetValue(value.Trim(), out var ids)) barcodes[value.Trim()] = ids = new();
        ids.Add(id);
    }

    public string? ValidateConfig(string? json, string? barcode, int id = 0) =>
        ProductFormValidation.CheckConfig(json, barcode, value => barcodes.TryGetValue(value, out var ids) && ids.Any(owner => owner != id));

    private long sequence;
    private static readonly JsonNodeOptions Options = new() { PropertyNameCaseInsensitive = true };

    private void Reserve(string? code, int id)
    {
        if (string.IsNullOrWhiteSpace(code)) return;
        owners[code] = id;
        // Very long SP codes from old spreadsheet imports used timestamps.
        if (code.Length is >= 8 and <= 12 && code.StartsWith("SP", StringComparison.OrdinalIgnoreCase)
            && long.TryParse(code.AsSpan(2), out var n))
            sequence = Math.Max(sequence, n);
    }

    private string Next()
    {
        string code;
        do { code = $"SP{++sequence:D6}"; } while (owners.ContainsKey(code));
        return code;
    }

    public static async Task<ProductCodes> LoadAsync(IStockFlowDbContext context, CancellationToken ct)
    {
        var index = new ProductCodes();
        var products = await context.MstProducts.AsNoTracking()
            .Select(p => new { p.ProductId, p.ProductCode, p.Barcode, p.VariantsJson }).ToListAsync(ct);
        foreach (var p in products)
        {
            index.Reserve(p.ProductCode, p.ProductId);
            index.ReserveBarcode(p.Barcode, p.ProductId);
            if (string.IsNullOrWhiteSpace(p.VariantsJson)) continue;
            try
            {
                if (JsonNode.Parse(p.VariantsJson, Options) is JsonObject root && root["variants"] is JsonArray rows)
                    foreach (var row in rows.OfType<JsonObject>())
                    {
                        index.Reserve(row["Code"]?.ToString(), p.ProductId);
                        index.ReserveBarcode(row["Barcode"]?.ToString(), p.ProductId);
                    }
            }
            catch (JsonException) { /* Legacy rows may contain plain text. */ }
        }
        return index;
    }

    /// <param name="allowSystemCodes">Import KiotViet: nhận mã dạng SP + 6 số trong file (xem MasterCode.Validate).</param>
    public (string Code, string? Json, string? Error) Resolve(string? requested, string? json, MstProduct? original = null, bool allowSystemCodes = false)
    {
        var id = original?.ProductId ?? 0;
        var code = string.IsNullOrWhiteSpace(requested) ? original?.ProductCode ?? Next() : requested.ToUpperInvariant();
        if (!string.Equals(original?.ProductCode, code, StringComparison.OrdinalIgnoreCase)
            && MasterCode.Validate(requested, CodeKind.Product, allowSystemCodes) is { } error)
            return (code, json, error);
        if (owners.TryGetValue(code, out var owner) && (id == 0 || owner != id))
            return (code, json, $"Mã hàng hóa '{code}' đã tồn tại trong hệ thống.");

        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { code };
        if (!string.IsNullOrWhiteSpace(json))
        {
            const string invalid = "Dữ liệu đơn vị quy đổi không hợp lệ.";
            try
            {
                if (JsonNode.Parse(json, Options) is not JsonObject root) return (code, json, invalid);
                if (root["groupCode"]?.ToString() == "") root["groupCode"] = code;
                if (root["variants"] is { } node)
                {
                    if (node is not JsonArray rows) return (code, json, invalid);
                    bool baseFound = false;
                    foreach (var item in rows)
                    {
                        if (item is not JsonObject row) return (code, json, invalid);
                        var raw = row["Code"]?.ToString();
                        var isBase = !baseFound && (row["ConversionRate"]?.GetValue<decimal>() ?? 1m) == 1m;
                        if (isBase)
                        {
                            baseFound = true;
                            if (!string.IsNullOrWhiteSpace(raw) && !string.Equals(raw, code, StringComparison.OrdinalIgnoreCase)
                                && !string.Equals(raw, original?.ProductCode, StringComparison.OrdinalIgnoreCase))
                                return (code, json, "Mã đơn vị cơ bản phải trùng mã hàng chính.");
                            row["Code"] = code;
                            continue;
                        }
                        var child = string.IsNullOrWhiteSpace(raw) ? Next() : raw.ToUpperInvariant();
                        if (!used.Add(child)) return (code, json, $"Mã hàng '{child}' bị trùng trong bảng đơn vị.");
                        if (owners.TryGetValue(child, out var other))
                        {
                            if (id == 0 || other != id) return (code, json, $"Mã hàng '{child}' đã tồn tại.");
                        }
                        else if (MasterCode.Validate(raw, CodeKind.Product, allowSystemCodes) is { } message)
                            return (code, json, message);
                        row["Code"] = child;
                    }
                }
                json = root.ToJsonString();
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException or ArgumentException)
            {
                return (code, json, invalid);
            }
        }
        foreach (var value in used) Reserve(value, id);
        return (code, json, null);
    }
}
