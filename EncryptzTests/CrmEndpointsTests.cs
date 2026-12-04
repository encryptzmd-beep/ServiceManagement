using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Crm;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

namespace EncryptzTests
{
    public class CrmEndpointsTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        [Fact]
        public void Controller_is_crm_module_and_authorized()
        {
            var type = typeof(CrmController);
            Assert.Equal("api/crm", type.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Equal("CRM", type.GetCustomAttribute<AppModuleAttribute>()!.ModuleKey);
            Assert.NotNull(type.GetCustomAttribute<AuthorizeAttribute>());

            foreach (var action in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                foreach (var parameter in action.GetParameters())
                    Assert.False(Regex.IsMatch(parameter.Name!, "user|company", RegexOptions.IgnoreCase), $"{action.Name} takes '{parameter.Name}'");
            }
        }

        [Fact]
        public void Product_search_takes_an_optional_top()
        {
            var p = typeof(CrmController).GetMethod("SearchProducts")!.GetParameters().Single(x => x.Name == "top");
            Assert.Equal(typeof(int?), p.ParameterType);
        }

        [Theory]
        [InlineData("GET", "leads")]
        [InlineData("GET", "leads/{id:int}")]
        [InlineData("POST", "leads")]
        [InlineData("POST", "leads/{id:int}/status")]
        [InlineData("POST", "leads/{id:int}/reassign")]
        [InlineData("POST", "leads/{id:int}/follow-ups")]
        [InlineData("GET", "masters/{kind}")]
        [InlineData("POST", "masters/{kind}")]
        [InlineData("GET", "members")]
        [InlineData("POST", "members")]
        [InlineData("GET", "me")]
        [InlineData("POST", "quotations")]
        [InlineData("GET", "quotations/{id:int}")]
        [InlineData("POST", "quotations/{id:int}/revise")]
        [InlineData("POST", "quotations/{id:int}/status")]
        [InlineData("GET", "products")]
        [InlineData("GET", "product-categories")]
        [InlineData("GET", "dashboard")]
        [InlineData("GET", "reports/follow-ups")]
        [InlineData("GET", "reports/conversion")]
        [InlineData("GET", "leads/{id:int}/convert-preview")]
        [InlineData("POST", "leads/{id:int}/convert")]
        [InlineData("POST", "leads/{id:int}/link-order")]
        [InlineData("POST", "leads/{id:int}/cancel-convert")]
        [InlineData("GET", "board")]
        [InlineData("GET", "quotations")]
        [InlineData("GET", "reports/pipeline")]
        [InlineData("GET", "reports/sources")]
        [InlineData("GET", "reports/team")]
        [InlineData("GET", "reports/lost-reasons")]
        public void Routes_are_as_planned(string verb, string template)
        {
            var found = typeof(CrmController)
                .GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .SelectMany(m => m.GetCustomAttributes<HttpMethodAttribute>())
                .Any(a => a.Template == template && a.HttpMethods.Contains(verb));
            Assert.True(found, $"{verb} {template} is missing");
        }

        [Theory]
        [InlineData(3, 2, true)]
        [InlineData(2, 2, false)]
        [InlineData(0, 0, false)]
        public void Board_is_truncated_only_when_more_leads_are_open_than_shown(int open, int shown, bool expected)
            => Assert.Equal(expected, CrmBoardDto.IsTruncated(open, shown));

        [Fact]
        public void Service_is_registered()
        {
            var registration = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "SrvInjection", "ServiceRegistration.cs"));
            Assert.Contains("services.AddScoped<ICrmService, CrmService>();", registration);
        }

        [Fact]
        public void Request_dtos_carry_no_ids_of_people()
        {
            foreach (var dto in new[] { typeof(LeadSaveDto), typeof(FollowUpSaveDto), typeof(QuotationSaveDto), typeof(ConvertRequestDto) })
                Assert.DoesNotContain(dto.GetProperties(), p => Regex.IsMatch(p.Name, "^(UserId|CompanyId)$"));
        }

        [Fact]
        public void Owner_lookup_does_not_filter_dbo_users_by_company()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Crm", "CrmService.Leads.cs"));
            Assert.Contains("SELECT MainUserId FROM dbo.Users WHERE UserId = @UserId\"", source);
            Assert.DoesNotContain("FROM dbo.Users WHERE UserId = @UserId AND CompanyId", source);
        }

        [Fact]
        public void Controller_takes_the_company_from_tenant_context()
        {
            Assert.NotNull(typeof(CrmController).GetConstructor(new[] { typeof(ICrmService), typeof(EncryptzBL.Common.Tenant.TenantContext), typeof(EncryptzBL.Infrastructure.Products.Modules.IProductMasterService), typeof(EncryptzBL.Infrastructure.User.Modules.IMenuRightsService) }));
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "CrmController.cs"));
            Assert.Contains("_tenant.CompanyId", source);
            Assert.DoesNotContain("FindFirst(\"CompanyId\")", source);
        }

        /// <summary>Anyone with the view right on the Quotations menu sees every quotation of the branch, not only own leads'.</summary>
        [Theory]
        [InlineData("SaveQuotation")]
        [InlineData("GetQuotation")]
        [InlineData("GetQuotationNeighbours")]
        [InlineData("ReviseQuotation")]
        [InlineData("SetQuotationStatus")]
        [InlineData("GetQuotations")]
        [InlineData("GetQuotationStatusCounts")]
        [InlineData("PreviewConvert")]
        [InlineData("Convert")]
        public void Quotation_endpoints_share_quotations_with_the_quotations_view_right(string service)
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "CrmController.cs"));
            Assert.Contains($"_crm.{service}(Caller(), await SeesAllQuotations(),", source);
            Assert.DoesNotContain($"_crm.{service}(Caller(), await Manager(),", source);
            Assert.Contains("private const string QuotationsMenu = \"/sales/quotations\";", source);
            Assert.Contains("MenuRightKind.View", source);
        }

        [Fact]
        public void A_quotations_new_customer_needs_the_quotation_right_not_crm_leads()
        {
            // a Sales user has no CRM module: POST leads (a /crm/leads right) refused the quotation with 403
            var method = typeof(CrmController).GetMethod("SaveQuotationCustomer")!;
            var need = method.GetCustomAttribute<EncryptzAPI.Middleware.MenuRightAttribute>()!;
            Assert.Equal("/sales/quotations", need.MenuPath);
            Assert.Equal(EncryptzBL.Common.Tenant.MenuRightKind.Create, need.Right);
            Assert.Contains("SALES", method.GetCustomAttribute<AppModuleAttribute>()!.ModuleKeys);
            Assert.Contains(method.GetCustomAttributes<HttpPostAttribute>(), a => a.Template == "quotations/customer");

            // only a new lead: never a way to change an existing lead without the Leads right
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "CrmController.cs"));
            var body = source[source.IndexOf(" SaveQuotationCustomer(", StringComparison.Ordinal)..];
            Assert.Contains("dto.LeadId = 0;", body[..body.IndexOf("\n        }", StringComparison.Ordinal)]);

            var ts = File.ReadAllText(Path.Combine(Root(), "encryptzUI", "src", "app", "Encryptz", "components",
                "crm-quotation-component", "crm-quotation-component.ts"));
            Assert.DoesNotContain("this.crm.saveLead(", ts);
        }

        [Fact]
        public void Convert_needs_the_right_to_create_a_sales_order()
        {
            var need = (EncryptzAPI.Middleware.MenuRightAttribute)Attribute.GetCustomAttribute(
                typeof(CrmController).GetMethod("Convert")!, typeof(EncryptzAPI.Middleware.MenuRightAttribute))!;
            Assert.Equal("/sales/orders", need.MenuPath);
            Assert.Equal(EncryptzBL.Common.Tenant.MenuRightKind.Create, need.Right);

            foreach (var page in new[] { "crm-quotation-component/crm-quotation-component.html", "crm-lead-detail-component/crm-lead-detail-component.html" })
            {
                var html = File.ReadAllText(Path.Combine(Root(), "encryptzUI", "src", "app", "Encryptz", "components", page));
                Assert.Matches("appRight=\"create\" appRightMenu=\"/sales/orders\" type=\"button\" class=\"crm-btn primary (q|crm)-convert\"", html);
            }
        }

        [Theory]
        [InlineData("CreateProduct", EncryptzBL.Common.Tenant.MenuRightKind.Create)]
        [InlineData("AddProductCategory", EncryptzBL.Common.Tenant.MenuRightKind.Edit)]
        public void A_product_from_crm_needs_the_products_menu_right(string action, EncryptzBL.Common.Tenant.MenuRightKind right)
        {
            var need = (EncryptzAPI.Middleware.MenuRightAttribute)Attribute.GetCustomAttribute(
                typeof(CrmController).GetMethod(action)!, typeof(EncryptzAPI.Middleware.MenuRightAttribute))!;
            Assert.Equal("/products", need.MenuPath);
            Assert.Equal(right, need.Right);
            Assert.Null(need.OrMenuPath);
            Assert.Null(need.AllowRole);
        }

        [Fact]
        public void Sales_user_sees_only_own()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Crm", "CrmService.Leads.cs"));
            foreach (var proc in new[] { "crm.sp_Lead_List", "crm.sp_Lead_Get" })
            {
                var at = source.IndexOf("\"" + proc + "\"", StringComparison.Ordinal);
                Assert.True(at >= 0, proc + " is not called");
                var call = source.Substring(at, Math.Min(500, source.Length - at));
                Assert.Contains("@IsManager", call);
                Assert.Contains("@UserId", call);
            }
        }

        [Fact]
        public void Lead_list_passes_the_due_and_closed_filters()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Crm", "CrmService.Leads.cs"));
            var at = source.IndexOf("\"crm.sp_Lead_List\"", StringComparison.Ordinal);
            Assert.True(at >= 0);
            var call = source.Substring(at, source.IndexOf("});", at, StringComparison.Ordinal) - at);
            foreach (var p in new[] { "@Due", "@ClosedFrom", "@ClosedTo" })
                Assert.Contains(p, call);
            Assert.NotNull(typeof(LeadFilterDto).GetProperty("Due"));
            Assert.NotNull(typeof(LeadFilterDto).GetProperty("ClosedFrom"));
            Assert.NotNull(typeof(LeadFilterDto).GetProperty("ClosedTo"));
        }

        [Fact]
        public void Revise_supersedes_the_old()
        {
            var sql = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", "14_CRM.sql"));
            var at = sql.IndexOf("CREATE OR ALTER PROCEDURE crm.sp_Quotation_Revise", StringComparison.Ordinal);
            Assert.True(at >= 0);
            var end = sql.IndexOf("\nGO", at, StringComparison.Ordinal);
            var body = sql.Substring(at, end - at);
            Assert.Contains("Status = 'Superseded'", body);
            Assert.Contains("RevisionNo + 1", body);
            Assert.Contains("'Draft'", body);
        }

        [Fact]
        public void Every_service_method_takes_the_user_and_whether_a_manager_first()
        {
            foreach (var method in typeof(ICrmService).GetMethods().Where(m => m.Name != "IsManager"))
            {
                Assert.Equal("userId", method.GetParameters()[0].Name);
                Assert.Equal("isManager", method.GetParameters()[1].Name);
            }
        }

        [Fact]
        public void Reports_call_their_procedures_for_the_callers_branch_and_refuse_other_groupings()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Crm", "CrmService.Reports.cs"));
            foreach (var proc in new[] { "crm.sp_Dashboard", "crm.sp_Report_FollowUps", "crm.sp_Report_Conversion" })
            {
                var at = source.IndexOf("\"" + proc + "\"", StringComparison.Ordinal);
                Assert.True(at >= 0, proc + " is not called");
                var call = source.Substring(at, Math.Min(400, source.Length - at));
                Assert.Contains("@IsManager", call);
                Assert.Contains("@UserId", call);
                Assert.Contains("@LocationId", call);
            }
            Assert.Contains("Choose source, owner or month", source);
        }
    }
}
