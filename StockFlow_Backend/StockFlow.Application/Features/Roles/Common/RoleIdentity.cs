using System.Text.RegularExpressions;
using StockFlow.Domain.Entities;

namespace StockFlow.Application.Features.Roles.Common;

internal static class RoleIdentity
{
    public static string Name(string? value) => Regex.Replace(value?.Trim() ?? "", @"\s+", " ");
    public static string Description(string? description) =>
        Regex.Replace(description ?? "", @"^\[CODE:[^\]]+\]", "").Trim();

    public static string Code(string? name, string? description)
    {
        var tag = Regex.Match(description ?? "", @"^\[CODE:([^\]]+)\]");
        return PermissionConstants.ToRoleCode(tag.Success ? tag.Groups[1].Value.Trim() : name?.Trim() ?? "");
    }

    public static SecRole? Resolve(IEnumerable<SecRole> roles, string? input)
    {
        var key = input?.Trim() ?? "";
        if (key.Length == 0) return null;
        var number = key.StartsWith("ROLE-", StringComparison.OrdinalIgnoreCase) ? key[5..] : key;
        if (int.TryParse(number, out var id)) return roles.FirstOrDefault(r => r.RoleId == id);
        var code = PermissionConstants.ToRoleCode(key);
        var matches = roles.Where(r => Code(r.RoleName, r.Description) == code).Take(2).ToList();
        return matches.Count == 1 ? matches[0] : null;
    }

    public static bool NameTaken(IEnumerable<SecRole> roles, string name, int? except = null)
    {
        var code = PermissionConstants.ToRoleCode(name);
        return roles.Any(r => r.RoleId != except &&
            (Name(r.RoleName).Equals(name, StringComparison.OrdinalIgnoreCase) ||
             Name(PermissionConstants.ToRoleDisplayName(r.RoleName ?? "")).Equals(name, StringComparison.OrdinalIgnoreCase) ||
             PermissionConstants.ToRoleCode(Name(r.RoleName)) == code ||
             Code(r.RoleName, r.Description) == code));
    }
}
