using Xunit;

namespace EncryptzTests
{
    // ── Customer details from quotations and sales orders go to the customer master (52_Customer_Master_From_Sales.sql) ──
    public class CustomerMasterFromSalesTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script52() => Read("EncryptzAPI", "Database", "ProjectDB", "52_Customer_Master_From_Sales.sql");

        [Fact]
        public void The_mobile_and_gstin_go_to_the_master_unless_another_customer_has_them()
        {
            var s = Script52();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_Customer_UpdateFromSales", s);
            Assert.Contains("WHERE CustomerId <> @CustomerId AND dbo.fn_MobileKey(MobileNumber) = @Key", s);
            Assert.Contains("WHERE CustomerId <> @CustomerId AND UPPER(LTRIM(RTRIM(GSTIN))) = @GSTIN", s);
            Assert.Contains("UPDATE dbo.Customers SET MobileNumber = @Mobile", s);
            Assert.Contains("UPDATE dbo.Customers SET GSTIN = @GSTIN", s);
            // a customer's login mobile is only filled, never changed
            Assert.Contains("WHERE c.CustomerId = @CustomerId AND LTRIM(RTRIM(ISNULL(u.MobileNumber, N''))) = N''", s);
            Assert.DoesNotContain("ALTER TABLE", s);
        }

        [Fact]
        public void The_script_ships_with_new_companies()
        {
            Assert.Contains(@"Database\ProjectDB\52_Customer_Master_From_Sales.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("52_Customer_Master_From_Sales.sql", Script52()).Batches);
        }

        [Fact]
        public void A_sales_order_save_sends_its_contact_number_to_the_master()
        {
            var s = Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs");
            Assert.Contains("await UpdateCustomerFromSales(dto.CustomerId, dto.ContactNumber, null);", s);
            Assert.Contains("\"dbo.sp_Customer_UpdateFromSales\"", s);
        }

        [Fact]
        public void A_new_customer_of_a_quotation_is_in_the_master_at_once()
        {
            var c = Read("EncryptzAPI", "Controllers", "CrmController.cs");
            Assert.Contains("_crm.SaveQuotationCustomer(Caller(), await Manager(), Company(), dto)", c);
            var q = Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Quotations.cs");
            Assert.Contains("if (saved.Success && saved.Data > 0) await LinkCustomer(userId, isManager, companyId, saved.Data, null);", q);
            // the quotation's GSTIN and an Edit of a lead not yet in the master reach the master too
            Assert.Contains("_sales.UpdateCustomerFromSales(customerId.Value, null, dto.CustomerGstin)", q);
            Assert.Contains("await LinkCustomer(userId, isManager, companyId, q.LeadId, q.CustomerGstin) is > 0", q);
        }
    }
}
