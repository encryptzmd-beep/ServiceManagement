using Xunit;

namespace EncryptzTests
{
    // ── Sales Orders: find an order by its quotation number (51_Sales_Order_Search_Quotation.sql) ──
    public class SalesOrderQuotationSearchTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script51() => Read("EncryptzAPI", "Database", "ProjectDB", "51_Sales_Order_Search_Quotation.sql");

        [Fact]
        public void The_search_finds_an_order_by_any_quotation_of_its_lead()
        {
            var s = Script51();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_GetAll", s);
            Assert.Contains("WHERE l.SalesOrderId = so.SalesOrderId AND q.QuotationNo LIKE '%' + @SearchTerm + '%')", s);
            // the searches of before stay
            Assert.Contains("OR so.ReferenceNo    LIKE '%' + @SearchTerm + '%'", s);
            Assert.Contains("OR c.MobileNumber    LIKE '%' + @SearchTerm + '%'", s);
        }

        [Fact]
        public void The_list_shows_the_accepted_quotation()
        {
            var s = Script51();
            Assert.Contains("qt.QuotationNo, qt.RevisionNo AS QuotationRevision,", s);
            Assert.Contains("WHERE l.SalesOrderId = so.SalesOrderId AND q.Status = 'Accepted'", s);
            Assert.Contains("public string? QuotationNo { get; set; }", Read("EncryptzBL", "DTO's", "SalesDtos.cs"));
        }

        [Fact]
        public void The_script_ships_with_new_companies()
        {
            Assert.Contains(@"Database\ProjectDB\51_Sales_Order_Search_Quotation.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("51_Sales_Order_Search_Quotation.sql", Script51()).Batches);
            Assert.DoesNotContain("ALTER TABLE", Script51());
        }
    }
}
