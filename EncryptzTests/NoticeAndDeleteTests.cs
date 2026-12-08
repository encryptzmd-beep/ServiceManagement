using System.Collections.Concurrent;
using System.Data;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 6: tenant delete, backups, broadcasts, maintenance (read-only) and ads.</summary>
    public class NoticeAndDeleteTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "50_Delete_Broadcasts_Maintenance.sql"));

        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── the backup folder and file ───────────────────────────────────

        [Theory]
        [InlineData(@"D:\EncryptzBackups", true)]
        [InlineData(@"\\backup-01\sql\tenants", true)]
        [InlineData("/var/opt/mssql/backup", true)]
        [InlineData("Backups", false)]                        // not a full path
        [InlineData(@"D:\Back'ups", false)]
        [InlineData(@"D:\x;DROP DATABASE y", false)]
        [InlineData(@"D:\Backups\..\Windows", false)]
        [InlineData("", false)]
        public void The_backup_folder_is_a_full_path_without_quotes(string folder, bool ok)
            => Assert.Equal(ok, TenantDeleteRules.FolderProblem(folder) == null);

        [Fact]
        public void The_backup_file_is_named_after_the_database_and_the_time_in_the_folder_s_own_style()
        {
            var name = TenantDeleteRules.BackupFileName("EZ_TEN_ACME", new DateTime(2026, 12, 8, 22, 15, 30));
            Assert.Equal("EZ_TEN_ACME_20261208_221530.bak", name);
            Assert.Equal(@"D:\Backups\" + name, TenantDeleteRules.BackupPath(@"D:\Backups\", name));
            Assert.Equal("/var/opt/mssql/backup/" + name, TenantDeleteRules.BackupPath("/var/opt/mssql/backup", name));
        }

        [Fact]
        public void A_delete_needs_the_code_and_a_reason()
        {
            Assert.NotNull(TenantDeleteRules.RequestProblem(null));
            Assert.NotNull(TenantDeleteRules.RequestProblem(new() { ConfirmCode = " ", Reason = "Closed" }));
            Assert.NotNull(TenantDeleteRules.RequestProblem(new() { ConfirmCode = "ACME", Reason = " " }));
            Assert.Null(TenantDeleteRules.RequestProblem(new() { ConfirmCode = "ACME", Reason = "Closed the business" }));
        }

        private static TenantDeleteInfo Deletable() => new()
        {
            CompanyId = 4, CompanyCode = "ACME", Status = "Suspended", ProvisionStatus = "Ready", DatabaseName = "EZ_TEN_ACME",
            DbServerId = 1, ServerActive = true, BackupFolder = @"D:\Backups"
        };

        [Fact]
        public void Only_a_database_the_platform_built_can_be_deleted_from_the_console()
        {
            Assert.Null(TenantDeleteService.Blocked(Deletable()));
            var legacy = Deletable(); legacy.DatabaseName = "NNV_ServiceDB"; legacy.DbServerId = null; legacy.ProvisionStatus = "None";
            Assert.Contains("not built by the platform", TenantDeleteService.Blocked(legacy));
            var noFolder = Deletable(); noFolder.BackupFolder = null;
            Assert.Contains("backup folder", TenantDeleteService.Blocked(noFolder));
            var deleting = Deletable(); deleting.Status = "Deleting";
            Assert.NotNull(TenantDeleteService.Blocked(deleting));
            var failed = Deletable(); failed.Status = "DeleteFailed";
            Assert.Null(TenantDeleteService.Blocked(failed));         // a failed delete may be tried again
        }

        // ── the delete runner ────────────────────────────────────────────

        private sealed class FakeStore : ITenantDeleteStore
        {
            public TenantDeleteClaim? Claim;
            public readonly List<string> Steps = new();
            public TenantBackupDone? Backup;
            public string? Finished = "-";
            public bool LoseAt(string step) => step == Lose;
            public string? Lose;
            public List<ExpiredBackup> Expired = new();
            public readonly List<(int Id, bool Removed, string? Note)> Removed = new();

            public Task<TenantDeleteClaim?> ClaimAsync(Guid workerId) { var c = Claim; Claim = null; return Task.FromResult(c); }
            public Task<bool> StepAsync(int companyId, Guid workerId, string step) { Steps.Add(step); return Task.FromResult(!LoseAt(step)); }
            public Task<int> RecordBackupAsync(int companyId, Guid workerId, TenantBackupDone backup) { Backup = backup; return Task.FromResult(7); }
            public Task FinishAsync(int companyId, Guid workerId, string? error) { Finished = error; return Task.CompletedTask; }
            public Task<IReadOnlyList<ExpiredBackup>> ExpiredBackupsAsync() => Task.FromResult<IReadOnlyList<ExpiredBackup>>(Expired);
            public Task BackupRemovedAsync(int id, bool removed, string? note) { Removed.Add((id, removed, note)); return Task.CompletedTask; }
        }

        private sealed class FakeServer : ITenantBackupServer
        {
            public bool Exists = true;
            public string? FailAt;
            public readonly List<string> Done = new();

            public Task<bool> DatabaseExistsAsync(TenantDeleteClaim c, CancellationToken ct) => Task.FromResult(Exists);
            public Task<long?> BackupAsync(TenantDeleteClaim c, string path, CancellationToken ct) => Do("Backup", (long?)4096);
            public Task VerifyAsync(TenantDeleteClaim c, string path, CancellationToken ct) => Do("Verify", 0);
            public Task DropAsync(TenantDeleteClaim c, CancellationToken ct) => Do("Drop", 0);

            private Task<T> Do<T>(string what, T value)
            {
                if (FailAt == what) throw new InvalidOperationException($"{what} failed: Login failed for user 'sa' with password Secret#1.");
                Done.Add(what);
                return Task.FromResult(value);
            }
        }

        private sealed class FakeFiles : IBackupFiles
        {
            public HashSet<string> There = new();
            public List<string> Deleted = new();
            public bool Exists(string path) => There.Contains(path);
            public void Delete(string path) => Deleted.Add(path);
        }

        private static TenantDeleteClaim Claim(string db = "EZ_TEN_ACME", string folder = @"D:\Backups", bool hasBackup = false)
            => new(4, "ACME", db, "Queued", "sql-01", "sa", "Secret#1", "", folder, hasBackup);

        private static TenantDeleteRunner Runner(FakeStore store, FakeServer server, FakeFiles? files = null)
            => new(store, server, files ?? new FakeFiles(), NullLogger<TenantDeleteRunner>.Instance, () => new DateTime(2026, 12, 8, 22, 15, 30));

        [Fact]
        public async Task A_delete_backs_up_verifies_records_and_only_then_drops()
        {
            var store = new FakeStore { Claim = Claim() };
            var server = new FakeServer();
            Assert.True(await Runner(store, server).RunOnceAsync(Guid.NewGuid(), CancellationToken.None));

            Assert.Equal(new[] { "Backup", "Verify", "Drop" }, server.Done);
            Assert.Equal(new[] { "Backup", "Verify", "Drop" }, store.Steps);
            Assert.Equal(@"D:\Backups\EZ_TEN_ACME_20261208_221530.bak", store.Backup!.FilePath);
            Assert.True(store.Backup.Verified);
            Assert.Null(store.Finished);                                // Deleted
        }

        [Theory]
        [InlineData("Backup")]
        [InlineData("Verify")]
        public async Task A_failed_backup_or_check_never_drops_and_hides_the_password(string failAt)
        {
            var store = new FakeStore { Claim = Claim() };
            var server = new FakeServer { FailAt = failAt };
            await Runner(store, server).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);

            Assert.DoesNotContain("Drop", server.Done);
            Assert.Null(store.Backup);                                  // recorded only after the check
            Assert.Contains("not dropped", store.Finished);
            Assert.DoesNotContain("Secret#1", store.Finished);
        }

        [Fact]
        public async Task A_delete_called_off_on_the_way_stops_before_the_drop()
        {
            var store = new FakeStore { Claim = Claim(), Lose = "Drop" };
            var server = new FakeServer();
            await Runner(store, server).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.DoesNotContain("Drop", server.Done);
            Assert.Equal("-", store.Finished);                          // not closed: it is no longer this worker's
        }

        [Fact]
        public async Task A_database_that_is_gone_counts_as_dropped_only_with_a_verified_backup()
        {
            var store = new FakeStore { Claim = Claim(hasBackup: true) };
            await Runner(store, new FakeServer { Exists = false }).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Null(store.Finished);

            store = new FakeStore { Claim = Claim(hasBackup: false) };
            await Runner(store, new FakeServer { Exists = false }).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Contains("no backup", store.Finished);
        }

        [Fact]
        public async Task A_database_the_platform_did_not_build_is_never_touched()
        {
            var store = new FakeStore { Claim = Claim(db: "NNV_ServiceDB") };
            var server = new FakeServer();
            await Runner(store, server).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Empty(server.Done);
            Assert.Contains("not built by the platform", store.Finished);
        }

        [Fact]
        public async Task Old_backups_are_removed_when_the_API_server_reaches_them()
        {
            var store = new FakeStore { Expired = { new(1, @"D:\Backups\a.bak"), new(2, @"\\far\b.bak") } };
            var files = new FakeFiles { There = { @"D:\Backups\a.bak" } };
            Assert.Equal(1, await Runner(store, new FakeServer(), files).RemoveExpiredBackupsAsync());
            Assert.Equal(new[] { @"D:\Backups\a.bak" }, files.Deleted);
            Assert.Contains(store.Removed, r => r.Id == 1 && r.Removed);
            Assert.Contains(store.Removed, r => r.Id == 2 && !r.Removed && r.Note!.Contains("by hand"));
        }

        // ── broadcasts ───────────────────────────────────────────────────

        private static SaveBroadcastRequest Broadcast() => new()
        {
            Title = "Maintenance tonight", Body = "Saving is paused from 10 to 11 PM.", Severity = "Warning", Target = "All",
            StartsAt = new DateTime(2026, 12, 8, 18, 0, 0), ExpiresAt = new DateTime(2026, 12, 8, 23, 0, 0), ShowAsBanner = true
        };

        [Fact]
        public void A_broadcast_needs_a_title_an_audience_and_a_safe_link()
        {
            Assert.Null(BroadcastRules.SaveProblem(Broadcast()));
            var b = Broadcast(); b.Title = ""; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Link = "https://evil.example.invalid"; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Link = "//evil.example.invalid"; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Link = "/settings/subscription"; Assert.Null(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Target = "Plan"; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b.TargetId = 3; Assert.Null(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Target = "Companies"; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.ExpiresAt = b.StartsAt; Assert.NotNull(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.ExpiresAt = null; Assert.Equal("A banner needs an end time.", BroadcastRules.SaveProblem(b));
            b.ShowAsBanner = false; Assert.Null(BroadcastRules.SaveProblem(b));
            b = Broadcast(); b.Severity = "Loud"; Assert.NotNull(BroadcastRules.SaveProblem(b));
        }

        [Fact]
        public void A_broadcast_is_stored_once_and_reaches_the_bell_as_a_negative_id()
        {
            var sql = Script();
            var list = Proc(sql, "sp_Notification_ListMine");
            Assert.Contains("-CAST(b.BroadcastId AS BIGINT)", list);
            Assert.Contains("fn_Broadcasts_ForUser", list);
            var read = Proc(sql, "sp_Notification_MarkRead");
            Assert.Contains("INSERT INTO dbo.BroadcastReads", read);
            Assert.Contains("l.BroadcastId = -@NotificationId", read);
            Assert.DoesNotContain("INSERT INTO dbo.Notifications", sql);   // never copied per user
        }

        [Fact]
        public void Only_a_draft_changes_and_a_critical_banner_cannot_be_closed()
        {
            var sql = Script();
            Assert.Contains("Only a draft can be changed.", Proc(sql, "sp_Broadcast_Save"));
            Assert.Contains("r.DismissedAt IS NULL OR b.Severity = N'Critical'", Proc(sql, "sp_Broadcast_Banners"));
        }

        // ── maintenance ──────────────────────────────────────────────────

        private static EntitlementSnapshot ReadOnly(string message = "Back at 11 PM") => new()
        {
            CompanyId = 4, Status = "Active", BillingState = "Unassigned", ReadOnly = true, MaintenanceMessage = message
        };

        [Theory]
        [InlineData("GET", null)]
        [InlineData("HEAD", null)]
        [InlineData("OPTIONS", null)]
        [InlineData("POST", "MAINTENANCE")]
        [InlineData("PUT", "MAINTENANCE")]
        [InlineData("DELETE", "MAINTENANCE")]
        [InlineData("patch", "MAINTENANCE")]
        public void While_read_only_a_company_reads_but_cannot_save(string method, string? code)
            => Assert.Equal(code, EntitlementGate.Refusal(ReadOnly(), 9, "/api/tickets", method)?.Code);

        [Fact]
        public void Sign_in_and_notifications_stay_open_while_read_only_and_the_message_says_why()
        {
            Assert.Null(EntitlementGate.Refusal(ReadOnly(), 9, "/api/auth/login", "POST"));
            Assert.Null(EntitlementGate.Refusal(ReadOnly(), 9, "/api/notifications/read", "POST"));
            var refusal = EntitlementGate.Refusal(ReadOnly(), 9, "/api/tickets", "POST")!.Value;
            Assert.StartsWith("Encryptz is under maintenance", refusal.Message);
            Assert.EndsWith("Back at 11 PM", refusal.Message);
            Assert.Null(EntitlementGate.Refusal(new EntitlementSnapshot { CompanyId = 4, Status = "Active" }, 9, "/api/tickets", "POST"));
        }

        [Fact]
        public void A_suspended_company_is_refused_before_maintenance()
        {
            var s = new EntitlementSnapshot { CompanyId = 4, Status = "Suspended", ReadOnly = true };
            Assert.Equal(EntitlementGate.SuspendedCode, EntitlementGate.Refusal(s, 9, "/api/tickets", "GET")!.Value.Code);
        }

        [Fact]
        public void Maintenance_needs_a_mode_and_a_scope()
        {
            Assert.Null(MaintenanceRules.SaveProblem(new() { Mode = "ReadOnly", Scope = "Selected", Message = "Back at 11 PM" }));
            Assert.NotNull(MaintenanceRules.SaveProblem(new() { Mode = "Down", Scope = "All" }));
            Assert.NotNull(MaintenanceRules.SaveProblem(new() { Mode = "Off", Scope = "Some" }));
            Assert.NotNull(MaintenanceRules.SaveProblem(new() { Mode = "Off", Scope = "All", Message = new string('x', 401) }));
        }

        [Fact]
        public void The_snapshot_reads_read_only_and_the_ads_page_and_gives_ads_only_to_limited_ad_plans()
        {
            var ds = new DataSet();
            var c = new DataTable();
            foreach (var col in new[] { "CompanyId", "Status", "BillingState", "EntitlementVersion", "Enforced", "LicensedUsers", "UsedUsers", "ShowAds",
                                        "PurchasedUsers", "LicensesValidUntil", "SuspendReason", "ReadOnly", "MaintenanceMessage", "AdsFrameUrl" })
                c.Columns.Add(col);
            c.Rows.Add(4, "Active", "Managed", 2, true, 5, 3, true, 0, DBNull.Value, DBNull.Value, true, "Back at 11 PM", "https://ads.encryptz.in/slot.html");
            var plans = new DataTable();
            foreach (var col in new[] { "ModuleKey", "ModuleName", "PlanName", "State", "BillingCycle", "TrialEndsOn", "PeriodEndsOn", "GraceEndsOn", "IncludedUsers", "ShowAds" })
                plans.Columns.Add(col);
            plans.Rows.Add("SERVICE", "Operations", "Free", "Free", DBNull.Value, DBNull.Value, DBNull.Value, DBNull.Value, 2, true);
            plans.Rows.Add("CRM", "CRM", "Pro", "Active", "Yearly", DBNull.Value, DBNull.Value, DBNull.Value, 5, false);
            ds.Tables.Add(c); ds.Tables.Add(plans);

            var s = EntitlementSnapshot.From(ds)!;
            Assert.True(s.ReadOnly);
            var dto = s.ToDto();
            Assert.True(dto.ReadOnly);
            Assert.Equal("Back at 11 PM", dto.MaintenanceMessage);
            Assert.Equal(new[] { "SERVICE" }, dto.AdModules);
            Assert.Equal("https://ads.encryptz.in/slot.html", dto.AdsFrameUrl);

            var notLimited = new EntitlementSnapshot { BillingState = "Unassigned", Enforced = true, ShowAds = true, AdsFrameUrl = "https://ads.encryptz.in/slot.html" };
            Assert.Empty(notLimited.ToDto().AdModules);
            Assert.Equal("", notLimited.ToDto().AdsFrameUrl);
        }

        [Theory]
        [InlineData("", true)]
        [InlineData("https://ads.encryptz.in/slot.html", true)]
        [InlineData("https://ads.encryptz.in.evil.example.invalid/slot.html", false)]
        [InlineData("http://ads.encryptz.in/slot.html", false)]
        [InlineData("https://example.invalid/slot.html", false)]
        [InlineData("javascript:alert(1)", false)]
        public void The_ads_page_must_be_on_the_ads_origin_the_app_may_frame(string url, bool ok)
            => Assert.Equal(ok, MaintenanceRules.AdsUrlProblem(url) == null);

        [Fact]
        public void The_app_may_frame_only_the_ads_origin()
        {
            var index = File.ReadAllText(Path.Combine(Root(), "encryptzUI", "src", "index.html"));
            Assert.Contains($"frame-src 'self' {MaintenanceRules.AdsOrigin}", index);
        }

        // ── the controllers ──────────────────────────────────────────────

        [Theory]
        [InlineData(typeof(PlatformTenantDeleteController), "api/sa/tenants", "tenants.view")]
        [InlineData(typeof(PlatformBroadcastsController), "api/sa/broadcasts", "broadcasts.send")]
        [InlineData(typeof(PlatformMaintenanceController), "api/sa/maintenance", "settings.manage")]
        [InlineData(typeof(PlatformAdsController), "api/sa/ads", "ads.manage")]
        public void The_console_controllers_need_a_platform_user_and_a_permission(Type controller, string route, string permission)
        {
            Assert.Equal(PlatformAuthDefaults.Scheme, controller.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(controller.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(route, controller.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(controller.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
        }

        [Theory]
        [InlineData(typeof(PlatformTenantDeleteController), nameof(PlatformTenantDeleteController.Delete), "tenants.delete", true)]
        [InlineData(typeof(PlatformTenantDeleteController), nameof(PlatformTenantDeleteController.Cancel), "tenants.delete", true)]
        [InlineData(typeof(PlatformBroadcastsController), nameof(PlatformBroadcastsController.Publish), null, true)]
        [InlineData(typeof(PlatformMaintenanceController), nameof(PlatformMaintenanceController.Save), null, true)]
        [InlineData(typeof(PlatformMaintenanceController), nameof(PlatformMaintenanceController.SetCompany), null, true)]
        [InlineData(typeof(PlatformMaintenanceController), nameof(PlatformMaintenanceController.SaveBackups), null, true)]
        public void Each_sensitive_change_has_its_permission_and_the_code(Type controller, string action, string? permission, bool stepUp)
        {
            var method = controller.GetMethod(action)!;
            if (permission != null) Assert.Contains(method.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.Equal(stepUp, method.GetCustomAttribute<PlatformStepUpAttribute>() != null);
        }

        // ── the script ───────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_and_is_safe_to_rerun()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            foreach (var table in new[] { "TenantBackups", "PlatformBroadcasts", "PlatformBroadcastCompanies", "BroadcastReads" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            foreach (var column in new[] { "DeleteRequestedAt", "DeleteStep", "DeleteError", "DeletedAt", "MaintenanceReadOnly" })
                Assert.Contains($"IF COL_LENGTH('dbo.Companies', '{column}') IS NULL", sql);
            Assert.Contains("(N'MaintenanceMode', N'Off')", sql);       // off by default
            Assert.Contains("(N'AdsFrameUrl', N'')", sql);              // no ads until an address is set
        }

        [Fact]
        public void A_delete_needs_the_typed_code_a_platform_database_and_a_backup_folder_and_is_audited()
        {
            var request = Proc(Script(), "sp_TenantDelete_Request");
            Assert.Contains("UPPER(LTRIM(RTRIM(ISNULL(@ConfirmCode", request);
            Assert.Contains("N'EZ[_]TEN[_]%'", request);
            Assert.Contains("fn_Tenant_BackupFolder", request);
            Assert.Contains("IsActive = 0", request);
            Assert.Contains("'tenant.delete'", request);
            Assert.Contains("'tenant.deleted'", Proc(Script(), "sp_TenantDelete_Finish"));
        }

        [Fact]
        public void The_entitlement_keeps_the_columns_of_script_48_and_adds_its_own_at_the_end()
        {
            var get = Proc(Script(), "sp_Company_GetEntitlement");
            var old = Proc(File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "48_Platform_Billing.sql")), "sp_Company_GetEntitlement");
            var oldFirst = old[..old.IndexOf("c.SuspendReason", StringComparison.Ordinal)];
            Assert.StartsWith(oldFirst.Trim(), get.Trim());
            Assert.True(get.IndexOf("AS ReadOnly", StringComparison.Ordinal) > get.IndexOf("c.SuspendReason", StringComparison.Ordinal));
        }

        // ── on a real database (LocalDB; only when EZ_LOCALDB_TESTS=1) ──

        [Fact]
        public async Task On_a_real_server_the_database_is_backed_up_verified_and_dropped()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var code = "ZZ" + Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
            var db = TenantDatabaseName.TryFor(code)!;
            var login = "ezdel_" + code.ToLowerInvariant();
            var password = "Pw!" + Guid.NewGuid().ToString("N");
            var folder = Path.Combine(Path.GetTempPath(), "ezdel_" + code);
            Directory.CreateDirectory(folder);
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true;Pooling=false";
            await Exec(master, $"CREATE DATABASE [{db}]; CREATE LOGIN [{login}] WITH PASSWORD = '{password}', CHECK_POLICY = OFF; ALTER SERVER ROLE sysadmin ADD MEMBER [{login}];");
            try
            {
                var store = new FakeStore { Claim = new TenantDeleteClaim(4, code, db, "Queued", server, login, password, "", folder, false) };
                var runner = new TenantDeleteRunner(store, new SqlTenantBackupServer(), new BackupFiles(), NullLogger<TenantDeleteRunner>.Instance);
                Assert.True(await runner.RunOnceAsync(Guid.NewGuid(), CancellationToken.None));

                Assert.Null(store.Finished);
                Assert.True(File.Exists(store.Backup!.FilePath));
                Assert.True(store.Backup.Verified);
                await using var c = new SqlConnection(master);
                await c.OpenAsync();
                await using var cmd = new SqlCommand("SELECT DB_ID(@n);", c);
                cmd.Parameters.AddWithValue("@n", db);
                Assert.True(await cmd.ExecuteScalarAsync() is null or DBNull);    // dropped
            }
            finally
            {
                await Exec(master, $"IF DB_ID(N'{db}') IS NOT NULL BEGIN ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]; END; DROP LOGIN [{login}];");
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
