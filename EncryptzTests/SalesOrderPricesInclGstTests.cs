using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── Sales order: rates that include GST, as a quotation (41_Sales_Order_Prices_Incl_Gst.sql) ──
    public class SalesOrderPricesInclGstTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script41() => Read("EncryptzAPI", "Database", "ProjectDB", "41_Sales_Order_Prices_Incl_Gst.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_order_keeps_the_flag_with_existing_orders_exclusive()
        {
            var s = Script41();
            Assert.Contains("ALTER TABLE dbo.SalesOrders ADD PricesIncludeGst BIT NOT NULL CONSTRAINT DF_SalesOrders_PricesIncludeGst DEFAULT (0);", s);
            var save = Proc(s, "dbo.sp_SalesOrder_Save");
            Assert.Contains("@PricesIncludeGst BIT          = 0", save);
            Assert.Contains("IsInterState, PricesIncludeGst, Notes", save);
            Assert.Contains("PricesIncludeGst = @PricesIncludeGst", save);
            Assert.Contains("so.PricesIncludeGst", Proc(s, "dbo.sp_SalesOrder_GetById"));
        }

        [Fact]
        public void Inclusive_rates_split_the_gst_out_of_the_line_amount_as_a_quotation_does()
        {
            var save = Proc(Script41(), "dbo.sp_SalesOrder_Save");
            Assert.Contains("THEN ROUND(((Qty * Rate) - DiscountAmount) * 100.0 / (100.0 + GstPercent), 2)", save);
            Assert.Contains("THEN ((Qty * Rate) - DiscountAmount) - TaxableAmount", save);
            Assert.Contains("ELSE ROUND(TaxableAmount * GstPercent / 100.0, 2) END", save);
            // the rates are stored as entered
            Assert.Contains("GstPercent, TaxableAmount, GstAmount, LineTotal, WarrantyMonths, SortOrder)", save);
            Assert.DoesNotContain("SET Rate", save);
        }

        [Fact]
        public void The_flag_is_sent_only_when_set_so_an_older_database_still_saves()
        {
            var svc = Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs");
            Assert.Contains("dto.PricesIncludeGst\n                    ? p.Append(SqlParameterHelper.Input(\"@PricesIncludeGst\", true)).ToArray() : p", svc);
            Assert.Contains("ex.Number == SqlTooManyArguments && dto.PricesIncludeGst", svc);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\41_Sales_Order_Prices_Incl_Gst.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("41_Sales_Order_Prices_Incl_Gst.sql", Script41()).Batches);
        }
    }
}
