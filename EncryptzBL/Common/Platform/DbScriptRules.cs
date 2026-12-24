using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// Company database scripts (SaaS plan, Phase 5, MainDB 49 and ProjectDB 54): keys, numbers,
    /// checksums and the checks of a script's text before it is saved. A script's key is its file
    /// name without .sql (54_Schema_History); its number is the part before the first underscore
    /// and gives the order scripts run in. Each check returns null when fine, else the message.
    /// </summary>
    public static partial class DbScriptRules
    {
        /// <summary>The files up to this number ran on every company database before there was a history: they are imported as published.</summary>
        public const int BaselineThrough = 53;

        /// <summary>The script that creates dbo.SchemaHistory: the only one that may run on a database without a history.</summary>
        public const string HistoryScriptKey = "54_Schema_History";

        public const int MaxBodyLength = 1_000_000;
        public static readonly string[] RunModes = { "Test", "Selected", "AllPending" };

        [GeneratedRegex(@"^(?<number>[0-9]{2,4})_[A-Za-z0-9_]{1,90}$")] private static partial Regex KeyPattern();
        [GeneratedRegex(@"^(?<number>[0-9]{2,3})_[A-Za-z0-9_]+\.sql$", RegexOptions.IgnoreCase)] private static partial Regex FilePattern();
        [GeneratedRegex(@"CREATE\s+TABLE\s+(\[?dbo\]?\s*\.\s*)?\[?SchemaHistory\]?", RegexOptions.IgnoreCase)] private static partial Regex CreatesHistory();

        /// <summary>The text a checksum is taken of: no byte order mark, line feeds only, no blanks at the end.</summary>
        public static string Normalize(string? body)
            => (body ?? "").TrimStart('﻿').Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd();

        /// <summary>SHA-256 of the normalized text, 64 lowercase hex characters. The same text gives the same checksum wherever it is read.</summary>
        public static string Checksum(string? body)
            => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Normalize(body)))).ToLowerInvariant();

        public static bool IsKey(string? key) => key != null && KeyPattern().IsMatch(key);

        /// <summary>The number of a key (54 for 54_Schema_History), or 0.</summary>
        public static int NumberOf(string? key)
        {
            var m = KeyPattern().Match(key ?? "");
            return m.Success ? int.Parse(m.Groups["number"].Value) : 0;
        }

        /// <summary>The key of a shipped file (10_Branch_Access.sql gives 10_Branch_Access), or null for a file that is not a company script.</summary>
        public static string? KeyOfFile(string fileName)
        {
            var m = FilePattern().Match(fileName ?? "");
            if (!m.Success || int.Parse(m.Groups["number"].Value) < 10) return null;
            return fileName![..^4];
        }

        /// <summary>A key for a script written in the console: the number, then the title in letters and digits.</summary>
        public static string MakeKey(int number, string? title) => $"{number:00}_{Slug(title)}";

        /// <summary>The name part of a console key: the title in letters and digits (Customer_Notes_On_Ticket), at most 60 characters.</summary>
        public static string Slug(string? title)
        {
            var words = Regex.Matches(title ?? "", "[A-Za-z0-9]+").Select(m => char.ToUpperInvariant(m.Value[0]) + m.Value[1..]);
            var slug = string.Join("_", words);
            if (slug.Length == 0) slug = "Script";
            if (slug.Length > 60) slug = slug[..60].TrimEnd('_');
            return slug;
        }

        /// <summary>
        /// A draft written in the console has no number yet (MainDB 80): its run order is a place-holder
        /// below zero until it is published, when it gets the next free number.
        /// </summary>
        public static bool HasNumber(int runOrder) => runOrder > 0;

        /// <summary>
        /// The number a console draft gets when it is published: one more than every published or
        /// shipped number, and at least 10. (The database takes the same under its lock.)
        /// </summary>
        public static int NextNumber(IEnumerable<int> registryNumbers, IEnumerable<int> shippedNumbers)
            => Math.Max(10, Math.Max(registryNumbers.Where(HasNumber).DefaultIfEmpty(0).Max(), shippedNumbers.DefaultIfEmpty(0).Max()) + 1);

        /// <summary>
        /// A database without the published key that ran the draft (under its draft key) with the same
        /// text has the script: it is not run again there.
        /// </summary>
        public static bool RanAsDraft(bool hasDraftRow, string? draftRowChecksum, string checksum)
            => hasDraftRow && string.Equals(draftRowChecksum, checksum, StringComparison.OrdinalIgnoreCase);

        /// <summary>The title of a shipped file: the text after "·" on the first lines of its header, else its key in words.</summary>
        public static string TitleOf(string key, string text)
        {
            foreach (var line in Normalize(text).Split('\n').Take(6))
            {
                var dot = line.IndexOf('·');
                if (dot >= 0 && line.Length > dot + 1)
                {
                    var title = line[(dot + 1)..].Trim();
                    if (title.Length > 0) return title.Length > 200 ? title[..200] : title;
                }
            }
            var words = key.Contains('_') ? key[(key.IndexOf('_') + 1)..] : key;
            return words.Replace('_', ' ');
        }

        /// <summary>The first comment block of a shipped file (its description), up to 2,000 characters.</summary>
        public static string DescriptionOf(string text)
        {
            var t = Normalize(text);
            var start = t.IndexOf("/*", StringComparison.Ordinal);
            var end = start < 0 ? -1 : t.IndexOf("*/", start + 2, StringComparison.Ordinal);
            if (start < 0 || end < 0) return "";
            var lines = t[(start + 2)..end].Split('\n')
                .Select(l => l.TrimEnd())
                .Where(l => !Regex.IsMatch(l, @"^\s*[=\-]{10,}\s*$"));
            var block = string.Join("\n", lines).Trim('\n', ' ');
            return block.Length > 2000 ? block[..2000] : block;
        }

        public static bool CreatesHistoryTable(string body) => CreatesHistory().IsMatch(StripCommentsAndStrings(body));

        // ── the checks of a script's text ─────────────────────────────────

        private static readonly (Regex Pattern, string Message)[] Forbidden =
        {
            (new Regex(@"\bUSE\s+[\[\w]", RegexOptions.IgnoreCase), "USE is not allowed: the runner chooses the database."),
            (new Regex(@"\b(CREATE|ALTER|DROP)\s+DATABASE\b", RegexOptions.IgnoreCase), "CREATE, ALTER or DROP DATABASE is not allowed."),
            (new Regex(@"\bxp_cmdshell\b", RegexOptions.IgnoreCase), "xp_cmdshell is not allowed."),
            (new Regex(@"\b(OPENROWSET|OPENDATASOURCE|OPENQUERY)\b", RegexOptions.IgnoreCase), "OPENROWSET, OPENDATASOURCE and OPENQUERY are not allowed."),
            (new Regex(@"\b(sp_configure|RECONFIGURE|SHUTDOWN)\b", RegexOptions.IgnoreCase), "Server settings (sp_configure, RECONFIGURE, SHUTDOWN) are not allowed."),
            (new Regex(@"\b(BACKUP|RESTORE)\s+(DATABASE|LOG)\b", RegexOptions.IgnoreCase), "BACKUP and RESTORE are not allowed."),
            (new Regex(@"\b(CREATE|ALTER|DROP)\s+(LOGIN|SERVER\s+ROLE|CREDENTIAL|ENDPOINT)\b|\bALTER\s+SERVER\b|\bsp_addsrvrolemember\b|\bsp_addlinkedserver\b", RegexOptions.IgnoreCase),
                "Server-level objects (logins, server roles, linked servers) are not allowed."),
            (new Regex(@"\bEXEC(UTE)?\s*\([^)]*\)\s*AT\b", RegexOptions.IgnoreCase), "EXEC ... AT (a linked server) is not allowed."),
        };

        // name.name.name or name..name: the first part names another database (OtherDb.dbo.Table)
        private static readonly Regex MultiPart = new(
            @"(?<![\w\]\.@#$])(?<db>\[[^\]]+\]|[A-Za-z_][\w$#@]*)\s*\.\s*(?<schema>\[[^\]]*\]|[A-Za-z_][\w$#@]*)?\s*\.\s*(?<name>\[[^\]]+\]|[A-Za-z_#][\w$#@]*)",
            RegexOptions.CultureInvariant);

        private static readonly HashSet<string> Schemas = new(StringComparer.OrdinalIgnoreCase) { "dbo", "crm", "sys", "INFORMATION_SCHEMA" };

        /// <summary>
        /// What a company script may not contain: choosing or changing a database, server-level
        /// statements, reading outside the database, and names of other databases (OtherDb.dbo.Table,
        /// OtherDb..Table, or the main database by name). Comments and text in quotes are not checked.
        /// </summary>
        public static string? SafetyProblem(string? body, string? mainDatabaseName = null)
        {
            var code = StripCommentsAndStrings(body ?? "");
            foreach (var (pattern, message) in Forbidden)
                if (pattern.IsMatch(code)) return message;

            foreach (Match m in MultiPart.Matches(code))
            {
                var db = Unbracket(m.Groups["db"].Value);
                var schema = Unbracket(m.Groups["schema"].Value);
                if (Schemas.Contains(db)) continue;                        // schema.table.column
                if (schema.Length == 0 || Schemas.Contains(schema))
                    return $"The script names another database ({db}). A company script works only in its own database.";
            }

            var main = (mainDatabaseName ?? "").Trim();
            if (main.Length > 0 && Regex.IsMatch(code, $@"(?<![\w$#@]){Regex.Escape(main)}(?![\w$#@])|\[{Regex.Escape(main)}\]", RegexOptions.IgnoreCase))
                return $"The script names the main database ({main}). A company script works only in its own database.";
            return null;
        }

        private static string Unbracket(string part) => part.Trim().TrimStart('[').TrimEnd(']').Trim();

        /// <summary>The script with its comments and the text in quotes blanked out (so a word in a comment or a message is not taken as code).</summary>
        public static string StripCommentsAndStrings(string text)
        {
            var sb = new StringBuilder(text.Length);
            var i = 0;
            var depth = 0;
            while (i < text.Length)
            {
                var c = text[i];
                var next = i + 1 < text.Length ? text[i + 1] : '\0';
                if (depth > 0)
                {
                    if (c == '/' && next == '*') { depth++; i += 2; continue; }
                    if (c == '*' && next == '/') { depth--; i += 2; sb.Append(' '); continue; }
                    sb.Append(c == '\n' ? '\n' : ' ');
                    i++;
                    continue;
                }
                if (c == '/' && next == '*') { depth = 1; i += 2; continue; }
                if (c == '-' && next == '-')
                {
                    while (i < text.Length && text[i] != '\n') i++;
                    continue;
                }
                if (c == '\'')
                {
                    i++;
                    while (i < text.Length)
                    {
                        if (text[i] == '\'' && i + 1 < text.Length && text[i + 1] == '\'') { i += 2; continue; }
                        if (text[i] == '\'') { i++; break; }
                        i++;
                    }
                    sb.Append("''");
                    continue;
                }
                sb.Append(c);
                i++;
            }
            return sb.ToString();
        }

        /// <summary>What is wrong with a draft before it is saved. A draft has no number or key to give: the number comes at publish.</summary>
        public static string? SaveProblem(SaveDbScriptRequest? r, string? mainDatabaseName = null)
        {
            if (r == null) return "Nothing to save.";
            var title = (r.Title ?? "").Trim();
            if (title.Length is 0 or > 200) return "Give the title (up to 200 characters).";
            if ((r.Description ?? "").Length > 2000) return "The description is up to 2,000 characters.";
            var body = r.Body ?? "";
            if (Normalize(body).Length == 0) return "Write the script.";
            if (body.Length > MaxBodyLength) return "The script is too long (up to 1,000,000 characters).";
            if (SafetyProblem(body, mainDatabaseName) is { } problem) return problem;
            if (r.ScriptId > 0 && !CatalogueRules.IsRowVer(r.RowVer)) return "Open the script again before saving.";
            return null;
        }

        public static string? RunProblem(CreateDbScriptRunRequest? r, bool test)
        {
            if (r == null) return "Nothing to run.";
            if (test)
                return r.CompanyIds is { Count: 1 } && r.CompanyIds[0] > 0 ? null : "Choose one test database.";
            if (r.Mode is not ("Selected" or "AllPending")) return "Choose the companies, or every company that does not have it yet.";
            if (r.Mode == "Selected" && (r.CompanyIds == null || r.CompanyIds.Count == 0)) return "Choose at least one company.";
            if (r.CompanyIds is { Count: > 5000 }) return "Up to 5,000 companies at once.";
            return null;
        }

        /// <summary>
        /// What the runner does on one database, from its history row of the script: run it (no row),
        /// skip it (the same checksum, or a row from before checksums were kept), or refuse it (another
        /// version ran there). historyExists false: only the script that creates the history may run.
        /// testRun: on a test database another version of a draft may run again (that is what tests are for).
        /// </summary>
        public static (string Action, string? Message) Decide(bool historyExists, bool hasRow, string? rowChecksum, DateTime? appliedAt,
                                                              string checksum, bool createsHistory, bool testRun = false)
        {
            if (!historyExists)
                return createsHistory ? ("Run", null)
                    : ("Refuse", $"This database has no schema history yet: run {HistoryScriptKey} on it first.");
            if (!hasRow) return ("Run", null);
            var when = appliedAt.HasValue ? $" on {appliedAt.Value:yyyy-MM-dd}" : "";
            if (string.IsNullOrEmpty(rowChecksum) || string.Equals(rowChecksum, checksum, StringComparison.OrdinalIgnoreCase))
                return ("Skip", $"Already has this script{when}.");
            return testRun ? ("Run", null) : ("Refuse", $"Another version of this script ran here{when}. A changed script is a new script.");
        }
    }
}
