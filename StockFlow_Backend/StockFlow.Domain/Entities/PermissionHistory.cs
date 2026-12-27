namespace StockFlow.Domain.Entities;

public sealed class PermissionHistory
{
    public long Id { get; set; }
    public DateTime OccurredAt { get; set; }
    public int ActorId { get; set; }
    public string Actor { get; set; } = "";
    public string Action { get; set; } = "";
    public string Target { get; set; } = "";
    public string Details { get; set; } = "";
}
