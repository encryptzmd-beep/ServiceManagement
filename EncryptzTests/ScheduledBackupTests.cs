using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: scheduled backups and restore (MainDB 53).</summary>
    public class ScheduledBackupTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "53_Scheduled_Backups.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── the rules ────────────────────────────────────────────────────

        [Theory]
        [InlineData("EZ_TEN_ACME_R202612081530", true)]
        [InlineData("NNV_Service_R202612081530", true)]
        [InlineData("EZ_TEN_ACME", false)]
        [InlineData("EZ_TEN_ACME_R2026", false)]
        [InlineData("x];DROP DATABASE y--_R202612081530", false)]
        [InlineData("", false)]
        public void Only_a_name_a_restore_made_can_be_created_or_dropped_by_it(string name, bool ok)
            => Assert.Equal(ok, BackupRules.IsRestoreName(name));

        [Fact]
        public void A_restored_platform_database_still_counts_as_one_the_platform_built()
        {
            Assert.True(TenantDatabaseName.IsGenerated("EZ_TEN_ACME_R202612081530"));
            Assert.True(TenantDatabaseName.IsGenerated("EZ_TEN_ABCDEFGHIJ0123456789_R202612081530"));   // a 20-character code and the suffix
            Assert.False(TenantDatabaseName.IsGenerated("EZ_TEN_ABCDEFGHIJ0123456789_R2026120815"));
        }

        [Fact]
        public void The_schedule_is_checked_before_it_is_saved()
        {
            Assert.Null(BackupRules.ScheduleProblem(2, 7, 4, 3, ""));
            Assert.Null(BackupRules.ScheduleProblem(23, 1, 0, 0, @"\\nas01\backups"));
            Assert.NotNull(BackupRules.ScheduleProblem(24, 7, 4, 3, ""));
            Assert.NotNull(BackupRules.ScheduleProblem(2, 0, 4, 3, ""));
            Assert.Contains("copy folder", BackupRules.ScheduleProblem(2, 7, 4, 3, "backups'; --")!);
        }

        [Fact]
        public void A_copy_goes_into_a_folder_per_company_with_the_same_file_name()
        {
            Assert.Equal(@"\\nas01\bk\KM01\EZ_TEN_KM01_20261208_020000.bak",
                         BackupRules.CopyPath(@"\\nas01\bk", "KM01", @"D:\Backups\EZ_TEN_KM01_20261208_020000.bak"));
            Assert.Equal("/mnt/bk/company/a.bak", BackupRules.CopyPath("/mnt/bk", "..", "/var/opt/mssql/backup/a.bak"));
        }

        // ── the runner ───────────────────────────────────────────────────

        private sealed class FakeStore : IScheduledBackupStore
        {
            public BackupClaim? Claim;
            public RestoreClaim? Restore;
            public readonly List<(string Path, bool Verified, string? Error)> Saved = new();
            public readonly List<(int Id, string? Copy, string? Error)> Copies = new();
            public List<PastTierBackup> Past = new();
            public readonly List<(int Id, bool Removed)> Removed = new();
            public List<BackupMissingRow> Missing = new();
            public (int Id, string? Error)? Finished;

            public Task<BackupClaim?> ClaimBackupAsync(Guid workerId) { var c = Claim; Claim = null; return Task.FromResult(c); }
            public Task<(int Id, string? Tier)> SaveBackupAsync(BackupClaim c, Guid w, string path, long? size, DateTime at, bool verified, string? error)
            { Saved.Add((path, verified, error)); return Task.FromResult((7, verified ? "Daily" : null)); }
            public Task CopiedAsync(int id, string? copy, string? error) { Copies.Add((id, copy, error)); return Task.CompletedTask; }
            public Task<IReadOnlyList<PastTierBackup>> PastTierAsync() => Task.FromResult<IReadOnlyList<PastTierBackup>>(Past);
            public Task RemovedAsync(int id, bool removed, string? note) { Removed.Add((id, removed)); return Task.CompletedTask; }
            public Task<IReadOnlyList<BackupMissingRow>> MissingAsync() => Task.FromResult<IReadOnlyList<BackupMissingRow>>(Missing);
            public Task<RestoreClaim?> ClaimRestoreAsync(Guid workerId) { var r = Restore; Restore = null; return Task.FromResult(r); }
            public Task FinishRestoreAsync(int id, Guid w, string? error) { Finished = (id, error); return Task.CompletedTask; }
        }

        private sealed class FakeSql : IBackupSqlServer
        {
            public bool FailVerify;
            public readonly List<string> Calls = new();
            public Task<long?> BackupAsync(string s, string l, string p, string e, string db, string path, string label, CancellationToken ct) { Calls.Add("backup " + db); return Task.FromResult<long?>(1024); }
            public Task VerifyAsync(string s, string l, string p, string e, string path, CancellationToken ct)
            { Calls.Add("verify"); return FailVerify ? throw new InvalidOperationException("Login sa with Password=Secret#1 failed: checksum") : Task.CompletedTask; }
            public Task RestoreAsync(string s, string l, string p, string e, string path, string db, CancellationToken ct) { Calls.Add("restore " + db); return Task.CompletedTask; }
            public Task DropRestoredAsync(string s, string l, string p, string e, string db, CancellationToken ct) { Calls.Add("drop " + db); return Task.CompletedTask; }
        }

        private sealed class FakeCopier : IBackupCopier
        {
            public bool Fail;
            public readonly List<string> To = new();
            public Task CopyAsync(string from, string to, CancellationToken ct) { if (Fail) throw new IOException("share offline"); To.Add(to); return Task.CompletedTask; }
        }

        private sealed class FakeFiles : IBackupFiles
        {
            public HashSet<string> Present = new();
            public readonly List<string> Deleted = new();
            public bool Exists(string path) => Present.Contains(path);
            public void Delete(string path) => Deleted.Add(path);
        }

        private sealed class FakeAlerts : IPlatformMonitorStore
        {
            public readonly List<string> Raised = new(), Cleared = new();
            public Task WriteErrorsAsync(IReadOnlyList<ApiErrorEntry> rows) => Task.CompletedTask;
            public Task<int> PurgeErrorsAsync() => Task.FromResult(0);
            public Task<int> ScanAsync() => Task.FromResult(0);
            public Task<IReadOnlyList<HealthServer>> ServersAsync() => Task.FromResult<IReadOnlyList<HealthServer>>(new List<HealthServer>());
            public Task RaiseAsync(string key, string kind, string severity, string title, string body, string link, int? companyId, bool once)
            { Raised.Add($"{key}|{severity}|{title}|{body}"); return Task.CompletedTask; }
            public Task ClearAsync(string key, string? note) { Cleared.Add(key); return Task.CompletedTask; }
        }

        private static readonly DateTime At = new(2026, 12, 9, 2, 0, 0);

        private static (ScheduledBackupRunner, FakeStore, FakeSql, FakeCopier, FakeFiles, FakeAlerts) Runner()
        {
            var (store, sql, copier, files, alerts) = (new FakeStore(), new FakeSql(), new FakeCopier(), new FakeFiles(), new FakeAlerts());
            return (new ScheduledBackupRunner(store, sql, copier, files, alerts, NullLogger<ScheduledBackupRunner>.Instance, () => At), store, sql, copier, files, alerts);
        }

        private static BackupClaim Claim(string folder = @"D:\Bk", string copy = "")
            => new(3, "KM01", "EZ_TEN_KM01", "Scheduled", "sql-01", "sa", "Secret#1", "", folder, copy);

        [Fact]
        public async Task A_backup_is_verified_recorded_and_copied_off_the_server()
        {
            var (runner, store, sql, copier, _, _) = Runner();
            store.Claim = Claim(copy: @"\\nas01\bk");
            Assert.True(await runner.BackupOnceAsync(Guid.NewGuid(), CancellationToken.None));

            Assert.Equal(new[] { "backup EZ_TEN_KM01", "verify" }, sql.Calls);
            Assert.Equal((@"D:\Bk\EZ_TEN_KM01_20261209_020000.bak", true, (string?)null), Assert.Single(store.Saved));
            Assert.Equal(@"\\nas01\bk\KM01\EZ_TEN_KM01_20261209_020000.bak", Assert.Single(copier.To));
            Assert.Equal((7, copier.To[0], (string?)null), Assert.Single(store.Copies));
            Assert.False(await runner.BackupOnceAsync(Guid.NewGuid(), CancellationToken.None));       // nothing more to do
        }

        [Fact]
        public async Task A_backup_that_fails_its_check_is_recorded_as_failed_without_the_password_and_not_copied()
        {
            var (runner, store, sql, copier, _, _) = Runner();
            sql.FailVerify = true;
            store.Claim = Claim(copy: @"\\nas01\bk");
            await runner.BackupOnceAsync(Guid.NewGuid(), CancellationToken.None);

            var saved = Assert.Single(store.Saved);
            Assert.False(saved.Verified);
            Assert.DoesNotContain("Secret#1", saved.Error);
            Assert.Empty(copier.To);
        }

        [Fact]
        public async Task Without_a_backup_folder_nothing_runs_and_the_reason_is_recorded()
        {
            var (runner, store, sql, _, _, _) = Runner();
            store.Claim = Claim(folder: "");
            await runner.BackupOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Empty(sql.Calls);
            Assert.Contains("backup folder", Assert.Single(store.Saved).Error);
        }

        [Fact]
        public async Task A_copy_that_fails_keeps_the_backup_and_says_why()
        {
            var (runner, store, _, copier, _, _) = Runner();
            copier.Fail = true;
            store.Claim = Claim(copy: @"\\nas01\bk");
            await runner.BackupOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.True(Assert.Single(store.Saved).Verified);
            var copy = Assert.Single(store.Copies);
            Assert.Null(copy.Copy);
            Assert.Contains("share offline", copy.Error);
        }

        [Fact]
        public async Task Backups_past_their_tier_are_removed_with_their_copies()
        {
            var (runner, store, _, _, files, _) = Runner();
            store.Past = new() { new(1, @"D:\Bk\a.bak", @"\\nas\a.bak"), new(2, @"D:\Bk\gone.bak", null) };
            files.Present = new() { @"D:\Bk\a.bak", @"\\nas\a.bak" };
            Assert.Equal(2, await runner.RemovePastTierAsync());
            Assert.Equal(new[] { @"D:\Bk\a.bak", @"\\nas\a.bak" }, files.Deleted);
            Assert.Equal(new[] { (1, true), (2, true) }, store.Removed);
        }

        [Fact]
        public async Task Databases_without_a_good_backup_raise_one_alert_that_clears_itself()
        {
            var (runner, store, _, _, _, alerts) = Runner();
            store.Missing = new() { new() { CompanyId = 3, CompanyName = "KOCHI MOTORS", LastError = "Disk full" } };
            Assert.Equal(1, await runner.CheckMissingAsync());
            Assert.StartsWith("backup:missing|Critical|1 company database has no good backup in 26 hours|KOCHI MOTORS. Last error: Disk full", Assert.Single(alerts.Raised));

            store.Missing = new();
            Assert.Equal(0, await runner.CheckMissingAsync());
            Assert.Equal(new[] { "backup:missing" }, alerts.Cleared);
        }

        [Fact]
        public async Task A_restore_goes_into_its_new_database_and_a_discard_never_drops_the_live_one()
        {
            var (runner, store, sql, _, _, _) = Runner();
            var w = Guid.NewGuid();
            store.Restore = new(5, 3, "KM01", "Running", "EZ_TEN_KM01_R202612090200", "EZ_TEN_KM01", @"D:\Bk\a.bak", "sql-01", "sa", "pw", "");
            Assert.True(await runner.RestoreOnceAsync(w, CancellationToken.None));
            Assert.Equal("restore EZ_TEN_KM01_R202612090200", Assert.Single(sql.Calls));
            Assert.Equal((5, (string?)null), store.Finished);

            store.Restore = new(6, 3, "KM01", "Discarding", "EZ_TEN_KM01_R202612090200", "EZ_TEN_KM01_R202612090200", @"D:\Bk\a.bak", "sql-01", "sa", "pw", "");
            await runner.RestoreOnceAsync(w, CancellationToken.None);
            Assert.Single(sql.Calls);                                                 // not dropped
            Assert.Contains("works on this database", store.Finished!.Value.Error);
        }

        // ── the controller and the script ────────────────────────────────

        [Fact]
        public void A_restore_needs_tenants_delete_and_the_code_and_the_schedule_settings_manage()
        {
            var t = typeof(PlatformBackupsController);
            Assert.Equal("api/sa/backups", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Contains(t.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.view");

            void Needs(string method, string permission, bool stepUp)
            {
                var m = t.GetMethod(method)!;
                Assert.Contains(m.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
                Assert.Equal(stepUp, m.GetCustomAttribute<PlatformStepUpAttribute>() != null);
            }
            Needs(nameof(PlatformBackupsController.SaveSchedule), "settings.manage", true);
            Needs(nameof(PlatformBackupsController.Restore), "tenants.delete", true);
            Needs(nameof(PlatformBackupsController.Swap), "tenants.delete", true);
            Needs(nameof(PlatformBackupsController.Discard), "tenants.delete", false);
            Needs(nameof(PlatformBackupsController.BackUpNow), "tenants.database", false);
        }

        [Fact]
        public void The_script_only_adds_and_is_off_until_switched_on()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            Assert.Contains("IF OBJECT_ID('dbo.TenantRestores') IS NULL", sql);
            Assert.Contains("(N'ScheduledBackups', N'0')", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey)", sql);
        }

        [Fact]
        public void Scheduled_backups_follow_their_tiers_and_the_old_retention_leaves_them_alone()
        {
            Assert.Contains("b.Reason <> N'Scheduled'", Proc("sp_TenantBackups_Expired"));
            Assert.Contains("PARTITION BY b.CompanyId, b.Tier", Proc("sp_TenantBackups_PastTier"));
            var save = Proc("sp_TenantBackup_Save");
            Assert.Contains("THEN N'Monthly'", save);
            Assert.Contains("THEN N'Weekly'", save);
        }

        [Fact]
        public void A_swap_needs_a_finished_restore_and_the_company_code_and_keeps_the_old_database()
        {
            var swap = Proc("sp_TenantRestore_Swap");
            Assert.Contains("@Status <> N'Restored'", swap);
            Assert.Contains("UPPER(@Code)", swap);
            Assert.Contains("OldDatabaseName = @Old", swap);
            Assert.Contains("'tenant.restore.swap'", swap);
            Assert.DoesNotContain("DROP", swap, StringComparison.OrdinalIgnoreCase);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_server_a_backup_is_verified_restored_into_a_new_database_and_dropped()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var code = "ZB" + Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            var db = TenantDatabaseName.TryFor(code)!;
            var restored = db + "_R202612090200";
            var login = "ezbk_" + code.ToLowerInvariant();
            var password = "Pw!" + Guid.NewGuid().ToString("N");
            var folder = Path.Combine(Path.GetTempPath(), "ezbk_" + code);
            Directory.CreateDirectory(folder);
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true;Pooling=false";
            await Exec(master, $"CREATE DATABASE [{db}]; CREATE LOGIN [{login}] WITH PASSWORD = '{password}', CHECK_POLICY = OFF; ALTER SERVER ROLE sysadmin ADD MEMBER [{login}];");
            try
            {
                await Exec(new SqlConnectionStringBuilder(master) { InitialCatalog = db }.ConnectionString, "CREATE TABLE dbo.T (Id INT); INSERT dbo.T VALUES (42);");
                var sql = new SqlBackupServer();
                var path = Path.Combine(folder, db + ".bak");
                await sql.BackupAsync(server, login, password, "TrustServerCertificate=True", db, path, "test", CancellationToken.None);
                await sql.VerifyAsync(server, login, password, "TrustServerCertificate=True", path, CancellationToken.None);
                await sql.RestoreAsync(server, login, password, "TrustServerCertificate=True", path, restored, CancellationToken.None);

                await using (var c = new SqlConnection(new SqlConnectionStringBuilder(master) { InitialCatalog = restored }.ConnectionString))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("SELECT Id FROM dbo.T;", c);
                    Assert.Equal(42, await cmd.ExecuteScalarAsync());
                }
                await Assert.ThrowsAsync<InvalidOperationException>(() =>
                    sql.RestoreAsync(server, login, password, "TrustServerCertificate=True", path, restored, CancellationToken.None));   // never over a database

                SqlConnection.ClearAllPools();
                await sql.DropRestoredAsync(server, login, password, "TrustServerCertificate=True", restored, CancellationToken.None);
                await using var m = new SqlConnection(master);
                await m.OpenAsync();
                await using var q = new SqlCommand("SELECT DB_ID(@n);", m);
                q.Parameters.AddWithValue("@n", restored);
                Assert.True(await q.ExecuteScalarAsync() is null or DBNull);
            }
            finally
            {
                SqlConnection.ClearAllPools();
                foreach (var name in new[] { restored, db })
                    await Exec(master, $"IF DB_ID(N'{name}') IS NOT NULL BEGIN ALTER DATABASE [{name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{name}]; END;");
                await Exec(master, $"DROP LOGIN [{login}];");
                try { Directory.Delete(folder, true); } catch { }
            }

            static async Task Exec(string cs, string sql)
            {
                await using var conn = new SqlConnection(cs);
                await conn.OpenAsync();
                await using var cmd = new SqlCommand(sql, conn);
                await cmd.ExecuteNonQueryAsync();
            }
        }
    }
}
