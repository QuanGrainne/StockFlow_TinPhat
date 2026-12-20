using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using StockFlow.Application.Features.Disposals.DTOs;
using StockFlow.Application.Features.Orders.DTOs;
using StockFlow.Application.Features.Production.DTOs;
using StockFlow.Application.Features.Products.Commands;

namespace StockFlow.API;

// Apply to incoming JSON including nested line items. Keep null distinct from
// an empty string: partial updates use null to mean "leave unchanged".
internal sealed class NoteInput(string label, int limit) : JsonConverter<string>
{
    public static void Configure(JsonTypeInfo info)
    {
        var type = info.Type;
        if (info.Kind != JsonTypeInfoKind.Object ||
            type.Namespace?.StartsWith("StockFlow.", StringComparison.Ordinal) != true ||
            !(type.Name.EndsWith("Request", StringComparison.Ordinal) ||
              type.Name.EndsWith("Input", StringComparison.Ordinal) ||
              type == typeof(UpdateOrderDto) || type == typeof(ApproveProductionOrderLine)))
            return;

        foreach (var property in info.Properties)
        {
            if (property.PropertyType != typeof(string) || property.AttributeProvider is not PropertyInfo member)
                continue;

            var rule = member.Name switch
            {
                "Description" when type == typeof(CreateCategoryRequest) || type == typeof(UpdateCategoryRequest)
                    => new NoteInput("Ghi chú nhóm hàng", 255),
                "Description" when type == typeof(SaveBomRequest) => new NoteInput("Ghi chú kỹ thuật", 500),
                "Notes" when type == typeof(ApproveProductionOrderRequest) => new NoteInput("Ghi chú phiếu nhập", 400),
                "Notes" or "Note" or "ReceiveNotes" or "ReviewNote" => new NoteInput("Ghi chú", 500),
                "Reason" when type == typeof(ProductionPlanReasonRequest) => new NoteInput("Lý do", 200),
                "Reason" when type == typeof(DisposalItemRequest) => new NoteInput("Lý do từng dòng", 255),
                "Reason" when type == typeof(CloseProductionOrderRequest) || type == typeof(AdjustMaterialNormRequest)
                    => new NoteInput("Lý do", 300),
                "FinishReason" => new NoteInput("Lý do kết thúc lệnh", 300),
                "Reason" or "DefectReason" => new NoteInput("Lý do", 500),
                _ => null
            };
            if (rule != null) property.CustomConverter = rule;
        }
    }

    public override string Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var value = reader.GetString()!.ReplaceLineEndings("\n").Trim();
        if (value.Length > limit)
            throw new JsonException($"{label} không được vượt quá {limit} ký tự.");
        return value;
    }

    public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options)
        => writer.WriteStringValue(value);
}
