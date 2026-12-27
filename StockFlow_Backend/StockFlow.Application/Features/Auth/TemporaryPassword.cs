using System.Security.Cryptography;

namespace StockFlow.Application.Features.Auth;

// The marker is stored outside the BCrypt string. Only the login flow can consume a temporary credential.
public static class TemporaryPassword
{
    public const string Marker = "TEMP:";
    public const string ChangeRequired = "Vui lòng đặt mật khẩu mới trước khi đăng nhập.";

    public static string Generate()
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
        string value;
        do
        {
            value = RandomNumberGenerator.GetString(alphabet, 18);
        } while (!value.Any(char.IsUpper) || !value.Any(char.IsLower) ||
                 !value.Any(char.IsDigit) || value.All(char.IsLetterOrDigit));
        return value;
    }
}
