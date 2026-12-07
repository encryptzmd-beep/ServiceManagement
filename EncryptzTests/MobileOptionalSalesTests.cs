using EncryptzBL.Common.Crm;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    // ── Mobile optional on sales orders and quotations (47_Mobile_Optional_Sales.sql) ──
    public class MobileOptionalSalesTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script47() => Read("EncryptzAPI", "Database", "ProjectDB", "47_Mobile_Optional_Sales.sql");

        [Fact]
        public void A_quotation_customer_may_have_no_mobile_but_a_lead_still_needs_one()
        {
            Assert.Null(CrmRules.LeadProblem(new LeadSaveDto { ContactName = "Meera Nair", Mobile = "" }, mobileOptional: true));
            Assert.Equal("Enter a valid 10-digit mobile number",
                CrmRules.LeadProblem(new LeadSaveDto { ContactName = "Meera Nair", Mobile = "12345" }, mobileOptional: true));
            Assert.Equal("Enter a valid 10-digit mobile number",
                CrmRules.LeadProblem(new LeadSaveDto { ContactName = "Meera Nair", Mobile = "" }));

            var controller = Read("EncryptzAPI", "Controllers", "CrmController.cs");
            Assert.Contains("_crm.SaveQuotationCustomer(Caller(), await Manager(), Company(), dto)", controller);
            Assert.Contains("SaveLead(userId, isManager, companyId, dto, mobileOptional: true)",
                Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Quotations.cs"));
        }

        [Fact]
        public void A_customer_without_a_mobile_is_never_matched_by_an_empty_mobile()
        {
            var s = Script47();
            Assert.DoesNotContain("'Mobile number is required.'", s);
            Assert.Contains("DECLARE @MobileKey NVARCHAR(20) = NULLIF(dbo.fn_MobileKey(@MobileNumber), N'');", s);
            Assert.Contains("WHERE (@MobileKey IS NOT NULL AND dbo.fn_MobileKey(MobileNumber) = @MobileKey)", s);
            // no login row is picked by an empty mobile
            Assert.Contains("IF @MobileNumber IS NOT NULL\n                SELECT TOP 1 @UserId = UserId FROM dbo.Users WHERE MobileNumber = @MobileNumber;", s);
            // saving without a mobile keeps the one the customer has
            Assert.Contains("MobileNumber   = ISNULL(@MobileNumber, MobileNumber)", s);
            Assert.Contains("IF @ContactName = '' OR (@Mobile = '' AND ISNULL(@MobileOptional, 0) = 0)", s);
        }

        [Fact]
        public void The_contact_number_of_an_order_or_despatch_fills_only_an_empty_mobile()
        {
            var s = Script47();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_Customer_FillMobile", s);
            Assert.Contains("AND LTRIM(RTRIM(ISNULL(c.MobileNumber, N''))) = N''", s);
            Assert.Contains("AND NOT EXISTS (SELECT 1 FROM dbo.Customers o WHERE o.CustomerId <> @CustomerId AND dbo.fn_MobileKey(o.MobileNumber) = @Key);", s);

            var service = Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs");
            // a sales order: script 52 changes the mobile too; without it, only an empty mobile is filled
            Assert.Contains("await UpdateCustomerFromSales(dto.CustomerId, dto.ContactNumber, null);", service);
            Assert.Contains("await FillCustomerMobile(customerId, null, m);", service);
            Assert.Contains("await FillCustomerMobile(null, dto.SalesOrderId, dto.ContactNumber);", service);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\47_Mobile_Optional_Sales.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("47_Mobile_Optional_Sales.sql", Script47()).Batches);
        }
    }
}
