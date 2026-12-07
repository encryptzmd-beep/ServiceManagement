using EncryptzBL.Common.Crm;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    // ── Edit the customer on a draft quotation (50_Quotation_Customer_Edit.sql) ──
    public class QuotationCustomerEditTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script50() => Read("EncryptzAPI", "Database", "ProjectDB", "50_Quotation_Customer_Edit.sql");

        [Fact]
        public void The_details_are_tidied_like_a_lead()
        {
            var c = new QuotationCustomerDto { ContactName = "  meera s nair ", Mobile = "+91 90000 11309", PinCode = " 680001 ", Email = "" };
            Assert.Null(CrmRules.QuotationCustomerProblem(c));
            Assert.Equal("MEERA S NAIR", c.ContactName);
            Assert.Equal("9000011309", c.Mobile);
            Assert.Equal("680001", c.PinCode);
        }

        [Theory]
        [InlineData("", "9000011309", "", "Enter the name of the customer")]
        [InlineData("Meera", "12345", "", "Enter a valid 10-digit mobile number")]
        [InlineData("Meera", "9000011309", "68001", "PIN code must be 6 digits")]
        public void Wrong_details_are_refused(string name, string mobile, string pin, string message)
            => Assert.Equal(message, CrmRules.QuotationCustomerProblem(new QuotationCustomerDto { ContactName = name, Mobile = mobile, PinCode = pin }));

        [Fact]
        public void An_empty_mobile_is_left_to_the_procedure()
            => Assert.Null(CrmRules.QuotationCustomerProblem(new QuotationCustomerDto { ContactName = "Meera", Mobile = "" }));

        [Fact]
        public void The_lead_and_the_customer_master_change_together_on_a_draft_only()
        {
            var s = Script50();
            Assert.Contains("CREATE OR ALTER PROCEDURE crm.sp_Quotation_UpdateCustomer", s);
            Assert.Contains("IF @Status <> 'Draft'", s);
            Assert.Contains("WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId AND l.LocationId = @LocationId;", s);
            Assert.Contains("AND EXISTS (SELECT 1 FROM dbo.Customers WHERE dbo.fn_MobileKey(MobileNumber) = @MobileKey AND CustomerId <> @CustomerId)", s);
            Assert.Contains("UPDATE crm.Leads", s);
            Assert.Contains("UPDATE dbo.Customers", s);
            Assert.DoesNotContain("ALTER TABLE", s);
        }

        [Fact]
        public void The_script_ships_with_new_companies_and_the_endpoint_takes_the_quotation_edit_right()
        {
            Assert.Contains(@"Database\ProjectDB\50_Quotation_Customer_Edit.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("50_Quotation_Customer_Edit.sql", Script50()).Batches);
            var c = Read("EncryptzAPI", "Controllers", "CrmController.cs");
            Assert.Contains("[MenuRight(\"/sales/quotations\", MenuRightKind.Edit)]\n        [AppModule(\"CRM\", \"SALES\")]\n        [HttpPost(\"quotations/{id:int}/customer\")]", c);
        }

        [Fact]
        public void Update_sales_order_takes_the_changed_customer_details()
        {
            var order = new SalesOrderHeaderDto
            {
                SalesOrderId = 7, CustomerId = 3, OrderDate = new DateTime(2026, 11, 22), ContactNumber = "9000011302",
                BillingAddress = "Old road", City = "Thrissur", State = "Kerala", PinCode = "680002"
            };
            var q = new QuotationDto
            {
                QuotationNo = "QT-0012", RevisionNo = 2, Mobile = "9000011309", Address = "TC 12/400, MG Road",
                City = "Thrissur", State = "", PinCode = "680001"
            };

            var dto = CrmRules.BuildOrderChange(order, q);

            Assert.Equal("9000011309", dto.ContactNumber);
            Assert.Equal("TC 12/400, MG Road", dto.BillingAddress);
            Assert.Equal("680001", dto.PinCode);
            Assert.Equal("Kerala", dto.State);   // empty on the quotation: the order's stays
        }
    }
}
