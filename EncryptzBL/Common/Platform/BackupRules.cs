using System.Text.RegularExpressions;

namespace EncryptzBL.Common.Platform
{
    /// <summary>The rules of scheduled backups and restores (SaaS plan, Phase 7, MainDB 53).</summary>
    public static partial class BackupRules
    {
        /// <summary>How often the worker looks for a backup or a restore to do when it found none.</summary>
        public static readonly TimeSpan IdleWait = TimeSpan.FromMinutes(1);
        /// <summary>How often old backups are removed and the databases without a good backup are checked.</summary>
        public static readonly TimeSpan CheckEvery = TimeSpan.FromHours(1);
        public const string MissingKey = "backup:missing";

        // a name the server may get as a new database: letters, digits, _ and -, up to 128
        [GeneratedRegex(@"^[A-Za-z0-9_-]{1,128}\z")] private static partial Regex SafeName();
        [GeneratedRegex(@"_R[0-9]{12}\z")] private static partial Regex RestoreSuffix();

        public static bool IsSafeDatabaseName(string? name) => !string.IsNullOrEmpty(name) && SafeName().IsMatch(name);

        /// <summary>A database a restore made (the name ends with _R and 12 digits).</summary>
        public static bool IsRestoreName(string? name) => IsSafeDatabaseName(name) && RestoreSuffix().IsMatch(name!);

        public static string? ScheduleProblem(int hour, int keepDaily, int keepWeekly, int keepMonthly, string? copyFolder)
        {
            if (hour is < 0 or > 23) return "Give the hour from 0 to 23 (India time).";
            if (keepDaily is < 1 or > 60) return "Keep 1 to 60 daily backups.";
            if (keepWeekly is < 0 or > 52) return "Keep 0 to 52 weekly backups.";
            if (keepMonthly is < 0 or > 36) return "Keep 0 to 36 monthly backups.";
            var folder = (copyFolder ?? "").Trim();
            if (folder.Length > 0 && TenantDeleteRules.FolderProblem(folder) is { } problem)
                return problem.Replace("The backup folder", "The copy folder").Replace("Give the backup folder", "Give the copy folder");
            return null;
        }

        /// <summary>The copy's path: the copy folder, the company code as a sub-folder, and the backup's own file name.</summary>
        public static string CopyPath(string copyFolder, string companyCode, string backupPath)
        {
            var file = backupPath.Replace('\\', '/').Split('/').Last();
            var code = new string((companyCode ?? "").Where(ch => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-').ToArray());
            var folder = TenantDeleteRules.BackupPath(copyFolder, code.Length == 0 ? "company" : code);
            return TenantDeleteRules.BackupPath(folder, file);
        }
    }
}
