using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Sales Register and Purchase Register (ProjectDB 101, MainDB 123): the rules and the scripts.</summary>
    public class GstRegisterTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);

        [Theory]
        [InlineData("sales", "S")]
        [InlineData("S", "S")]
        [InlineData(" Purchase ", "P")]
        [InlineData("p", "P")]
        [InlineData("receipt", null)]
        [InlineData(null, null)]
        public void The_side_is_sales_or_purchase(string? asked, string? side) => Assert.Equal(side, GstRegisterRules.SideOf(asked));

        [Fact]
        public void Every_month_of_the_period_is_listed_and_the_totals_are_their_sum()
        {
            var rows = new List<GstRegisterMonthRow>
            {
                new() { Ym = 202612, Invoices = 4, Returns = 1, Taxable = 123370, Cgst = 2880, Sgst = 2880, Igst = 16446.60m, Total = 145577 },
                new() { Ym = 202701, Invoices = 1, Taxable = 1000, Igst = 180, Total = 1180, Cancelled = 1 },
            };
            var months = GstRegisterRules.BuildMonths(new DateTime(2026, 4, 1), new DateTime(2027, 3, 31), rows);
            Assert.Equal(12, months.Count);
            Assert.Equal(202604, months[0].Ym);
            Assert.Equal(0, months[0].Invoices);
            var dec = months.Single(m => m.Ym == 202612);
            Assert.Equal(new DateTime(2026, 12, 1), dec.From);
            Assert.Equal(new DateTime(2026, 12, 31), dec.To);
            Assert.Equal(22206.60m, dec.Gst);
            var t = GstRegisterRules.Sum(months);
            Assert.Equal(5, t.Invoices);
            Assert.Equal(1, t.Returns);
            Assert.Equal(1, t.Cancelled);
            Assert.Equal(146757m, t.Total);
        }

        [Fact]
        public void A_period_inside_a_month_keeps_its_own_dates()
        {
            var months = GstRegisterRules.BuildMonths(new DateTime(2026, 12, 10), new DateTime(2027, 1, 5), new List<GstRegisterMonthRow>());
            Assert.Equal(2, months.Count);
            Assert.Equal(new DateTime(2026, 12, 10), months[0].From);
            Assert.Equal(new DateTime(2027, 1, 5), months[1].To);
        }

        [Fact]
        public void Returns_are_minus_and_cancelled_never_count()
        {
            var sql = Project("101_Finance_Gst_Registers.sql");
            Assert.Contains("CASE WHEN v.VoucherTypeId IN (7, 8) THEN -1 ELSE 1 END AS Sign", sql);
            Assert.Contains("v.VoucherTypeId = CASE @Side WHEN 'S' THEN 1 WHEN 'P' THEN 2 END", sql);
            Assert.Contains("v.VoucherTypeId = CASE @Side WHEN 'S' THEN 7 WHEN 'P' THEN 8 END", sql);
            Assert.Contains("EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = v.VoucherId)", sql);   // accounts-only notes stay out
            Assert.Contains("SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Amount END)", sql);
            Assert.Contains("v.CompanyId = @CompanyId AND v.LocationId = @LocationId", sql);
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("101_Finance_Gst_Registers.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT|UPDATE|DELETE)\s+(INTO\s+)?fin\.", RegexOptions.IgnoreCase), sql);   // read only
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_GstRegister_Months", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_GstRegister_Rows", sql);
            var menu = Main("123_Finance_Gst_Registers_Menu.sql");
            Assert.Contains(FinanceGstRegisterController.SalesMenu, menu);
            Assert.Contains(FinanceGstRegisterController.PurchaseMenu, menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\101_Finance_Gst_Registers.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }
    }
}
