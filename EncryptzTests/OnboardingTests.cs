using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: the onboarding checklist (MainDB 56).</summary>
    public class OnboardingTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "56_Onboarding_Checklist.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── the rules ────────────────────────────────────────────────────

        [Fact]
        public void Five_steps_in_order_and_the_logo_counts_only_with_the_details()
        {
            var steps = OnboardingRules.Checklist(true, false, true, false, false, false);
            Assert.Equal(new[] { "details", "branch", "user", "catalogue", "work" }, steps.Select(s => s.Key));
            Assert.False(steps[0].Done);
            Assert.Equal(1, OnboardingRules.Done(steps));
            Assert.Equal(5, OnboardingRules.Done(OnboardingRules.Checklist(true, true, true, true, true, true)));
            Assert.All(steps, s => Assert.StartsWith("/", s.Link));
        }

        [Fact]
        public void A_view_is_complete_when_every_step_is_done()
        {
            var row = new OnboardingRow { HasLogo = true, HasDetails = true, HasBranch = true, HasUser = true, HasCatalogue = true, HasFirstWork = true };
            Assert.True(OnboardingService.View(row).Completed);
            row.HasFirstWork = false;
            var view = OnboardingService.View(row);
            Assert.False(view.Completed);
            Assert.Equal(4, view.Done);
            Assert.Equal(5, view.Total);
        }

        // ── the runner and the service ───────────────────────────────────

        private sealed class FakeStore : IOnboardingStore
        {
            public List<OnboardingTarget> Due = new();
            public OnboardingRow? Row = new() { CompanyId = 3 };
            public readonly List<(int Company, OnboardingFacts? Facts, string? Error)> Saved = new();
            public readonly List<int?> DueAsked = new();
            public Task<IReadOnlyList<OnboardingTarget>> DueAsync(int take, int? companyId = null)
            { DueAsked.Add(companyId); return Task.FromResult<IReadOnlyList<OnboardingTarget>>(Due); }
            public Task SaveAsync(int companyId, OnboardingFacts? facts, string? error) { lock (Saved) Saved.Add((companyId, facts, error)); return Task.CompletedTask; }
            public Task<OnboardingRow?> GetAsync(int companyId) => Task.FromResult(Row);
            public Task<ApiResponse<int>> DismissAsync(int companyId, int userId) => Task.FromResult(ApiResponse<int>.Ok(0));
            public Task<List<OnboardingTrialRow>> TrialsAsync(int? partnerId) => Task.FromResult(new List<OnboardingTrialRow>());
        }

        private sealed class FakeReader : IOnboardingFactsReader
        {
            public Task<OnboardingFacts> ReadAsync(string cs, int companyId, CancellationToken ct)
                => cs == "down" ? throw new InvalidOperationException("Server=x;Password=Secret#1") : Task.FromResult(new OnboardingFacts(true, true, false, true));
        }

        [Fact]
        public async Task Each_company_is_saved_and_one_that_cannot_be_read_keeps_its_steps_without_secrets()
        {
            var store = new FakeStore { Due = { new(1, "A", "ok"), new(2, "B", "down"), new(3, "C", "") } };
            var (read, failed) = await new OnboardingRunner(store, new FakeReader()).RunDueAsync(CancellationToken.None);
            Assert.Equal((1, 2), (read, failed));
            Assert.Equal(new OnboardingFacts(true, true, false, true), store.Saved.Single(s => s.Company == 1).Facts);
            var down = store.Saved.Single(s => s.Company == 2);
            Assert.Null(down.Facts);
            Assert.DoesNotContain("Secret", down.Error);
            Assert.Contains("password", store.Saved.Single(s => s.Company == 3).Error);
        }

        [Fact]
        public async Task An_administrators_visit_reads_again_when_the_steps_are_old_and_a_member_sees_nothing()
        {
            var store = new FakeStore { Due = { new(3, "KM01", "ok") } };
            var service = new OnboardingService(store, new OnboardingRunner(store, new FakeReader()));

            Assert.Null((await service.ForCompany(3, isAdmin: false)).Data);
            Assert.Empty(store.DueAsked);

            var view = (await service.ForCompany(3, isAdmin: true)).Data!;
            Assert.Equal(new int?[] { 3 }, store.DueAsked);            // never read: read now
            Assert.Single(store.Saved);

            store.Row = new OnboardingRow { CompanyId = 3, CheckedAt = UsageRules.IndiaNow(DateTime.UtcNow).AddMinutes(-2) };
            await service.ForCompany(3, isAdmin: true);
            Assert.Single(store.DueAsked);                                // fresh: not read again

            store.Row = new OnboardingRow { CompanyId = 3, DismissedAt = DateTime.Today };
            Assert.True((await service.ForCompany(3, isAdmin: true)).Data!.Dismissed);
            Assert.Single(store.DueAsked);                                // hidden: not read
        }

        // ── the controllers and the script ───────────────────────────────

        [Fact]
        public void The_trials_need_tenants_view()
        {
            var t = typeof(PlatformOnboardingController);
            Assert.Equal("api/sa/onboarding", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Contains(t.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.view");
            Assert.Equal("api/company/onboarding", typeof(CompanyOnboardingController).GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.False(SupportAccessRules.AllowedOutside(nameof(CompanyOnboardingController), "Get", "GET"));   // not in a support session
        }

        [Fact]
        public void The_script_only_adds_and_an_unreadable_database_keeps_the_steps()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            Assert.Contains("OBJECT_ID('dbo.SupportAccessGrants') IS NULL", sql);
            var save = Proc("sp_Onboarding_Save");
            Assert.Contains("HasLogo      = ISNULL(@HasLogo, o.HasLogo)", save);
            Assert.Contains("StepsDone = 5 AND CompletedAt IS NULL", save);
            Assert.Contains("DATEADD(HOUR, -6, @Now)", Proc("sp_Onboarding_Due"));
            Assert.Contains("ORDER BY ISNULL(o.StepsDone, 0), t.TrialEndsOn", Proc("sp_Onboarding_Trials"));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_only_the_companys_own_rows_count_and_missing_tables_are_not_an_error()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZOB_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
            async Task Exec(string connection, string sql)
            {
                await using var c = new SqlConnection(connection);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await cmd.ExecuteNonQueryAsync();
            }
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var reader = new SqlOnboardingFactsReader();
                Assert.Equal(new OnboardingFacts(false, false, false, false), await reader.ReadAsync(cs, 3, CancellationToken.None));

                await Exec(cs, @"
CREATE TABLE dbo.SystemSettings (SettingKey NVARCHAR(100), SettingValue NVARCHAR(MAX));
CREATE TABLE dbo.Locations (LocationId INT IDENTITY, CompanyId INT, IsActive BIT);
CREATE TABLE dbo.Technicians (TechnicianId INT IDENTITY, CompanyId INT, IsActive BIT);
CREATE TABLE dbo.Complaints (ComplaintId INT IDENTITY, CompanyId INT);
CREATE TABLE dbo.ProductMaster (ProductMasterId INT IDENTITY);   -- an older database: no CompanyId
INSERT INTO dbo.SystemSettings VALUES (N'Print.CompanyLogo', N'data:image/png;base64,iVBORw0KGgo=');
INSERT INTO dbo.Locations (CompanyId, IsActive) VALUES (3, 1), (5, 1);
INSERT INTO dbo.Technicians (CompanyId, IsActive) VALUES (5, 1), (3, 0);
INSERT INTO dbo.Complaints (CompanyId) VALUES (5);");
                Assert.Equal(new OnboardingFacts(true, true, false, false), await reader.ReadAsync(cs, 3, CancellationToken.None));
                Assert.Equal(new OnboardingFacts(true, true, true, true), await reader.ReadAsync(cs, 5, CancellationToken.None));
            }
            finally
            {
                SqlConnection.ClearAllPools();
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]");
            }
        }
    }
}
