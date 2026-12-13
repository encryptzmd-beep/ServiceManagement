using System.Data;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 69 and the API: the overview dashboard of the platform console.</summary>
    public class PlatformOverviewTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "69_Platform_Overview.sql")).Replace("\r\n", "\n");
        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_script_only_adds_and_is_safe_to_re_run()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\b(DROP|ALTER)\s+(TABLE|COLUMN|DATABASE)\b|\bCREATE\s+TABLE\b|\bDELETE\b|\bUPDATE\s+dbo\.", sql);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SupportTickets_Created'", sql);
            Assert.NotEmpty(Proc(sql, "sp_PlatformOverview"));
        }

        [Fact]
        public void The_overview_leaves_deleted_tenants_out_and_follows_the_filters()
        {
            var p = Proc(Script(), "sp_PlatformOverview");
            Assert.Contains("ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')", p);
            Assert.Contains("(@PartnerId IS NULL OR c.PartnerId = @PartnerId)", p);
            Assert.Contains("(@PartnerId IS NULL OR p.PartnerId = @PartnerId)", p);
            // every ticket figure is of a tenant in scope
            Assert.DoesNotMatch(@"FROM dbo\.SupportTickets x\s+WHERE", p);
            // eight result sets, as PlatformOverviewService.Assemble reads them
            Assert.Equal(8, Regex.Matches(p, @"(?m)^\s*-- \d ").Count);
        }

        [Fact]
        public void The_list_procedure_keeps_every_old_tile_and_adds_three()
        {
            var p = Proc(Script(), "sp_PlatformDashboard_List");
            foreach (var tile in BillingRules.DashboardTiles)
                Assert.Contains($"N'{tile}'", p);
            Assert.Equal(new[] { "Expiring30", "NewThisMonth", "TrialsRunning" }, BillingRules.DashboardTiles.Skip(9));
            Assert.Equal(3, Regex.Matches(p, Regex.Escape("ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')")).Count);
        }

        [Fact]
        public void Any_platform_user_may_open_it_without_a_permission_on_the_endpoint()
        {
            var t = typeof(PlatformOverviewController);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(PlatformAuthDefaults.Scheme, t.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.Null(t.GetCustomAttribute<PlatformPermissionAttribute>());
            Assert.Null(t.GetMethod("Get")!.GetCustomAttribute<AllowAnonymousAttribute>());
        }

        private static DataSet Sample()
        {
            var ds = new DataSet();
            var f = new DataTable();
            foreach (var c in new[] { "NewThisMonth", "TrialsRunning", "Expiring30", "TicketsNew", "TicketsUrgentNew", "TicketsUnassigned",
                                      "TicketsOpen", "TicketsOpened7", "TicketsOpenedBefore7", "ActiveUsers7", "ActiveUsersBefore7" })
                f.Columns.Add(c, typeof(int));
            f.Columns.Add("ReceivedLastMonth", typeof(decimal));
            f.Columns.Add("Today", typeof(DateTime));
            var r = f.NewRow();
            r["NewThisMonth"] = 3; r["TrialsRunning"] = 5; r["Expiring30"] = 2; r["TicketsNew"] = 4; r["TicketsUrgentNew"] = 1;
            r["TicketsUnassigned"] = 2; r["TicketsOpen"] = 7; r["TicketsOpened7"] = 6; r["TicketsOpenedBefore7"] = 3;
            r["ActiveUsers7"] = 40; r["ActiveUsersBefore7"] = 35; r["ReceivedLastMonth"] = 1200m; r["Today"] = new DateTime(2026, 12, 12);
            f.Rows.Add(r);
            ds.Tables.Add(f);
            var money = new DataTable(); money.Columns.Add("Month", typeof(DateTime)); money.Columns.Add("Amount", typeof(decimal));
            money.Rows.Add(new DateTime(2026, 12, 1), 500m); ds.Tables.Add(money);
            var news = new DataTable(); news.Columns.Add("Month", typeof(DateTime)); news.Columns.Add("Tenants", typeof(int));
            news.Rows.Add(new DateTime(2026, 12, 1), 3); ds.Tables.Add(news);
            var weeks = new DataTable(); weeks.Columns.Add("WeekStart", typeof(DateTime)); weeks.Columns.Add("Opened", typeof(int)); weeks.Columns.Add("Resolved", typeof(int));
            weeks.Rows.Add(new DateTime(2026, 12, 7), 6, 2); ds.Tables.Add(weeks);
            var states = new DataTable(); states.Columns.Add("State"); states.Columns.Add("Tenants", typeof(int));
            states.Rows.Add("Paid", 9); ds.Tables.Add(states);
            var mods = new DataTable(); mods.Columns.Add("ModuleName"); mods.Columns.Add("Subscriptions", typeof(int));
            mods.Rows.Add("Service Management", 9); ds.Tables.Add(mods);
            var ending = new DataTable(); ending.Columns.Add("CompanyId", typeof(int)); ending.Columns.Add("CompanyName"); ending.Columns.Add("State");
            ending.Rows.Add(11, "Meera Home Appliances", "Grace"); ds.Tables.Add(ending);
            var tickets = new DataTable(); tickets.Columns.Add("TicketId", typeof(int)); tickets.Columns.Add("TicketNo"); tickets.Columns.Add("PlatformUnread", typeof(bool));
            tickets.Rows.Add(5, "SUP-000005", true); ds.Tables.Add(tickets);
            return ds;
        }

        [Fact]
        public void Assemble_fills_each_block_from_its_result_set()
        {
            var tiles = new PlatformDashboardTiles { ActiveTenants = 20, InGrace = 1, TrialsEnding = 2, UpgradeRequests = 3, ProvisionFailed = 0, ReceivedThisMonth = 500m };
            var o = PlatformOverviewService.Assemble(Sample(), tiles, 4, new OverviewAccess(true, true, true));

            Assert.Equal(new DateTime(2026, 12, 12), o.Today);
            Assert.Equal(20, o.Tenants!.ActiveTenants);
            Assert.Equal(3, o.Tenants.NewThisMonth);
            Assert.Equal(2, o.Tenants.Expiring30);
            Assert.Equal(4, o.Tenants.AtRisk);
            Assert.Equal("Paid", o.Tenants.ByState.Single().State);
            Assert.Equal("Meera Home Appliances", o.Tenants.EndingSoon.Single().CompanyName);
            Assert.Equal(500m, o.Money!.ReceivedThisMonth);
            Assert.Equal(1200m, o.Money.ReceivedLastMonth);
            Assert.Single(o.Money.ByMonth);
            Assert.Equal(4, o.Support!.New);
            Assert.Equal(1, o.Support.UrgentNew);
            Assert.Equal(7, o.Support.Open);
            Assert.Equal(6, o.Support.ByWeek.Single().Opened);
            Assert.True(o.Support.Latest.Single().PlatformUnread);
        }

        [Theory]
        [InlineData(true, false, false)]
        [InlineData(false, true, false)]
        [InlineData(false, false, true)]
        public void A_block_without_its_permission_is_left_out(bool tenants, bool money, bool support)
        {
            var o = PlatformOverviewService.Assemble(Sample(), new PlatformDashboardTiles(), 0, new OverviewAccess(tenants, money, support));
            Assert.Equal(tenants, o.Tenants != null);
            Assert.Equal(money, o.Money != null);
            Assert.Equal(support, o.Support != null);
        }
    }
}
