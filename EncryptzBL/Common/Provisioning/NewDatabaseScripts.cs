using EncryptzBL.Common.Platform;

namespace EncryptzBL.Common.Provisioning
{
    /// <summary>A script a new tenant database is built with, after the base script.</summary>
    public sealed record NewDatabaseScript(string Key, string Checksum, IReadOnlyList<string> Batches);

    /// <summary>
    /// Which scripts a new tenant database gets after New_Tenant_Database.sql, in number order:
    /// the shipped files 10 to 54 always (the base every tenant has, and the schema history the later
    /// ones need), and above that only what is published in the platform console, shipped or written
    /// there. A draft or a retired script is left out; DB maintenance brings a draft once it is
    /// published. With nothing published (scripts not imported yet, or the list could not be read)
    /// every shipped file runs, so a tenant is never built short of what the API needs.
    /// </summary>
    public static class NewDatabaseScripts
    {
        private static readonly int BaseThrough = DbScriptRules.NumberOf(DbScriptRules.HistoryScriptKey);

        public static IReadOnlyList<NewDatabaseScript> For(IReadOnlyList<TenantFollowUp> files, IReadOnlyList<RegistryScript> published)
        {
            var publishedKeys = published.Select(p => p.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var scripts = files
                .Where(f => published.Count == 0 || Number(f.Key) <= BaseThrough || publishedKeys.Contains(f.Key))
                .Select(f => new NewDatabaseScript(f.Key, f.Checksum, f.Batches))
                .ToList();

            // without a schema history nothing from the console can be recorded: it is left to the runner
            var shipped = files.Select(f => f.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (shipped.Contains(DbScriptRules.HistoryScriptKey) || publishedKeys.Contains(DbScriptRules.HistoryScriptKey))
                scripts.AddRange(published.Where(p => !shipped.Contains(p.Key))
                    .Select(p => new NewDatabaseScript(p.Key, p.Checksum, SqlBatchSplitter.Split(p.Body))));

            return scripts.OrderBy(s => Number(s.Key)).ToList();   // a stable sort: equal numbers keep their order
        }

        private static int Number(string key)
            => int.TryParse(string.Concat(key.TakeWhile(char.IsAsciiDigit)), out var n) ? n : int.MaxValue;
    }
}
