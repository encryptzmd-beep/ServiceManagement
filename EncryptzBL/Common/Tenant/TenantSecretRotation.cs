using System.Data;
using EncryptzBL.Common.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common.Tenant
{
    /// <summary>One encrypted password stored in the main database (MainDB script 45).</summary>
    public sealed record StoredSecret(string Source, string RowKey, string Value);

    public interface ITenantSecretStore
    {
        Task<IReadOnlyList<StoredSecret>> ListAsync();

        /// <summary>Writes the new value only if the row still holds the old one.</summary>
        Task<bool> ReplaceAsync(StoredSecret secret, string newValue);
    }

    /// <summary>sp_TenantSecrets_List / sp_TenantSecrets_Replace (MainDB 45_Tenant_Secret_Rotation.sql).</summary>
    public sealed class TenantSecretStore : BaseRepository, ITenantSecretStore
    {
        public TenantSecretStore(MainDbHelper db) : base(db) { }

        public async Task<IReadOnlyList<StoredSecret>> ListAsync()
        {
            var dt = await GetDataTableAsync("sp_TenantSecrets_List");
            return dt.Rows.Cast<DataRow>()
                .Select(r => new StoredSecret(r["Source"]?.ToString() ?? "", r["RowKey"]?.ToString() ?? "", r["Value"]?.ToString() ?? ""))
                .ToList();
        }

        public async Task<bool> ReplaceAsync(StoredSecret secret, string newValue)
        {
            var dt = await GetDataTableAsync("sp_TenantSecrets_Replace", new[]
            {
                SqlParameterHelper.Input("@Source", secret.Source),
                SqlParameterHelper.Input("@RowKey", secret.RowKey),
                SqlParameterHelper.Input("@OldValue", secret.Value),
                SqlParameterHelper.Input("@NewValue", newValue)
            });
            return dt.Rows.Count > 0 && dt.Rows[0]["Replaced"] is bool replaced && replaced;
        }
    }

    public sealed record SecretRotationResult(int Total, int Rewritten, int AlreadyCurrent, int Unreadable, int ChangedMeanwhile)
    {
        /// <summary>Every stored password is on the current key: the previous keys can be removed.</summary>
        public bool Complete => Rewritten + AlreadyCurrent == Total;
    }

    /// <summary>
    /// Writes every stored password again with the current Tenant:SecretKey. Reading a value never
    /// changes it, so running twice changes nothing more. A value that cannot be read is left as it
    /// is and only counted; the log names its source and row, never the value.
    /// </summary>
    public static class TenantSecretRotator
    {
        /// <summary>Runs only while Tenant:PreviousSecretKeys is set.</summary>
        public static bool IsRotating(IConfiguration config)
            => ConfigList.Read(config, AesTenantSecretProtector.PreviousKeysPath).Count > 0;

        public static async Task<SecretRotationResult> RunAsync(ITenantSecretStore store, ITenantSecretProtector protector, ILogger logger)
        {
            var secrets = await store.ListAsync();
            int rewritten = 0, current = 0, unreadable = 0, changed = 0;

            foreach (var secret in secrets)
            {
                if (protector.IsCurrent(secret.Value))
                {
                    current++;
                    continue;
                }

                string plain;
                try
                {
                    plain = protector.Unprotect(secret.Value);
                }
                catch (Exception ex)
                {
                    unreadable++;
                    logger.LogWarning("Key rotation: the stored password of {Source} {RowKey} could not be read ({Error}); it was left as it is.",
                        secret.Source, secret.RowKey, ex.GetType().Name);
                    continue;
                }

                if (await store.ReplaceAsync(secret, protector.Protect(plain)))
                    rewritten++;
                else
                    changed++;   // saved again meanwhile: the next round looks at it again
            }

            var result = new SecretRotationResult(secrets.Count, rewritten, current, unreadable, changed);
            logger.LogInformation(
                "Key rotation: {Total} stored passwords, {Rewritten} written with the new key, {Current} already on it, {Unreadable} unreadable, {Changed} changed meanwhile.{Done}",
                result.Total, result.Rewritten, result.AlreadyCurrent, result.Unreadable, result.ChangedMeanwhile,
                result.Complete ? " Done: Tenant:PreviousSecretKeys can now be removed." : "");
            return result;
        }
    }
}
