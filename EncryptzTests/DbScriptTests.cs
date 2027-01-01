using System.Collections.Concurrent;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 5: company database scripts (registry, test run, publish, runs, schema history).</summary>
    public class DbScriptTests
    {
        [Fact]
        public void The_dev_database_script_reads_the_scripts_as_utf_8()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "tools", "dev-db"))) dir = dir.Parent;
            var js = File.ReadAllText(Path.Combine(dir!.FullName, "tools", "dev-db", "build-dev-db.js"));
            Assert.Contains("['-S', SERVER, '-b', '-I', '-f', '65001', ...a]", js);     // else "›" is stored as three wrong characters
        }

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string MainScript() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "49_Db_Scripts.sql"));
        private static string HistoryScript() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", "54_Schema_History.sql"));

        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── checksums and keys ───────────────────────────────────────────

        [Fact]
        public void The_checksum_ignores_line_endings_a_byte_order_mark_and_blanks_at_the_end()
        {
            var a = DbScriptRules.Checksum("SELECT 1;\nGO\n");
            Assert.Equal(64, a.Length);
            Assert.Matches("^[0-9a-f]{64}$", a);
            Assert.Equal(a, DbScriptRules.Checksum("\uFEFFSELECT 1;\r\nGO\r\n\r\n   "));
            Assert.NotEqual(a, DbScriptRules.Checksum("SELECT 2;\nGO\n"));
            Assert.Equal(DbScriptRules.Checksum(""), DbScriptRules.Checksum(null));
        }

        [Theory]
        [InlineData("54_Schema_History", true, 54)]
        [InlineData("120_Add_Notes", true, 120)]
        [InlineData("5_Too_Short", false, 0)]
        [InlineData("54-Schema", false, 0)]
        [InlineData("54_Has Space", false, 0)]
        [InlineData("", false, 0)]
        public void A_key_is_the_number_and_a_name(string key, bool valid, int number)
        {
            Assert.Equal(valid, DbScriptRules.IsKey(key));
            Assert.Equal(number, DbScriptRules.NumberOf(key));
        }

        [Theory]
        [InlineData("10_Branch_Access.sql", "10_Branch_Access")]
        [InlineData("54_Schema_History.sql", "54_Schema_History")]
        [InlineData("100_Finance_Sales_Return.sql", "100_Finance_Sales_Return")]   // after 99 the numbers have three digits
        [InlineData("101_Finance_Gst_Registers.sql", "101_Finance_Gst_Registers")]
        [InlineData("102_Finance_Stock_Summary.sql", "102_Finance_Stock_Summary")]
        [InlineData("103_Finance_Closing_Stock.sql", "103_Finance_Closing_Stock")]
        [InlineData("104_Finance_Physical_Stock.sql", "104_Finance_Physical_Stock")]
        [InlineData("105_Finance_Godown_Transfer.sql", "105_Finance_Godown_Transfer")]
        [InlineData("106_Finance_Stock_Journal.sql", "106_Finance_Stock_Journal")]
        [InlineData("107_Finance_Bom.sql", "107_Finance_Bom")]
        [InlineData("108_Finance_Branch_Transfer.sql", "108_Finance_Branch_Transfer")]
        [InlineData("109_Finance_Delivery_Note_Rate_Gst.sql", "109_Finance_Delivery_Note_Rate_Gst")]
        [InlineData("110_Finance_One_Lock_Order.sql", "110_Finance_One_Lock_Order")]
        [InlineData("111_Finance_Returns_Bills_In_Use.sql", "111_Finance_Returns_Bills_In_Use")]
        [InlineData("112_Finance_Job_Work.sql", "112_Finance_Job_Work")]
        [InlineData("113_Finance_Batch_Expiry.sql", "113_Finance_Batch_Expiry")]
        [InlineData("114_Finance_Serial_Tracking.sql", "114_Finance_Serial_Tracking")]
        [InlineData("115_Finance_Stock_Analysis.sql", "115_Finance_Stock_Analysis")]
        [InlineData("116_Finance_Gross_Profit.sql", "116_Finance_Gross_Profit")]
        [InlineData("117_Finance_Project_Material.sql", "117_Finance_Project_Material")]
        [InlineData("118_Finance_Project_Statement.sql", "118_Finance_Project_Statement")]
        [InlineData("119_Finance_Gstr1.sql", "119_Finance_Gstr1")]
        [InlineData("120_Finance_Gstr3b.sql", "120_Finance_Gstr3b")]
        [InlineData("121_Finance_Gst_Filed.sql", "121_Finance_Gst_Filed")]
        [InlineData("122_Finance_Cancelled_Links.sql", "122_Finance_Cancelled_Links")]
        [InlineData("123_Complaint_Status_Text.sql", "123_Complaint_Status_Text")]
        [InlineData("124_Customer_Timeline.sql", "124_Customer_Timeline")]
        [InlineData("125_Internal_Note.sql", "125_Internal_Note")]
        [InlineData("126_Customer_My_Complaints.sql", "126_Customer_My_Complaints")]
        [InlineData("127_Customer_Claim_Account.sql", "127_Customer_Claim_Account")]
        [InlineData("128_Customer_Check_By_Mobile.sql", "128_Customer_Check_By_Mobile")]
        [InlineData("129_Finance_Hsn_Summary.sql", "129_Finance_Hsn_Summary")]
        [InlineData("130_Finance_Gstr2b.sql", "130_Finance_Gstr2b")]
        [InlineData("131_Finance_Bank_Reconciliation.sql", "131_Finance_Bank_Reconciliation")]
        [InlineData("132_Finance_Cheque_Register.sql", "132_Finance_Cheque_Register")]
        [InlineData("133_Finance_Number_Gaps.sql", "133_Finance_Number_Gaps")]
        [InlineData("134_Finance_Number_Year.sql", "134_Finance_Number_Year")]
        [InlineData("135_Finance_Start_Number.sql", "135_Finance_Start_Number")]
        [InlineData("136_Finance_Voucher_Audit.sql", "136_Finance_Voucher_Audit")]
        [InlineData("137_Finance_Approvals.sql", "137_Finance_Approvals")]
        [InlineData("138_Finance_Search.sql", "138_Finance_Search")]
        [InlineData("01_Initial_Schema.sql", null)]     // the base scripts are not company scripts
        [InlineData("readme.txt", null)]
        public void Only_numbered_files_from_10_up_are_company_scripts(string file, string? key)
            => Assert.Equal(key, DbScriptRules.KeyOfFile(file));

        [Fact]
        public void A_console_key_is_made_of_the_number_and_the_title()
        {
            Assert.Equal("55_Add_Customer_Notes", DbScriptRules.MakeKey(55, "add customer notes!"));
            Assert.Equal("56_Script", DbScriptRules.MakeKey(56, "  "));
            Assert.True(DbScriptRules.IsKey(DbScriptRules.MakeKey(57, new string('x', 300))));
        }

        [Fact]
        public void The_title_comes_from_the_header_line_after_the_dot()
        {
            Assert.Equal("Schema history", DbScriptRules.TitleOf("54_Schema_History", "/* =====\n   ProjectDB 54 · Schema history\n*/"));
            Assert.Equal("Branch Access", DbScriptRules.TitleOf("10_Branch_Access", "SELECT 1;"));
        }

        // ── what a script may not do ─────────────────────────────────────

        [Fact]
        public void Every_shipped_company_script_passes_the_checks()
        {
            var folder = Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB");
            var files = Directory.GetFiles(folder, "*.sql").Where(f => DbScriptRules.KeyOfFile(Path.GetFileName(f)) != null).ToList();
            Assert.Contains(files, f => f.EndsWith("54_Schema_History.sql"));
            foreach (var file in files)
                Assert.True(DbScriptRules.SafetyProblem(File.ReadAllText(file), "EncryptzMain") == null, Path.GetFileName(file));
        }

        [Theory]
        [InlineData("USE OtherDb;")]
        [InlineData("DROP DATABASE Acme;")]
        [InlineData("ALTER DATABASE CURRENT SET RECOVERY SIMPLE;")]
        [InlineData("EXEC xp_cmdshell 'dir';")]
        [InlineData("SELECT * FROM OPENROWSET('SQLNCLI', 'x', 'SELECT 1');")]
        [InlineData("EXEC sp_configure 'show advanced options', 1;")]
        [InlineData("BACKUP DATABASE x TO DISK = 'c:\\x.bak';")]
        [InlineData("CREATE LOGIN eve WITH PASSWORD = 'x';")]
        [InlineData("EXEC ('SELECT 1') AT LinkedSrv;")]
        [InlineData("SELECT * FROM OtherDb.dbo.Customers;")]
        [InlineData("SELECT * FROM [Other Db].[dbo].[Customers];")]
        [InlineData("SELECT * FROM OtherDb..Customers;")]
        [InlineData("SELECT * FROM EncryptzMain.dbo.Companies;")]
        [InlineData("SELECT * FROM [EncryptzMain].sys.tables;")]
        public void A_script_may_not_leave_its_own_database(string body)
            => Assert.NotNull(DbScriptRules.SafetyProblem(body, "EncryptzMain"));

        [Theory]
        [InlineData("SELECT c.Name FROM dbo.Customers c;")]
        [InlineData("SELECT dbo.Customers.Name FROM dbo.Customers;")]                   // schema.table.column
        [InlineData("-- USE OtherDb\nSELECT 1;")]                                        // in a comment
        [InlineData("PRINT 'Run USE OtherDb first; OtherDb.dbo.X';")]                    // in a message
        [InlineData("/* DROP DATABASE x /* nested */ */ SELECT 1;")]
        [InlineData("IF OBJECT_ID('crm.Leads') IS NULL SELECT 1;")]
        [InlineData("SELECT COL_LENGTH('dbo.Customers', 'Notes');")]
        public void Ordinary_company_script_text_is_allowed(string body)
            => Assert.Null(DbScriptRules.SafetyProblem(body, "EncryptzMain"));

        [Fact]
        public void The_history_script_is_known_by_its_create_table()
        {
            Assert.True(DbScriptRules.CreatesHistoryTable(HistoryScript()));
            Assert.True(DbScriptRules.CreatesHistoryTable("CREATE TABLE [dbo].[SchemaHistory] (x INT);"));
            Assert.False(DbScriptRules.CreatesHistoryTable("-- CREATE TABLE dbo.SchemaHistory\nSELECT 1;"));
        }

        // ── the forms ────────────────────────────────────────────────────

        private static SaveDbScriptRequest Draft() => new()
        {
            ScriptKey = "55_Add_Customer_Notes", Title = "Add customer notes", RunOrder = 55,
            Body = "IF COL_LENGTH('dbo.Customers', 'Notes') IS NULL\n    ALTER TABLE dbo.Customers ADD Notes NVARCHAR(500) NULL;\nGO\n",
        };

        [Fact]
        public void A_draft_needs_a_title_and_safe_text_but_no_number_or_key()
        {
            Assert.Null(DbScriptRules.SaveProblem(Draft()));
            Assert.NotNull(DbScriptRules.SaveProblem(null));
            var d = Draft(); d.Title = " "; Assert.NotNull(DbScriptRules.SaveProblem(d));
            d = Draft(); d.RunOrder = 0; d.ScriptKey = ""; Assert.Null(DbScriptRules.SaveProblem(d));   // the number comes at publish
            d = Draft(); d.Body = "\r\n  "; Assert.Equal("Write the script.", DbScriptRules.SaveProblem(d));
            d = Draft(); d.Body = "SELECT * FROM EncryptzMain.dbo.Companies;"; Assert.NotNull(DbScriptRules.SaveProblem(d, "EncryptzMain"));
            d = Draft(); d.ScriptId = 7; Assert.Equal("Open the script again before saving.", DbScriptRules.SaveProblem(d));
            d.RowVer = "0x00000000000007D1"; Assert.Null(DbScriptRules.SaveProblem(d));
        }

        // ── the number is given at publish (MainDB 80) ─────────────────

        [Fact]
        public void A_published_draft_takes_the_next_number_after_every_published_and_shipped_one()
        {
            // drafts (below zero) do not count; shipped files do
            Assert.Equal(57, DbScriptRules.NextNumber(new[] { 10, 53, 56, -1, -2 }, new[] { 10, 54 }));
            Assert.Equal(55, DbScriptRules.NextNumber(new[] { -3 }, new[] { 10, 54 }));
            Assert.Equal(10, DbScriptRules.NextNumber(Array.Empty<int>(), Array.Empty<int>()));
            Assert.False(DbScriptRules.HasNumber(-4));
            Assert.True(DbScriptRules.HasNumber(57));
        }

        [Fact]
        public void The_published_key_is_the_number_and_the_title()
        {
            Assert.Equal("Customer_Notes_On_The_Ticket", DbScriptRules.Slug("customer notes on the ticket!"));
            Assert.Equal("57_Customer_Notes", DbScriptRules.MakeKey(57, "Customer notes"));
            Assert.True(DbScriptRules.IsKey("57_" + DbScriptRules.Slug(new string('x', 300))));
        }

        [Fact]
        public void A_database_that_ran_the_draft_with_the_same_text_has_the_published_script()
        {
            Assert.True(DbScriptRules.RanAsDraft(true, Sum.ToUpperInvariant(), Sum));
            Assert.False(DbScriptRules.RanAsDraft(true, "other", Sum));      // an older text of the draft: run the published one
            Assert.False(DbScriptRules.RanAsDraft(false, null, Sum));
        }

        private static string NumbersScript() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "80_Db_Script_Numbers.sql"));

        [Fact]
        public void Publish_numbers_the_draft_under_a_lock_and_moves_the_test_databases_to_the_new_key()
        {
            var publish = Proc(NumbersScript(), "sp_DbScript_Publish");
            Assert.Contains("TABLOCKX", publish);
            Assert.Contains("@MinNumber", publish);
            Assert.Contains("DraftKey = @Key", publish);
            Assert.Contains("UPDATE a SET ScriptKey = @NewKey", publish);
            Assert.Contains("c.IsTestDatabase = 1", publish);                 // still needs a test
            Assert.Contains("'script.publish'", publish);
            Assert.Contains("@Source = 'Console'", publish);                  // a shipped file keeps its number
        }

        [Fact]
        public void A_new_draft_has_no_number_and_a_draft_key()
        {
            var save = Proc(NumbersScript(), "sp_DbScript_Save");
            Assert.Contains("N'Draft_' + CAST(@ScriptId", save);
            Assert.Contains("MIN(RunOrder) < 0", save);
            Assert.DoesNotContain("RunOrder = @RunOrder", save);               // a change never touches the number
            Assert.DoesNotContain("ScriptKey = @ScriptKey", save);
            Assert.Contains("'script.create'", save);
        }

        [Fact]
        public void A_draft_is_deleted_with_its_test_runs_but_never_a_published_script()
        {
            var delete = Proc(NumbersScript(), "sp_DbScript_Delete");
            Assert.Contains("@Status <> 'Draft'", delete);
            Assert.Contains("Status IN ('Queued', 'Running')", delete);
            Assert.Contains("DELETE dbo.DbScriptRuns WHERE ScriptId = @ScriptId", delete);
            Assert.Contains("'script.delete'", delete);
        }

        [Fact]
        public void The_numbers_script_only_adds_and_is_safe_to_rerun()
        {
            var sql = NumbersScript();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER)\b", sql);
            Assert.Contains("IF COL_LENGTH('dbo.DbScripts', 'DraftKey') IS NULL", sql);
            Assert.Contains("RunOrder > 0", sql);                               // only drafts not converted yet
            Assert.Contains("s.DraftKey", Proc(sql, "sp_DbScriptRun_Claim"));
        }

        [Fact]
        public void A_test_run_is_on_one_database_and_a_run_needs_its_companies()
        {
            Assert.Null(DbScriptRules.RunProblem(new() { CompanyIds = new() { 3 } }, test: true));
            Assert.NotNull(DbScriptRules.RunProblem(new() { CompanyIds = new() { 3, 4 } }, test: true));
            Assert.NotNull(DbScriptRules.RunProblem(new() { CompanyIds = null }, test: true));
            Assert.Null(DbScriptRules.RunProblem(new() { Mode = "AllPending" }, test: false));
            Assert.Null(DbScriptRules.RunProblem(new() { Mode = "Selected", CompanyIds = new() { 3 } }, test: false));
            Assert.NotNull(DbScriptRules.RunProblem(new() { Mode = "Selected", CompanyIds = new() }, test: false));
            Assert.NotNull(DbScriptRules.RunProblem(new() { Mode = "Test", CompanyIds = new() { 3 } }, test: false));
            Assert.NotNull(DbScriptRules.RunProblem(new() { Mode = "Selected", CompanyIds = Enumerable.Range(1, 5001).ToList() }, test: false));
        }

        // ── what the runner does on one database ─────────────────────────

        private const string Sum = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        private const string Other = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

        [Fact]
        public void The_runner_runs_a_new_script_skips_one_it_had_and_refuses_another_version()
        {
            Assert.Equal("Run", DbScriptRules.Decide(true, false, null, null, Sum, false).Action);
            Assert.Equal("Skip", DbScriptRules.Decide(true, true, Sum, DateTime.UtcNow, Sum, false).Action);
            Assert.Equal("Skip", DbScriptRules.Decide(true, true, null, DateTime.UtcNow, Sum, false).Action);     // baseline row
            Assert.Equal("Refuse", DbScriptRules.Decide(true, true, Other, DateTime.UtcNow, Sum, false).Action);
            Assert.Equal("Run", DbScriptRules.Decide(true, true, Other, DateTime.UtcNow, Sum, false, testRun: true).Action);
        }

        [Fact]
        public void Without_a_history_only_the_history_script_runs()
        {
            Assert.Equal("Run", DbScriptRules.Decide(false, false, null, null, Sum, createsHistory: true).Action);
            var (action, message) = DbScriptRules.Decide(false, false, null, null, Sum, createsHistory: false);
            Assert.Equal("Refuse", action);
            Assert.Contains(DbScriptRules.HistoryScriptKey, message);
        }

        // ── the runner ───────────────────────────────────────────────────

        private sealed class FakeStore : IDbScriptRunStore
        {
            public ScriptRunClaim? Claim;
            public readonly ConcurrentDictionary<int, ScriptTargetResult> Finished = new();
            public readonly ConcurrentBag<int> Begun = new();
            public string? Reason = "-";
            public HashSet<int> Stopped = new();

            public Task<ScriptRunClaim?> ClaimAsync(Guid workerId) { var c = Claim; Claim = null; return Task.FromResult(c); }

            public Task<ScriptTargetBegin> BeginTargetAsync(int runTargetId, Guid workerId)
            {
                Begun.Add(runTargetId);
                if (Stopped.Contains(runTargetId)) return Task.FromResult(new ScriptTargetBegin(false, null));
                return Task.FromResult(new ScriptTargetBegin(true,
                    runTargetId == 99 ? null : new ScriptTargetConnection(runTargetId, "C" + runTargetId, "(local)", "EZ_" + runTargetId, "", "", "")));
            }

            public Task FinishTargetAsync(int runTargetId, Guid workerId, ScriptTargetResult result) { Finished[runTargetId] = result; return Task.CompletedTask; }
            public Task HeartbeatAsync(int runId, Guid workerId) => Task.CompletedTask;
            public Task FinishRunAsync(int runId, Guid workerId, string? reason) { Reason = reason; return Task.CompletedTask; }
        }

        private sealed class FakeExecutor : IDbScriptExecutor
        {
            public int Running, MostAtOnce;
            public HashSet<int> Fail = new();
            public List<string>? Batches;

            public async Task<ScriptTargetResult> RunAsync(ScriptTargetConnection target, ScriptRunClaim run, IReadOnlyList<string> batches, CancellationToken ct)
            {
                Batches = batches.ToList();
                var now = Interlocked.Increment(ref Running);
                lock (this) MostAtOnce = Math.Max(MostAtOnce, now);
                await Task.Delay(30, ct);
                Interlocked.Decrement(ref Running);
                if (Fail.Contains(target.CompanyId)) throw new InvalidOperationException("Invalid column name 'Notes'.");
                return new ScriptTargetResult("Succeeded", null, 30, true, run.Checksum);
            }
        }

        private static ScriptRunClaim Claim(IEnumerable<int> targets, bool stopOnFailure = true, bool sameVersion = true)
            => new(1, "AllPending", stopOnFailure, 5, "55_Add_Customer_Notes", Sum, "SELECT 1;\nGO\nSELECT 2;\nGO\n", sameVersion, targets.ToList());

        [Fact]
        public async Task A_run_does_every_database_four_at_a_time()
        {
            var store = new FakeStore { Claim = Claim(Enumerable.Range(1, 12)) };
            var exec = new FakeExecutor();
            var runner = new DbScriptRunner(store, exec, NullLogger<DbScriptRunner>.Instance);

            Assert.True(await runner.RunOnceAsync(Guid.NewGuid(), CancellationToken.None));
            Assert.Equal(12, store.Finished.Count);
            Assert.All(store.Finished.Values, r => Assert.Equal("Succeeded", r.Status));
            Assert.InRange(exec.MostAtOnce, 2, DbScriptRunner.Parallel);
            Assert.Null(store.Reason);
            Assert.Equal(2, exec.Batches!.Count);    // split on GO
            Assert.False(await runner.RunOnceAsync(Guid.NewGuid(), CancellationToken.None));   // nothing more to claim
        }

        [Fact]
        public async Task After_the_first_failure_no_new_database_starts()
        {
            var store = new FakeStore { Claim = Claim(Enumerable.Range(1, 20)) };
            var exec = new FakeExecutor { Fail = { 1 } };
            await new DbScriptRunner(store, exec, NullLogger<DbScriptRunner>.Instance).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);

            Assert.Equal("Failed", store.Finished[1].Status);
            Assert.Contains("Invalid column name", store.Finished[1].Message);
            Assert.True(store.Finished.Count < 20);                  // the rest were never started
            Assert.Contains("first failure", store.Reason);
        }

        [Fact]
        public async Task Without_stop_on_failure_every_database_is_tried()
        {
            var store = new FakeStore { Claim = Claim(Enumerable.Range(1, 8), stopOnFailure: false) };
            var exec = new FakeExecutor { Fail = { 2, 5 } };
            await new DbScriptRunner(store, exec, NullLogger<DbScriptRunner>.Instance).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);

            Assert.Equal(8, store.Finished.Count);
            Assert.Equal(2, store.Finished.Values.Count(r => r.Status == "Failed"));
            Assert.Null(store.Reason);
        }

        [Fact]
        public async Task A_stopped_database_is_not_run_and_a_company_without_a_database_is_skipped()
        {
            var store = new FakeStore { Claim = Claim(new[] { 1, 2, 99 }), Stopped = { 2 } };
            await new DbScriptRunner(store, new FakeExecutor(), NullLogger<DbScriptRunner>.Instance).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);

            Assert.Equal("Succeeded", store.Finished[1].Status);
            Assert.False(store.Finished.ContainsKey(2));
            Assert.Equal("Skipped", store.Finished[99].Status);
        }

        [Fact]
        public async Task A_run_whose_script_changed_does_not_run()
        {
            var store = new FakeStore { Claim = Claim(new[] { 1, 2 }, sameVersion: false) };
            var exec = new FakeExecutor();
            await new DbScriptRunner(store, exec, NullLogger<DbScriptRunner>.Instance).RunOnceAsync(Guid.NewGuid(), CancellationToken.None);

            Assert.Empty(store.Begun);
            Assert.Contains("changed", store.Reason);
        }

        // ── the controller ───────────────────────────────────────────────

        [Fact]
        public void The_scripts_controller_needs_a_platform_user_and_scripts_view()
        {
            var t = typeof(PlatformScriptsController);
            Assert.Equal(PlatformAuthDefaults.Scheme, t.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal("api/sa/scripts", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(t.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "scripts.view");
        }

        [Theory]
        [InlineData(nameof(PlatformScriptsController.Import), "scripts.edit", false)]
        [InlineData(nameof(PlatformScriptsController.Save), "scripts.edit", false)]
        [InlineData(nameof(PlatformScriptsController.Delete), "scripts.edit", false)]
        [InlineData(nameof(PlatformScriptsController.Test), "scripts.edit", false)]
        [InlineData(nameof(PlatformScriptsController.Publish), "scripts.publish", true)]
        [InlineData(nameof(PlatformScriptsController.Retire), "scripts.publish", true)]
        [InlineData(nameof(PlatformScriptsController.StartRun), "scripts.run", true)]
        [InlineData(nameof(PlatformScriptsController.Stop), "scripts.run", false)]
        [InlineData(nameof(PlatformScriptsController.SetTestDatabase), "tenants.database", true)]
        public void Each_change_has_its_permission_and_the_code_where_it_is_sensitive(string action, string permission, bool stepUp)
        {
            var method = typeof(PlatformScriptsController).GetMethod(action)!;
            Assert.Contains(method.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.Equal(stepUp, method.GetCustomAttribute<PlatformStepUpAttribute>() != null);
        }

        // ── the scripts ──────────────────────────────────────────────────

        [Fact]
        public void The_main_script_only_adds_and_is_safe_to_rerun()
        {
            var sql = MainScript();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER)\b", sql);
            foreach (var table in new[] { "DbScripts", "DbScriptRuns", "DbScriptRunTargets", "CompanyDbScripts" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('dbo.Companies', 'IsTestDatabase') IS NULL", sql);
        }

        [Fact]
        public void Publishing_needs_a_successful_test_of_the_same_version_on_a_test_database()
        {
            var publish = Proc(MainScript(), "sp_DbScript_Publish");
            Assert.Contains("c.IsTestDatabase = 1", publish);
            Assert.Contains("'Succeeded'", publish);
            Assert.Contains("Checksum", publish);
            Assert.Contains("'script.publish'", publish);
        }

        [Fact]
        public void Every_change_writes_its_audit_row()
        {
            var sql = MainScript();
            foreach (var (proc, action) in new[] { ("sp_DbScript_Save", "script.create"), ("sp_DbScript_Import", "script.import"),
                                                   ("sp_DbScript_Retire", "script.retire"), ("sp_DbScript_Delete", "script.delete"),
                                                   ("sp_DbScriptRun_Create", "script.run"), ("sp_DbScriptRun_Stop", "script.stop"),
                                                   ("sp_Company_SetTestDatabase", "tenant.testdatabase") })
                Assert.Contains($"'{action}'", Proc(sql, proc));
        }

        [Fact]
        public void A_run_reaches_only_ready_company_databases_and_a_lost_worker_is_taken_over()
        {
            var sql = MainScript();
            Assert.Contains("c.ProvisionStatus = 'Ready'", sql);
            Assert.Contains("NOT IN ('Deleting', 'Deleted')", sql);
            var claim = Proc(sql, "sp_DbScriptRun_Claim");
            Assert.Contains("HeartbeatAt", claim);
            Assert.Contains("READPAST", claim);
        }

        [Fact]
        public void The_history_script_only_adds_records_the_baseline_and_leaves_its_own_row_to_the_runner()
        {
            var sql = HistoryScript();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)\b", sql);
            Assert.Contains("IF OBJECT_ID('dbo.SchemaHistory') IS NULL", sql);
            Assert.Contains("'10_Branch_Access'", sql);
            Assert.Contains("'53_Quotation_List_Chronological'", sql);
            Assert.Contains("APP_NAME() NOT LIKE N'Encryptz%'", sql);
            Assert.StartsWith("Encryptz", SqlDbScriptExecutor.ApplicationName);
        }

        [Fact]
        public void Every_company_script_up_to_53_is_in_the_baseline()
        {
            var sql = HistoryScript();
            var folder = Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB");
            foreach (var key in Directory.GetFiles(folder, "*.sql").Select(f => DbScriptRules.KeyOfFile(Path.GetFileName(f))).OfType<string>())
                if (DbScriptRules.NumberOf(key) <= DbScriptRules.BaselineThrough)
                    Assert.True(sql.Contains($"'{key}'"), key);
        }

        [Fact]
        public void The_history_script_is_shipped_with_the_API()
        {
            var csproj = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.Contains(@"Database\ProjectDB\54_Schema_History.sql", csproj);
        }

        [Fact]
        public void A_new_database_records_each_shipped_file_with_the_checksum_the_registry_has()
        {
            var text = HistoryScript();
            var followUp = TenantScript.ParseFollowUp("54_Schema_History.sql", text);
            Assert.Equal("54_Schema_History", followUp.Key);
            Assert.Equal(DbScriptRules.Checksum(text), followUp.Checksum);
            Assert.Equal(DbScriptRules.Checksum(text.Replace("\r\n", "\n").Replace("\n", "\r\n")), followUp.Checksum);   // a Windows checkout gives the same
        }

        // ── on a real database (LocalDB; only when EZ_LOCALDB_TESTS=1) ──

        [Fact]
        public async Task On_a_real_database_the_history_is_created_a_script_runs_once_and_another_version_is_refused()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZDBSCRIPT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true;Pooling=false";
            var login = db + "_runner";
            var password = "Pw!" + Guid.NewGuid().ToString("N");
            await Exec(master, $"CREATE DATABASE [{db}]; CREATE LOGIN [{login}] WITH PASSWORD = '{password}', CHECK_POLICY = OFF;");
            try
            {
                // just enough of a company database for 54's guard, and the runner's own SQL login (as on a server)
                await Exec($"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true;Pooling=false",
                    $"CREATE USER [{login}] FOR LOGIN [{login}]; ALTER ROLE db_owner ADD MEMBER [{login}]; " +
                    "CREATE TABLE dbo.Locations (LocationId INT); EXEC('CREATE PROCEDURE dbo.sp_Project_GetLocations AS SELECT 1'); " +
                    "EXEC('CREATE SCHEMA crm'); EXEC('CREATE PROCEDURE crm.sp_Quotation_Neighbours AS SELECT 1');");

                var exec = new SqlDbScriptExecutor();
                var target = new ScriptTargetConnection(1, "T1", server, db, login, password, "");

                // a database without a history takes only 54
                var notes = "CREATE TABLE dbo.Notes (Id INT);\nGO\n";
                var r = await exec.RunAsync(target, Run("55_Notes", notes), SqlBatchSplitter.Split(notes), CancellationToken.None);
                Assert.Equal("Failed", r.Status);

                var history = HistoryScript();
                r = await exec.RunAsync(target, Run(DbScriptRules.HistoryScriptKey, history), SqlBatchSplitter.Split(history), CancellationToken.None);
                Assert.Equal("Succeeded", r.Status);
                r = await exec.RunAsync(target, Run(DbScriptRules.HistoryScriptKey, history), SqlBatchSplitter.Split(history), CancellationToken.None);
                Assert.Equal("Skipped", r.Status);                                         // a re-run changes nothing

                r = await exec.RunAsync(target, Run("55_Notes", notes), SqlBatchSplitter.Split(notes), CancellationToken.None);
                Assert.Equal("Succeeded", r.Status);
                Assert.Equal(DbScriptRules.Checksum(notes), r.AppliedChecksum);
                r = await exec.RunAsync(target, Run("55_Notes", notes), SqlBatchSplitter.Split(notes), CancellationToken.None);
                Assert.Equal("Skipped", r.Status);
                var changed = notes + "SELECT 1;\n";
                r = await exec.RunAsync(target, Run("55_Notes", changed), SqlBatchSplitter.Split(changed), CancellationToken.None);
                Assert.Equal("Failed", r.Status);
                Assert.Contains("Another version", r.Message);

                // a test database ran the draft: the published script is not run there again
                var notesDraft = "CREATE TABLE dbo.Notes2 (Id INT);\nGO\n";
                r = await exec.RunAsync(target, Run("Draft_9", notesDraft), SqlBatchSplitter.Split(notesDraft), CancellationToken.None);
                Assert.Equal("Succeeded", r.Status);
                r = await exec.RunAsync(target, Run("57_Notes2", notesDraft) with { DraftKey = "Draft_9" }, SqlBatchSplitter.Split(notesDraft), CancellationToken.None);
                Assert.Equal("Skipped", r.Status);
                Assert.True(r.Applied);
                r = await exec.RunAsync(target, Run("57_Notes2", notesDraft), SqlBatchSplitter.Split(notesDraft), CancellationToken.None);
                Assert.Equal("Skipped", r.Status);                                  // recorded under the published key

                var broken = "SELECT Missing FROM dbo.Nowhere;\nGO\n";
                r = await exec.RunAsync(target, Run("56_Broken", broken), SqlBatchSplitter.Split(broken), CancellationToken.None);
                Assert.Equal("Failed", r.Status);
                Assert.StartsWith("Batch 1 of 1:", r.Message);
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]; DROP LOGIN [{login}];");
            }

            static ScriptRunClaim Run(string key, string body)
                => new(1, "Selected", true, 1, key, DbScriptRules.Checksum(body), body, true, new[] { 1 });

            static async Task Exec(string cs, string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await cmd.ExecuteNonQueryAsync();
            }
        }
    }
}
