using System.Data;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Sales;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Cancelling a despatch saved by mistake (59_Cancel_Despatch.sql).</summary>
    public class CancelDespatchTests
    {
        private const string File59 = "59_Cancel_Despatch.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", File59)).Replace("\r\n", "\n");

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
            Assert.Equal(3, Regex.Matches(sql, @"IF COL_LENGTH\('dbo\.Despatches', '\w+'\) IS NULL\n\s+ALTER TABLE dbo\.Despatches ADD").Count);
            Assert.Contains("IF OBJECT_ID('dbo.ServiceDespatchCancellations') IS NULL", sql);
            Assert.Equal(59, DbScriptRules.NumberOf(TenantScript.ParseFollowUp(File59, sql).Key));
            Assert.Contains(@"Database\ProjectDB\" + File59, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
        }

        [Fact]
        public void It_is_off_until_it_is_switched_on_and_a_re_run_never_changes_the_switch()
        {
            var sql = Script();
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Sales.AllowCancellingDespatch')", sql);
            Assert.Contains("('Sales.AllowCancellingDespatch', N'false', 'Sales', 'bool'", sql);
            foreach (var name in new[] { "sp_Despatch_Cancel", "sp_ServiceDespatch_Cancel" })
            {
                var body = Procedure(name);
                var check = body.IndexOf("SettingKey = 'Sales.AllowCancellingDespatch'", StringComparison.Ordinal);
                Assert.InRange(check, 1, body.IndexOf("BEGIN TRANSACTION", StringComparison.Ordinal));   // checked before anything is locked
            }
        }

        [Fact]
        public void The_cancelled_parts_belong_to_their_branch_like_the_despatches()
        {
            var sql = Script();
            Assert.Contains("ADD FILTER PREDICATE Security.fn_LocationScope(ProjectId, LocationId) ON dbo.ServiceDespatchCancellations", sql);
            Assert.Contains("@Reason, @UserId, @Now, CompanyId, ProjectId, LocationId", Procedure("sp_ServiceDespatch_Cancel"));
        }

        [Fact]
        public void A_sales_despatch_takes_back_the_bill_the_units_the_ticket_and_its_technicians_in_one_transaction()
        {
            var body = Procedure("sp_Despatch_Cancel");
            var from = body.IndexOf("UPDATE dbo.Despatches", StringComparison.Ordinal);
            var changes = body[from..body.IndexOf("COMMIT TRANSACTION", StringComparison.Ordinal)];
            Assert.Contains("UPDATE dbo.SalesOrders SET [Status] = 'Billed'", changes);
            Assert.Contains("UPDATE p SET IsActive = 0", changes);
            Assert.Contains("UPDATE dbo.Complaints SET StatusId = @CancelledId", changes);
            Assert.Contains("INSERT INTO dbo.ComplaintTimeline", changes);
            Assert.Contains("SET [Status] = 'Removed'", changes);
            Assert.Contains("INSERT INTO dbo.AssignmentAuditLog", changes);
            Assert.DoesNotContain("DELETE", body);                       // the record stays
            Assert.DoesNotContain("StockQuantity", Script()[..Script().IndexOf("procedures copied", StringComparison.Ordinal)]);
            // nothing is changed while it is only checked
            Assert.InRange(body.IndexOf("IF @CheckOnly = 1", StringComparison.Ordinal), 1, from);
        }

        [Fact]
        public void Work_that_started_or_a_unit_the_customer_came_back_with_refuses_it()
        {
            var body = Procedure("sp_Despatch_Cancel");
            foreach (var table in new[] { "TechnicianSiteArrivals", "ServiceImages", "SparePartRequests", "RepairPartRequests", "ComplaintPayments", "WarrantyReturns", "CustomerServiceRequests" })
                Assert.Contains("FROM dbo." + table, body);
            Assert.Contains("IN ('WorkCompleted', 'Closed')", body);
            Assert.Contains("IN ('InProgress', 'Completed')", body);     // an assignment alone is not work
            Assert.Contains("has another ticket: ", body);
        }

        [Fact]
        public void A_part_goes_back_to_where_it_waited_and_its_number_is_never_used_again()
        {
            var body = Procedure("sp_ServiceDespatch_Cancel");
            Assert.Contains("@BackTo = 'Approved' FROM dbo.SparePartRequests", body);
            Assert.Contains("@BackTo = 'Repaired' FROM dbo.RepairPartRequests", body);
            Assert.Contains("IF ISNULL(@Status, '') <> 'Dispatched'", body);
            // kept before it is taken off the list of despatches
            Assert.InRange(body.IndexOf("INSERT INTO dbo.ServiceDespatchCancellations", StringComparison.Ordinal), 1, body.IndexOf("DELETE FROM dbo.ServiceDespatches", StringComparison.Ordinal));
            foreach (var name in new[] { "sp_ServiceDespatch_Create", "sp_ServiceDespatch_AddDetails" })
                Assert.Contains("SELECT DespatchNo FROM dbo.ServiceDespatchCancellations WHERE DespatchNo LIKE @Prefix", Procedure(name));
        }

        [Fact]
        public void Every_list_leaves_a_cancelled_despatch_out()
        {
            Assert.Contains("@Status     NVARCHAR(20)  = 'Despatched'", Procedure("sp_Despatch_GetAll"));
            Assert.Contains("ISNULL(@Status, '') <> 'Cancelled' AND d.[Status] <> 'Cancelled'", Procedure("sp_Despatch_GetAll"));
            Assert.Contains("d.SalesOrderId = so.SalesOrderId AND d.[Status] <> 'Cancelled'", Procedure("sp_SalesOrder_GetAll"));
            Assert.Equal(4, Regex.Matches(Procedure("sp_SalesOrder_GetById"), "x.DespatchId = di.DespatchId AND x.\\[Status\\] = 'Cancelled'").Count);
            Assert.Contains("'This despatch is cancelled.'", Procedure("sp_Despatch_AddDetails"));
            Assert.Contains("SalesOrderId = @SalesOrderId AND [Status] <> 'Cancelled')", Procedure("sp_SalesDocument_Save"));
            Assert.Contains("d.[Status] = 'Cancelled'", Procedure("sp_Customer_GetProducts"));
        }

        // ── the API ──

        [Theory]
        [InlineData(null, "Please enter the reason.")]
        [InlineData("   ", "Please enter the reason.")]
        [InlineData("Wrong serial numbers entered", null)]
        public void A_reason_is_required(string? reason, string? problem)
            => Assert.Equal(problem, DespatchCancelRules.ReasonProblem(reason));

        [Fact]
        public void A_reason_is_500_characters_at_most_and_carries_no_markup()
        {
            Assert.Null(DespatchCancelRules.ReasonProblem(new string('a', 500)));
            Assert.Contains("500", DespatchCancelRules.ReasonProblem(new string('a', 501)));
            Assert.NotNull(DespatchCancelRules.ReasonProblem("<script>alert(1)</script>"));
        }

        [Theory]
        [InlineData("cancelled", "Cancelled")]
        [InlineData("Despatched", "Despatched")]
        [InlineData("Pending", "Pending")]
        [InlineData("anything", "Pending")]
        [InlineData(null, "Pending")]
        public void The_stage_of_the_parts_list_is_one_of_three(string? asked, string stage)
            => Assert.Equal(stage, DespatchCancelRules.Stage(asked));

        [Theory]
        [InlineData(nameof(SalesController.CheckCancelDespatch))]
        [InlineData(nameof(SalesController.CancelDespatch))]
        [InlineData(nameof(SalesController.CheckCancelServiceDespatch))]
        [InlineData(nameof(SalesController.CancelServiceDespatch))]
        public void Cancelling_needs_the_Delete_right_of_Despatch_for_everyone(string action)
        {
            var method = typeof(SalesController).GetMethod(action)!;
            var right = method.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal("/sales/despatch", right.MenuPath);
            Assert.Equal(MenuRightKind.Delete, right.Right);
            Assert.Null(right.AllowRole);          // a Storekeeper too needs the right
            Assert.False(right.AllowTechnician);
        }

        [Theory]
        [InlineData(nameof(SalesController.CheckCancelServiceDespatch))]
        [InlineData(nameof(SalesController.CancelServiceDespatch))]
        public void A_part_is_cancelled_only_by_the_roles_that_despatch_it(string action)
            => Assert.Equal("Admin,CompanyAdmin,ServiceManager,Manager,Storekeeper", typeof(SalesController).GetMethod(action)!.GetCustomAttribute<AuthorizeAttribute>()!.Roles);

        [Fact]
        public void The_lists_still_open_in_a_database_without_the_script()
        {
            var t = new DataTable();
            t.Columns.Add("DespatchNo", typeof(string));
            t.Columns.Add("Status", typeof(string));
            t.Rows.Add("DSP-0001", "Despatched");
            var item = Assert.Single(t.ToList<DespatchHeaderDto>());
            Assert.False(item.CancelEnabled);      // no button
            Assert.Null(item.CancelledAt);
            Assert.Null(item.LaterDespatchNo);
        }
    }
}
