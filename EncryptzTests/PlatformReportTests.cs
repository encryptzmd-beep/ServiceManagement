using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Reports page of the platform console (MainDB 83): the period rule and the masked mobile of the SMS log.</summary>
    public class PlatformReportTests
    {
        [Fact]
        public void A_period_needs_both_dates_in_order_and_at_most_five_years()
        {
            Assert.Equal("Choose the From and To dates.", ReportRules.PeriodProblem(null, new DateTime(2026, 12, 13)));
            Assert.Equal("The To date is before the From date.", ReportRules.PeriodProblem(new DateTime(2026, 12, 13), new DateTime(2026, 12, 1)));
            Assert.Equal("Choose a period of at most five years.", ReportRules.PeriodProblem(new DateTime(2020, 1, 1), new DateTime(2026, 12, 13)));
            Assert.Null(ReportRules.PeriodProblem(new DateTime(2026, 12, 13), new DateTime(2026, 12, 13)));
            Assert.Null(ReportRules.PeriodProblem(new DateTime(2026, 1, 1), new DateTime(2026, 12, 31)));
        }

        [Theory]
        [InlineData("+919876543210", "+91 98•••••210")]
        [InlineData("9876543210", "98•••••210")]
        [InlineData("12345", "•••••")]
        [InlineData(null, "")]
        public void The_sms_log_keeps_the_mobile_with_the_middle_hidden(string? e164, string expected)
        {
            Assert.Equal(expected, SmsTypes.Mask(e164));
        }

        [Fact]
        public void Sms_types_match_the_check_of_the_table()
        {
            var sql = File.ReadAllText(Path.Combine(FindRoot(), "EncryptzAPI", "Database", "MainDB", "83_Platform_Reports.sql"));
            foreach (var t in new[] { SmsTypes.SignUp, SmsTypes.CustomerPortal, SmsTypes.OwnNumber })
                Assert.Contains($"N'{t}'", sql);
        }

        private static string FindRoot()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI"))) dir = dir.Parent;
            return dir?.FullName ?? throw new DirectoryNotFoundException("Repository root not found");
        }
    }
}
