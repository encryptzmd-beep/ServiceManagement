using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;

namespace EncryptzBL.Common.Security
{
    /// <summary>
    /// The keys of the company / customer tokens. New tokens are always signed with Jwt:Key.
    /// Tokens signed with a key listed in Jwt:PreviousKeys are still accepted, so Jwt:Key can be
    /// replaced (rotated) without signing anybody out: move the old key into Jwt:PreviousKeys,
    /// set a new Jwt:Key, and remove the old key once the longest token has expired (7 days).
    /// </summary>
    public static class TenantJwtKeys
    {
        public const string KeyPath = "Jwt:Key";
        public const string PreviousKeysPath = "Jwt:PreviousKeys";

        /// <summary>The signing key text; throws a clear error when it is not configured.</summary>
        public static string CurrentKeyText(IConfiguration config)
        {
            var key = config[KeyPath];
            if (string.IsNullOrWhiteSpace(key))
                throw new InvalidOperationException(
                    "Jwt:Key is not configured. Set it in user-secrets (development) or as the environment variable Jwt__Key (server).");
            return key;
        }

        /// <summary>The key new tokens are signed with.</summary>
        public static SymmetricSecurityKey SigningKey(IConfiguration config)
            => new(Encoding.UTF8.GetBytes(CurrentKeyText(config)));

        /// <summary>Jwt:Key first, then every key of Jwt:PreviousKeys (duplicates and blanks left out).</summary>
        public static IReadOnlyList<string> AllKeyTexts(IConfiguration config)
        {
            var keys = new List<string> { CurrentKeyText(config) };
            foreach (var previous in ConfigList.Read(config, PreviousKeysPath))
                if (!keys.Contains(previous))
                    keys.Add(previous);
            return keys;
        }

        /// <summary>Every key a token may be signed with.</summary>
        public static IReadOnlyList<SecurityKey> ValidationKeys(IConfiguration config)
            => AllKeyTexts(config).Select(k => (SecurityKey)new SymmetricSecurityKey(Encoding.UTF8.GetBytes(k))).ToList();
    }

    /// <summary>
    /// A list setting that may be written as a JSON array ("Keys": ["a", "b"]), as environment
    /// variables (Keys__0, Keys__1) or as one text separated by ';' (handy in one variable).
    /// </summary>
    public static class ConfigList
    {
        public static IReadOnlyList<string> Read(IConfiguration config, string path)
        {
            var values = new List<string>();

            var section = config.GetSection(path);
            if (!string.IsNullOrWhiteSpace(section.Value))
                values.AddRange(section.Value.Split(';'));
            values.AddRange(section.GetChildren().Select(c => c.Value ?? ""));

            return values.Select(v => v.Trim()).Where(v => v.Length > 0).Distinct().ToList();
        }
    }
}
