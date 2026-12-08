using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: tenant activity, daily usage and health (MainDB 52).</summary>
    public class TenantUsageTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "52_Tenant_Usage.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        private static readonly DateTime T0 = new(2026, 12, 8, 9, 0, 0);

        // ── the tracker ──────────────────────────────────────────────────

        [Fact]
        public void Work_after_half_an_hour_of_quiet_is_a_new_session()
        {
            var t = new CompanyActivityTracker();
            t.Hit(3, 9, T0);
            t.Hit(3, 9, T0.AddMinutes(10));
            t.Hit(3, 9, T0.AddMinutes(39));            // 29 minutes after the last: same session
            t.Hit(3, 9, T0.AddMinutes(70));            // 31 minutes of quiet: a new one
            t.Hit(4, 9, T0.AddMinutes(70));            // another company: its own session

            var rows = t.Drain(T0.AddMinutes(71)).OrderBy(r => r.CompanyId).ToList();
            Assert.Equal(2, rows.Count);
            Assert.Equal(new CompanyActivityRow(3, 9, "2026-12-08", T0, T0.AddMinutes(70), 4, 2), rows[0]);
            Assert.Equal((1, 1), (rows[1].Requests, rows[1].Sessions));
            Assert.Empty(t.Drain(T0.AddMinutes(72)));  // handed out once
        }

        [Fact]
        public void A_session_goes_on_over_a_flush_but_not_after_the_gap()
        {
            var t = new CompanyActivityTracker();
            t.Hit(3, 9, T0);
            t.Drain(T0.AddMinutes(1));
            t.Hit(3, 9, T0.AddMinutes(5));
            Assert.Equal(0, Assert.Single(t.Drain(T0.AddMinutes(6))).Sessions);
            t.Drain(T0.AddMinutes(40));                // forgets the quiet user
            t.Hit(3, 9, T0.AddMinutes(41));
            Assert.Equal(1, Assert.Single(t.Drain(T0.AddMinutes(42))).Sessions);
        }

        [Fact]
        public void Work_over_midnight_is_kept_per_day_and_rows_not_written_are_tried_again()
        {
            var t = new CompanyActivityTracker();
            var night = new DateTime(2026, 12, 8, 23, 55, 0);
            t.Hit(3, 9, night);
            t.Hit(3, 9, night.AddMinutes(10));
            var rows = t.Drain(night.AddMinutes(11));
            Assert.Equal(new[] { "2026-12-08", "2026-12-09" }, rows.Select(r => r.Day).OrderBy(d => d));

            t.Return(rows);
            t.Hit(3, 9, night.AddMinutes(12));
            var again = t.Drain(night.AddMinutes(13)).Single(r => r.Day == "2026-12-09");
            Assert.Equal(2, again.Requests);
        }

        [Fact]
        public void No_company_or_no_user_is_not_counted()
        {
            var t = new CompanyActivityTracker();
            t.Hit(0, 9, T0);
            t.Hit(3, 0, T0);
            Assert.Empty(t.Drain(T0));
        }

        [Fact]
        public void The_rows_go_to_the_database_with_the_names_its_procedure_reads()
        {
            var json = JsonSerializer.Serialize(new[] { new CompanyActivityRow(3, 9, "2026-12-08", T0, T0, 1, 1) }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            var names = Regex.Matches(Proc("sp_CompanyActivity_Record"), @"'\$\.(\w+)'").Select(m => m.Groups[1].Value).ToList();
            Assert.Equal(7, names.Count);
            foreach (var name in names) Assert.Contains($"\"{name}\":", json);
        }

        // ── the rules ────────────────────────────────────────────────────

        [Fact]
        public void The_night_collects_the_last_three_days_after_half_past_one_india_time()
        {
            Assert.Empty(UsageRules.DaysToCollect(new DateTime(2026, 12, 8, 19, 59, 0)));        // 01:29 in India
            Assert.Equal(new[] { new DateOnly(2026, 12, 6), new DateOnly(2026, 12, 7), new DateOnly(2026, 12, 8) },
                         UsageRules.DaysToCollect(new DateTime(2026, 12, 8, 20, 0, 0)));           // 01:30 on the 9th
        }

        [Theory]
        [InlineData("Active", -20, null, 0, 0, "NoActivity")]
        [InlineData("Suspended", -20, null, 0, 0, null)]
        [InlineData("Active", -1, 5, 2, 10, "Falling")]
        [InlineData("Active", -1, 5, 6, 10, null)]                // fell, but less than half
        [InlineData("Active", -1, 20, 2, 10, null)]               // the trial ends later
        [InlineData("Active", -1, null, 0, 10, null)]             // not on trial
        public void A_tenant_is_at_risk_when_idle_two_weeks_or_falling_before_its_trial_ends(string status, int lastDays, int? trialDays, int s7, int before, string? risk)
        {
            var now = T0;
            Assert.Equal(risk, UsageRules.Risk(status, now.AddDays(lastDays), now.AddDays(-60),
                                               trialDays is { } d ? DateOnly.FromDateTime(now).AddDays(d) : null, s7, before, now));
        }

        [Fact]
        public void The_database_uses_the_same_risk_rule()
        {
            var list = Proc("sp_TenantHealth_List");
            Assert.Contains("DATEADD(DAY, -14, @Now)", list);
            Assert.Contains("DATEADD(DAY, 7, @Today)", list);
            Assert.Contains("h.Sessions7 * 2 <= h.SessionsBefore7", list);
            Assert.Contains("WHEN h.Status = N'Suspended' THEN NULL", list);
        }

        // ── the middleware ───────────────────────────────────────────────

        private static async Task<CompanyActivityTracker> Request(string path, int companyId, int mainUserId, string method = "GET")
        {
            var tracker = new CompanyActivityTracker();
            var services = new ServiceCollection().AddScoped(_ => new TenantContext { CompanyId = companyId, MainUserId = mainUserId }).BuildServiceProvider();
            var ctx = new DefaultHttpContext { RequestServices = services.CreateScope().ServiceProvider };
            ctx.Request.Method = method;
            ctx.Request.Path = path;
            var called = false;
            await new CompanyActivityMiddleware(_ => { called = true; return Task.CompletedTask; }, tracker).InvokeAsync(ctx);
            Assert.True(called);
            return tracker;
        }

        [Fact]
        public async Task A_request_of_a_company_user_is_counted_and_others_are_not()
        {
            Assert.Single((await Request("/api/tickets", 3, 9)).Drain(DateTime.UtcNow.AddMinutes(330)));
            Assert.Empty((await Request("/api/tickets", 0, 9)).Drain(DateTime.UtcNow));       // platform or not signed in
            Assert.Empty((await Request("/api/tickets", 3, 0)).Drain(DateTime.UtcNow));       // a customer of the portal
            Assert.Empty((await Request("/hubs/notifications", 3, 9)).Drain(DateTime.UtcNow));
            Assert.Empty((await Request("/api/tickets", 3, 9, "OPTIONS")).Drain(DateTime.UtcNow));
        }

        [Fact]
        public void The_counter_runs_after_a_suspended_company_is_refused()
        {
            var program = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Program.cs"));
            Assert.True(program.IndexOf("UseMiddleware<CompanyActivityMiddleware>", StringComparison.Ordinal)
                        > program.IndexOf("UseMiddleware<EntitlementMiddleware>", StringComparison.Ordinal));
        }

        // ── the collector ────────────────────────────────────────────────

        private sealed class FakeStore : ITenantUsageStore
        {
            public List<UsageTarget> Targets = new();
            public readonly List<(int Company, CompanyDayCounts? Counts, string? Error)> Saved = new();
            public Task RecordAsync(IReadOnlyList<CompanyActivityRow> rows) => Task.CompletedTask;
            public Task<IReadOnlyList<UsageTarget>> PendingAsync(DateOnly day) => Task.FromResult<IReadOnlyList<UsageTarget>>(Targets);
            public Task SaveAsync(int companyId, DateOnly day, CompanyDayCounts? counts, string? error)
            { lock (Saved) Saved.Add((companyId, counts, error)); return Task.CompletedTask; }
            public Task<int> PurgeAsync() => Task.FromResult(0);
        }

        private sealed class FakeReader : ICompanyUsageReader
        {
            public Task<CompanyDayCounts> ReadAsync(string cs, int companyId, DateOnly day, CancellationToken ct)
                => cs == "down" ? throw new InvalidOperationException("Server=x;Password=Secret#1") : Task.FromResult(new CompanyDayCounts(companyId, 1, 0, 12.5m));
        }

        [Fact]
        public async Task Each_company_is_saved_once_and_a_database_that_cannot_be_read_says_why()
        {
            var store = new FakeStore { Targets = { new(3, "KM01", "ok"), new(4, "NW01", "down"), new(5, "SU01", null), new(6, "TT01", "") } };
            var (saved, failed) = await new TenantUsageCollector(store, new FakeReader()).RunDayAsync(new DateOnly(2026, 12, 7), CancellationToken.None);

            Assert.Equal((4, 2), (saved, failed));
            var byId = store.Saved.ToDictionary(s => s.Company);
            Assert.Equal(new CompanyDayCounts(3, 1, 0, 12.5m), byId[3].Counts);
            Assert.Equal("InvalidOperationException", byId[4].Error);            // never the message, it may hold a password
            Assert.Null(byId[4].Counts);
            Assert.Equal((null, null), (byId[5].Counts, byId[5].Error));           // no database yet: activity only
            Assert.NotNull(byId[6].Error);
        }

        [Fact]
        public void The_company_database_is_read_only_for_that_company_and_complaints_in_utc()
        {
            var sql = SqlCompanyUsageReader.Sql;
            Assert.Equal(3, Regex.Matches(sql, @"CompanyId = @C\b").Count);
            Assert.Contains("CreatedAt >= DATEADD(MINUTE, -330, @From)", sql);
            Assert.DoesNotMatch(@"(?i)\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b", sql);
        }

        // ── the controller and the script ────────────────────────────────

        [Fact]
        public void Tenant_health_needs_a_platform_user_with_tenants_view()
        {
            var t = typeof(PlatformTenantHealthController);
            Assert.Equal(PlatformAuthDefaults.Scheme, t.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal("api/sa/tenant-health", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(t.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.view");
        }

        [Fact]
        public void The_script_only_adds()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            foreach (var table in new[] { "CompanyUserActivity", "TenantUsageDaily" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('dbo.Companies', 'LastActivityAt') IS NULL", sql);
            Assert.Contains("NOT EXISTS (SELECT 1 FROM dbo.TenantUsageDaily u WHERE u.CompanyId = c.CompanyId AND u.UsageDate = @Day)", Proc("sp_TenantUsage_Pending"));
        }

        // ── on a real database (LocalDB; only when EZ_LOCALDB_TESTS=1) ──

        [Fact]
        public async Task On_a_real_database_the_day_is_counted_in_india_time_for_one_company()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            var db = "EZUSE_" + Guid.NewGuid().ToString("N")[..8];
            var master = @"Server=(localdb)\MSSQLLocalDB;Database=master;Integrated Security=true;TrustServerCertificate=true;Pooling=false";
            var cs = new SqlConnectionStringBuilder(master) { InitialCatalog = db }.ConnectionString;
            await Exec(master, $"CREATE DATABASE [{db}];");
            try
            {
                await Exec(cs, "CREATE TABLE dbo.Complaints (Id INT IDENTITY, CompanyId INT, CreatedAt DATETIME2(0));");
                await Exec(cs, "CREATE TABLE dbo.SalesOrders (Id INT IDENTITY, CompanyId INT, CreatedAt DATETIME2(0));");
                await Exec(cs, @"
-- the 7th in India is 6th 18:30 to 7th 18:30 in UTC
INSERT dbo.Complaints (CompanyId, CreatedAt) VALUES (3, '2026-12-06 18:30'), (3, '2026-12-07 18:29'), (3, '2026-12-07 18:30'), (3, '2026-12-06 18:29'), (4, '2026-12-07 10:00');
INSERT dbo.SalesOrders (CompanyId, CreatedAt) VALUES (3, '2026-12-07 00:00'), (3, '2026-12-07 23:59'), (3, '2026-12-08 00:00'), (4, '2026-12-07 12:00');");
                var counts = await new SqlCompanyUsageReader().ReadAsync(cs, 3, new DateOnly(2026, 12, 7), CancellationToken.None);
                Assert.Equal((2, 2, 0), (counts.NewComplaints, counts.NewSalesOrders, counts.NewLeads));   // no crm.Leads table: 0
                Assert.True(counts.DbSizeMb > 0);
            }
            finally
            {
                SqlConnection.ClearAllPools();
                await Exec(master, $"IF DB_ID(N'{db}') IS NOT NULL BEGIN ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]; END");
            }

            static async Task Exec(string connection, string sql)
            {
                await using var conn = new SqlConnection(connection);
                await conn.OpenAsync();
                await using var cmd = new SqlCommand(sql, conn);
                await cmd.ExecuteNonQueryAsync();
            }
        }
    }
}
