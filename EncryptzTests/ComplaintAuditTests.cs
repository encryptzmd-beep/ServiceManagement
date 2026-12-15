using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Service;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Ticket audit: Created by, a reason on Mark Resolved, reopen on assign (60_Complaint_Audit.sql).</summary>
    public class ComplaintAuditTests
    {
        private const string File60 = "60_Complaint_Audit.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", File60)).Replace("\r\n", "\n");

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        private static string Procedure(string name)
        {
            var sql = Script();
            var start = sql.IndexOf("CREATE OR ALTER PROCEDURE dbo." + name + "\n", StringComparison.Ordinal);
            if (start < 0) start = sql.IndexOf("CREATE OR ALTER PROCEDURE [dbo].[" + name + "]", StringComparison.Ordinal);
            Assert.True(start >= 0, name + " is not in the script");
            return sql[start..sql.IndexOf("\nGO\n", start, StringComparison.Ordinal)];
        }

        // ── the script ──

        [Fact]
        public void The_script_only_adds_is_re_runnable_and_shipped()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*(USE|DROP|TRUNCATE)\b", sql);
            Assert.DoesNotMatch(@"(?im)^\s*CREATE\s+PROCEDURE\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE\s+\S+\s+(DROP|ALTER)\b", sql);
            Assert.Contains("IF COL_LENGTH('dbo.Complaints', 'CreatedBy') IS NULL\n    ALTER TABLE dbo.Complaints ADD CreatedBy INT NULL;", sql);
            Assert.Equal(60, DbScriptRules.NumberOf(TenantScript.ParseFollowUp(File60, sql).Key));
            Assert.Contains(@"Database\ProjectDB\" + File60, Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void Resolve_needs_a_technician_is_off_and_a_re_run_never_changes_it()
        {
            var sql = Script();
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Service.ResolveNeedsTechnician')", sql);
            Assert.Contains("('Service.ResolveNeedsTechnician', N'false', 'ServiceWorkflow', 'bool'", sql);
            Assert.Equal("Service.ResolveNeedsTechnician", ComplaintResolveRules.NeedsTechnicianSetting);
        }

        // ── Created by ──

        [Theory]
        [InlineData("sp_Complaint_Create")]
        [InlineData("sp_QuickComplaint_Create")]
        public void A_new_ticket_keeps_who_registered_it_and_says_so_on_its_timeline(string name)
        {
            var body = Procedure(name);
            // optional and last, so an API without this change still calls it
            Assert.Matches(@"@CreatedBy\s+INT\s+= NULL[^\n]*\nAS\n", body);
            Assert.Contains("IF @CreatedBy IS NULL SET @CreatedBy = (SELECT UserId FROM dbo.Customers WHERE CustomerId = @CustomerId);", body);
            Assert.Contains(", CreatedBy\n", body);
            Assert.Contains("N'Ticket registered', @CreatedBy, @Now, @Now, @Now", body);
        }

        [Fact]
        public void Office_staff_registering_a_ticket_are_its_Created_by()
        {
            Assert.Contains("createdBy: User.GetTenantUserId()", Source("EncryptzAPI", "Controllers", "StaffComplaintController.cs"));
            var service = Source("EncryptzBL", "Infrastructure", "Customer", "Modules", "CustomerService.cs");
            Assert.Contains("parameters.Add(SqlParameterHelper.Input(\"@CreatedBy\", createdBy.Value));", service);
        }

        [Fact]
        public void The_ticket_page_shows_Created_by_and_every_status_change()
        {
            var get = Procedure("sp_ManageComplaintDetails");
            Assert.Contains("cb.FullName AS CreatedByName, COALESCE(cbr.RoleName, cb.UserType) AS CreatedByRole", get);
            Assert.Contains("LEFT JOIN Users cb ON cb.UserId = c.CreatedBy", get);
            Assert.DoesNotContain("AND ct.Remarks IS NOT NULL", get);
            Assert.Contains("WHERE ct.IsStatusChange = 1\n                   OR NULLIF(LTRIM(RTRIM(ct.Remarks)), '') IS NOT NULL", get);
            // the four parts of the comments union all give StatusName
            Assert.Equal(3, Regex.Matches(get, @"CAST\(NULL AS NVARCHAR\(50\)\) AS StatusName").Count);
        }

        [Fact]
        public void A_status_change_is_timed_in_India_time()
        {
            var body = Procedure("sp_Complaint_UpdateStatus");
            Assert.Contains("@Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE())", body);
            Assert.Contains("(ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)", body);
        }

        // ── Mark Resolved ──

        [Fact]
        public void A_reason_is_required()
        {
            Assert.Equal(ComplaintResolveRules.NoReason, ComplaintResolveRules.Problem(null, false, 0));
            Assert.Equal(ComplaintResolveRules.NoReason, ComplaintResolveRules.Problem("   ", false, 1));
            Assert.Null(ComplaintResolveRules.Problem("Customer called: working now", false, 0));
        }

        [Fact]
        public void With_the_setting_on_a_technician_must_have_completed_work()
        {
            Assert.Equal(ComplaintResolveRules.NoTechnicianWork, ComplaintResolveRules.Problem("Done", true, 0));
            Assert.Null(ComplaintResolveRules.Problem("Done", true, 1));
        }

        [Theory]
        [InlineData("true", true)]
        [InlineData(" TRUE ", true)]
        [InlineData("1", true)]
        [InlineData("yes", true)]
        [InlineData("false", false)]
        [InlineData("", false)]
        [InlineData(null, false)]
        public void The_setting_reads_like_the_procedures_read_it(string? value, bool on)
            => Assert.Equal(on, ComplaintResolveRules.IsOn(value));

        [Fact]
        public void The_API_checks_before_the_status_is_changed()
        {
            var service = Source("EncryptzBL", "Infrastructure", "Complients", "Modules", "ComplaintService.cs");
            var check = service.IndexOf("ComplaintResolveRules.Problem(", StringComparison.Ordinal);
            Assert.InRange(check, 1, service.IndexOf("await ExecuteAsync(\"sp_Complaint_UpdateStatus\"", StringComparison.Ordinal));
            Assert.Contains("Status = 'Completed'", service);
        }

        [Fact]
        public void The_screen_and_the_API_give_the_same_refusal()
        {
            var ts = Source("encryptzUI", "src", "app", "Encryptz", "components", "complaint-detail-popup-component", "complaint-detail-popup-component.ts");
            Assert.Contains("'" + ComplaintResolveRules.NoTechnicianWork + "'", ts);
        }

        // ── reopen on assign ──

        [Fact]
        public void Assigning_a_technician_opens_a_completed_ticket_again()
        {
            var reopen = Procedure("sp_Complaint_ReopenOnAssign");
            Assert.Contains("s.StatusName IN ('WorkCompleted', 'Closed')", reopen);
            Assert.Contains("SET StatusId = @InProgress, ClosedAt = NULL", reopen);
            Assert.Contains("N'Reopened: technician '", reopen);

            const string call = "EXEC dbo.sp_Complaint_ReopenOnAssign @ComplaintId = @ComplaintId, @TechnicianId = @TechnicianId";
            var assign = Procedure("sp_Complaint_AssignTechnician");
            Assert.InRange(assign.IndexOf(call, StringComparison.Ordinal), assign.IndexOf("INSERT INTO TechnicianAssignments", StringComparison.Ordinal), int.MaxValue);
            var manage = Procedure("sp_ManageComplaintDetails");
            var op = manage.IndexOf("@OperationType = 'ASSIGN_TECHNICIAN'", StringComparison.Ordinal);
            Assert.InRange(manage.IndexOf(call, StringComparison.Ordinal), op, manage.IndexOf("@OperationType = 'UPDATE_ASSIGNMENT'", StringComparison.Ordinal));
        }
    }
}
