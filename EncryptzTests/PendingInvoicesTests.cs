using Xunit;

namespace EncryptzTests
{
    // ── Sales › Pending Invoices (ProjectDB 49_Pending_Invoices.sql, MainDB 44_Pending_Invoices_Menu.sql) ──
    public class PendingInvoicesTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script49() => Read("EncryptzAPI", "Database", "ProjectDB", "49_Pending_Invoices.sql");
        private static string Menu44() => Read("EncryptzAPI", "Database", "MainDB", "44_Pending_Invoices_Menu.sql");

        [Fact]
        public void An_order_is_listed_until_an_invoice_is_attached()
        {
            var s = Script49();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_PendingInvoices", s);
            Assert.Contains("AND so.[Status] <> 'Cancelled'", s);
            // only a live document of type Invoice takes the order off the list; a replaced or deleted one does not
            Assert.Contains("WHERE d.SalesOrderId = so.SalesOrderId AND d.DocumentType = N'Invoice' AND d.IsDeleted = 0)", s);
            Assert.Contains("AS InvoiceReplaced", s);
            // oldest first
            Assert.Contains("ORDER BY so.OrderDate, so.SalesOrderId", s);
        }

        [Fact]
        public void Orders_saved_before_the_screen_started_are_taken_as_invoiced()
        {
            var s = Script49();
            // the cut-off is noted once, on the first run, and never moved by a re-run
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Sales.PendingInvoicesAfterOrderId')", s);
            Assert.Contains("CAST(ISNULL((SELECT MAX(SalesOrderId) FROM dbo.SalesOrders), 0) AS NVARCHAR(12))", s);
            // later orders, and an older order reopened for changes
            Assert.Contains("AND (so.SalesOrderId > @AfterId OR so.ReopenedAt IS NOT NULL)", s);
            Assert.Contains("ELSE IF COL_LENGTH('dbo.SalesOrders', 'ReopenedAt') IS NULL", s);
        }

        [Fact]
        public void The_company_script_is_safe_to_rerun_and_ships_with_new_companies()
        {
            var s = Script49();
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SalesDocuments_Order_Type'", s);
            Assert.DoesNotContain("DROP TABLE", s);
            Assert.Contains(@"Database\ProjectDB\49_Pending_Invoices.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("49_Pending_Invoices.sql", s).Batches);
        }

        [Fact]
        public void The_menu_is_added_once_with_the_rights_of_sales_orders()
        {
            var s = Menu44();
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(LTRIM(RTRIM(MenuPath))) IN (N'/sales/pending-invoices', N'sales/pending-invoices'))", s);
            Assert.Contains("N'Pending Invoices', N'/sales/pending-invoices'", s);
            Assert.Contains("RoleMenuAccess", s);
            Assert.Contains("CompanyRoleMenuAccess", s);
        }

        [Fact]
        public void The_list_is_read_with_the_sales_orders_view_right()
        {
            var c = Read("EncryptzAPI", "Controllers", "SalesController.cs");
            Assert.Contains("[MenuRight(\"/sales/pending-invoices\", MenuRightKind.View, OrMenuPath = \"/sales/orders\")]", c);
            Assert.Contains("[HttpGet(\"orders/pending-invoices\")]", c);
            Assert.Contains("sp_SalesOrder_PendingInvoices", Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs"));
        }
    }
}
