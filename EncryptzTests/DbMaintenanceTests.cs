using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using Xunit;

namespace EncryptzTests
{
    /// <summary>DB maintenance in the platform console (MainDB 81): updates, the log and the tools.</summary>
    public class DbMaintenanceTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "81_Db_Maintenance.sql"));

        [Theory]
        [InlineData("Published", null, true)]
        [InlineData("WithDrafts", null, true)]
        [InlineData("UpTo", 55, true)]
        [InlineData("UpTo", null, false)]
        [InlineData("UpTo", 0, false)]
        [InlineData("Everything", null, false)]
        [InlineData(null, null, false)]
        public void An_update_needs_a_known_mode_and_for_UpTo_a_number(string? mode, int? upTo, bool ok)
            => Assert.Equal(ok, DbMaintenanceRules.StartProblem(mode, upTo, new[] { 1 }) == null);

        [Fact]
        public void An_update_needs_at_least_one_company_and_not_too_many()
        {
            Assert.NotNull(DbMaintenanceRules.StartProblem("Published", null, Array.Empty<int>()));
            Assert.NotNull(DbMaintenanceRules.StartProblem("Published", null, new[] { 0, -3 }));
            Assert.Null(DbMaintenanceRules.StartProblem("Published", null, new[] { 5, 5 }));
            Assert.NotNull(DbMaintenanceRules.StartProblem("Published", null, Enumerable.Range(1, DbMaintenanceRules.MaxCompanies + 1).ToArray()));
        }

        [Fact]
        public void Only_tested_drafts_are_published_first_oldest_first()
        {
            var ids = DbMaintenanceRules.DraftsToPublish(new[]
            {
                (9, "Draft", true), (4, "Draft", true), (5, "Draft", false), (6, "Published", true), (7, "Retired", true)
            });
            Assert.Equal(new[] { 4, 9 }, ids);
        }

        [Fact]
        public void Every_tool_has_fixed_sql_and_only_file_sizes_does_not_change_the_database()
        {
            foreach (var tool in DbMaintenanceRules.Tools) Assert.False(string.IsNullOrWhiteSpace(DbMaintenanceRules.Sql(tool)));
            Assert.Null(DbMaintenanceRules.Sql("drop_database"));
            Assert.Null(DbMaintenanceRules.Sql(null));
            Assert.False(DbMaintenanceRules.Changes(DbMaintenanceRules.FileSizes));
            Assert.True(DbMaintenanceRules.Changes(DbMaintenanceRules.Rebuild));
            // the tools work in the database the connection names: none chooses or names another one
            foreach (var tool in DbMaintenanceRules.Tools)
            {
                var sql = DbMaintenanceRules.Sql(tool)!;
                Assert.DoesNotContain("USE ", sql, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("RECOVERY", sql, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("DROP", sql, StringComparison.OrdinalIgnoreCase);
            }
        }

        [Fact]
        public void The_script_only_adds_and_is_safe_to_run_again()
        {
            var sql = Script();
            Assert.Contains("IF OBJECT_ID('dbo.DbMaintenanceUpdates') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('dbo.DbScriptRuns', 'UpdateId') IS NULL", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.Contains("AFTER 80_Db_Script_Numbers.sql", sql);
        }

        [Fact]
        public void The_runner_takes_an_update_run_only_after_the_earlier_ones_and_skips_a_company_that_failed()
        {
            var sql = Script();
            // claim: an update's run waits for its earlier runs
            Assert.Contains("e.UpdateId = r.UpdateId AND e.RunId < r.RunId AND e.Status IN ('Queued', 'Running')", sql);
            // begin: a company whose earlier script failed or was not run does not get the later ones
            Assert.Contains("e.Status = 'Failed'", sql);
            Assert.Contains("Not run: ", sql);
            // the runs of an update go on with the next company after a failure
            Assert.Contains("VALUES (@ScriptId, @Sum, 'Selected', 0, @RequestedBy, @UpdateId)", sql);
            // only one run on the companies at a time
            Assert.Contains("A run on the companies is not finished yet", sql);
        }

        [Fact]
        public void The_controller_asks_for_the_right_permissions_and_the_code()
        {
            var type = typeof(PlatformDbMaintenanceController);
            Assert.Contains(type.GetCustomAttributes<PlatformPermissionAttribute>(), a => a.Permission == "scripts.run");
            Assert.NotNull(type.GetMethod("Start")!.GetCustomAttribute<PlatformStepUpAttribute>());
            var tool = type.GetMethod("Tool")!;
            Assert.NotNull(tool.GetCustomAttribute<PlatformStepUpAttribute>());
            Assert.Contains(tool.GetCustomAttributes<PlatformPermissionAttribute>(), a => a.Permission == "tenants.database");
            Assert.Contains(type.GetMethod("Files")!.GetCustomAttributes<PlatformPermissionAttribute>(), a => a.Permission == "tenants.database");
        }
    }
}
