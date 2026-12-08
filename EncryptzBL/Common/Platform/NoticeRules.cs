using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// Deleting a tenant (SaaS plan, Phase 6, MainDB 50): the checks of the request and of the backup
    /// folder, and the name of the backup file. The database is backed up WITH CHECKSUM, the backup is
    /// verified, and only then is the database dropped.
    /// </summary>
    public static partial class TenantDeleteRules
    {
        /// <summary>How often the worker looks for a tenant to delete when it found none.</summary>
        public static readonly TimeSpan IdleWait = TimeSpan.FromSeconds(15);
        /// <summary>A backup or a check may take long on a big database.</summary>
        public const int BackupTimeoutSeconds = 3 * 60 * 60;

        // a drive (D:\Backups), a share (\\server\share\folder) or a Linux folder (/var/opt/mssql/backup)
        [GeneratedRegex(@"^(?:[A-Za-z]:\\|\\\\[A-Za-z0-9._$-]+\\[A-Za-z0-9._$ -]+|/)[^'"";<>|*?\r\n\t]*$")] private static partial Regex FolderPattern();

        public static string? FolderProblem(string? folder)
        {
            var f = (folder ?? "").Trim();
            if (f.Length == 0) return "Give the backup folder (a folder of the database server, for example D:\\EncryptzBackups).";
            if (f.Length > 300) return "The backup folder is up to 300 characters.";
            if (!FolderPattern().IsMatch(f)) return "The backup folder must be a full path (D:\\Backups, \\\\server\\share or /var/opt/mssql/backup) without quotes or ;.";
            if (f.Replace('\\', '/').Split('/').Any(part => part == "..")) return "The backup folder may not contain \"..\".";
            return null;
        }

        /// <summary>EZ_TEN_ACME_20261208_221530.bak: the database and the time (India time) of the backup.</summary>
        public static string BackupFileName(string databaseName, DateTime at) => $"{databaseName}_{at:yyyyMMdd_HHmmss}.bak";

        /// <summary>The folder and the file, with the folder's own separator.</summary>
        public static string BackupPath(string folder, string fileName)
        {
            var f = folder.Trim();
            var sep = f.StartsWith('/') ? '/' : '\\';
            return f.TrimEnd('/', '\\') + sep + fileName;
        }

        public static string? RequestProblem(TenantDeleteRequest? r)
        {
            if (r == null) return "Nothing to delete.";
            if (string.IsNullOrWhiteSpace(r.ConfirmCode)) return "Type the company code to confirm.";
            return SubscriptionRules.ReasonProblem(r.Reason);
        }

        public static string? RetentionProblem(int days)
            => days is < 0 or > 3650 ? "Keep backups 0 (for ever) to 3650 days." : null;
    }

    /// <summary>Broadcasts: messages from the platform to users, in their bell and as a banner (MainDB 50).</summary>
    public static class BroadcastRules
    {
        public static readonly string[] Severities = { "Info", "Warning", "Critical" };
        public static readonly string[] Targets = { "All", "Companies", "Product", "Plan", "Partner" };
        public const int MaxCompanies = 1000;

        /// <summary>A link opens a page of this site only: "/x", never "//host" or "/\host" (as the bell's safeLink).</summary>
        public static bool IsSafeLink(string? link)
        {
            var text = (link ?? "").Trim();
            return text.Length == 0 || (text.Length <= 300 && Regex.IsMatch(text, @"^/(?![/\\])[^\s<>""']*$"));
        }

        public static string? SaveProblem(SaveBroadcastRequest? r)
        {
            if (r == null) return "Nothing to save.";
            var title = (r.Title ?? "").Trim();
            if (title.Length is 0 or > 200) return "Give the title (up to 200 characters).";
            if ((r.Body ?? "").Length > 1000) return "The message is up to 1,000 characters.";
            if (!IsSafeLink(r.Link)) return "The link is a page of this site, starting with / (for example /settings/subscription).";
            if (!Severities.Contains(r.Severity)) return "Choose how important it is.";
            if (!Targets.Contains(r.Target)) return "Choose who gets it.";
            if (r.Target is "Product" or "Plan" or "Partner" && r.TargetId is not > 0) return "Choose the application, plan or partner.";
            if (r.Target == "Companies" && (r.CompanyIds == null || r.CompanyIds.Count == 0)) return "Choose at least one company.";
            if (r.CompanyIds is { Count: > MaxCompanies }) return $"Up to {MaxCompanies} companies.";
            if (r.StartsAt == default) return "Give the start time.";
            if (r.ExpiresAt.HasValue && r.ExpiresAt <= r.StartsAt) return "The end time is after the start time.";
            if (r.ShowAsBanner && !r.ExpiresAt.HasValue) return "A banner needs an end time.";
            return null;
        }
    }

    /// <summary>Maintenance (read-only) and the ads address (MainDB 50).</summary>
    public static class MaintenanceRules
    {
        public static readonly string[] Modes = { "Off", "ReadOnly" };
        public static readonly string[] Scopes = { "All", "Selected" };

        /// <summary>The only origin the app's pages may frame (index.html: frame-src). The ads page lives there, apart from the app.</summary>
        public const string AdsOrigin = "https://ads.encryptz.in";

        public static string? SaveProblem(SaveMaintenanceRequest? r)
        {
            if (r == null) return "Nothing to save.";
            if (!Modes.Contains(r.Mode)) return "Choose Off or Read-only.";
            if (!Scopes.Contains(r.Scope)) return "Choose every tenant or the chosen tenants.";
            return (r.Message ?? "").Length > 400 ? "The message is up to 400 characters." : null;
        }

        public static string? AdsUrlProblem(string? url)
        {
            var u = (url ?? "").Trim();
            if (u.Length == 0) return null;
            if (u.Length > 300) return "The address is up to 300 characters.";
            if (!u.StartsWith(AdsOrigin + "/", StringComparison.Ordinal) || !Uri.TryCreate(u, UriKind.Absolute, out var parsed)
                || parsed.Scheme != Uri.UriSchemeHttps || parsed.Host != new Uri(AdsOrigin).Host || u.Contains('"') || u.Contains('\''))
                return $"The ads page must be on {AdsOrigin}/ (the app may frame only that address).";
            return null;
        }
    }
}
