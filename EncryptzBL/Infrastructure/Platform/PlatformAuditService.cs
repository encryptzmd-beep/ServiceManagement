using System.Text.Json;
using System.Text.Json.Nodes;
using EncryptzBL.Common;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Writes a row of dbo.PlatformAuditLog for a change made in the platform console. The row is
    /// append-only (a trigger refuses updates and deletes). Secrets never reach it: see <see cref="Redact"/>.
    /// </summary>
    public interface IPlatformAuditService
    {
        /// <summary>
        /// Records a change that has already been saved. A failure is logged and swallowed, so a
        /// saved change is never reported as failed because its audit row could not be written.
        /// </summary>
        Task Write(PlatformCaller caller, string action, string? entityType, string? entityId, int? companyId, object? after);
    }

    public class PlatformAuditService : BaseRepository, IPlatformAuditService
    {
        private readonly ILogger<PlatformAuditService> _logger;

        public PlatformAuditService(MainDbHelper db, ILogger<PlatformAuditService> logger) : base(db)
        {
            _logger = logger;
        }

        public async Task Write(PlatformCaller caller, string action, string? entityType, string? entityId, int? companyId, object? after)
        {
            try
            {
                await ExecuteAsync("sp_PlatformAudit_Write", new[]
                {
                    SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId > 0 ? caller.PlatformUserId : null),
                    SqlParameterHelper.Input("@Action", action),
                    SqlParameterHelper.Input("@EntityType", entityType),
                    SqlParameterHelper.Input("@EntityId", entityId),
                    SqlParameterHelper.Input("@CompanyId", companyId is > 0 ? companyId : null),
                    SqlParameterHelper.Input("@AfterJson", Redact(after)),
                    SqlParameterHelper.Input("@Ip", Trim(caller.Ip, 45))
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Audit row {Action} of platform user {PlatformUserId} could not be written", action, caller.PlatformUserId);
            }
        }

        /// <summary>Field names whose values are never stored, at any depth (compared without case).</summary>
        private static readonly string[] SecretWords = { "password", "secret", "token", "connectionstring", "apikey", "key" };

        /// <summary>
        /// The value as JSON with every secret-looking field replaced by "***", and files and long
        /// texts left out. Null for null. Field names are matched by word: "DbPassword", "SmtpPassword",
        /// "ApiKey". A setting's value is hidden when its key looks secret ({ "settingKey": "SmtpPassword",
        /// "settingValue": "..." }).
        /// </summary>
        public static string? Redact(object? value)
        {
            if (value == null)
                return null;

            JsonNode? node;
            try
            {
                node = JsonSerializer.SerializeToNode(value, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            }
            catch (Exception)
            {
                return null;
            }

            Clean(node);
            var json = node?.ToJsonString() ?? "null";
            return json.Length > 8000 ? json.Substring(0, 8000) : json;
        }

        private static void Clean(JsonNode? node)
        {
            switch (node)
            {
                case JsonObject obj:
                    // a key/value pair whose key names a secret ("settingKey": "SmtpPassword")
                    var namedKey = obj.FirstOrDefault(p => p.Key.Equals("settingKey", StringComparison.OrdinalIgnoreCase)).Value?.ToString();
                    var hideValue = namedKey != null && IsSecret(namedKey);

                    foreach (var name in obj.Select(p => p.Key).ToList())
                    {
                        var child = obj[name];
                        if (IsSecret(name) && !IsHarmlessKey(name))
                            obj[name] = child == null ? null : "***";
                        else if (hideValue && name.Equals("settingValue", StringComparison.OrdinalIgnoreCase))
                            obj[name] = "***";
                        else if (child is JsonValue v && v.TryGetValue<string>(out var s) && s.Length > 500)
                            obj[name] = s.Substring(0, 500) + "…";
                        else
                            Clean(child);
                    }
                    break;

                case JsonArray arr:
                    foreach (var item in arr)
                        Clean(item);
                    break;
            }
        }

        /// <summary>Ids and keys that only name a thing: the module key, the project key, the setting key.</summary>
        private static bool IsHarmlessKey(string name)
            => name.Equals("settingKey", StringComparison.OrdinalIgnoreCase)
               || name.Equals("moduleKey", StringComparison.OrdinalIgnoreCase)
               || name.Equals("projectKey", StringComparison.OrdinalIgnoreCase)
               || name.Equals("menuKey", StringComparison.OrdinalIgnoreCase)
               || name.Equals("candidateKey", StringComparison.OrdinalIgnoreCase)
               || name.Equals("hasPassword", StringComparison.OrdinalIgnoreCase);

        public static bool IsSecret(string name)
        {
            var n = name.Replace("_", "").Replace("-", "").ToLowerInvariant();
            return SecretWords.Any(w => n.Contains(w));
        }

        private static string? Trim(string? s, int max)
            => string.IsNullOrEmpty(s) ? null : (s.Length > max ? s.Substring(0, max) : s);
    }
}
