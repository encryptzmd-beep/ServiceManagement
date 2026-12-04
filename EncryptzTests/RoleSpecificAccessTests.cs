using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using Microsoft.AspNetCore.Authorization;
using Xunit;

namespace EncryptzTests
{
    public class RoleSpecificAccessTests
    {
        private static string? ActionRoles<T>(string action) where T : class
            => typeof(T).GetMethod(action)!.GetCustomAttribute<AuthorizeAttribute>()?.Roles;

        [Fact]
        public void Service_manager_can_access_service_operations()
        {
            Assert.Contains("ServiceManager", ActionRoles<DashboardController>(nameof(DashboardController.GetComplaintDetails_NEW))!);
            Assert.Contains("ServiceManager", typeof(ReportController).GetCustomAttribute<AuthorizeAttribute>()!.Roles!);
            Assert.Contains("ServiceManager", ActionRoles<ScheduleController>(nameof(ScheduleController.Create))!);
            Assert.Contains("ServiceManager", ActionRoles<WarrantyReturnController>(nameof(WarrantyReturnController.UpdateStatus))!);
            Assert.Contains("ServiceManager", ActionRoles<TechnicianController>(nameof(TechnicianController.Create))!);
        }

        [Fact]
        public void Company_admin_can_edit_the_technician_master()
        {
            // the screen enables these for a CompanyAdmin; the API refused them with 403 and the edit did nothing
            foreach (var action in new[]
            {
                nameof(TechnicianController.Create),
                nameof(TechnicianController.Update),
                nameof(TechnicianController.GetAttendanceRules),
                nameof(TechnicianController.SetAttendanceRequired)
            })
                Assert.Contains("CompanyAdmin", ActionRoles<TechnicianController>(action)!);
        }

        [Fact]
        public void Storekeeper_can_use_spare_parts_with_menu_right_checks()
        {
            foreach (var actionName in new[]
            {
                nameof(SparePartController.Create),
                nameof(SparePartController.Update),
                nameof(SparePartController.Delete),
                nameof(SparePartController.BulkDelete)
            })
            {
                var action = typeof(SparePartController).GetMethod(actionName)!;
                Assert.Contains("Storekeeper", action.GetCustomAttribute<AuthorizeAttribute>()!.Roles!);
                Assert.NotNull(action.GetCustomAttribute<MenuRightAttribute>());
            }

            Assert.Contains("Storekeeper", ActionRoles<SparePartController>(nameof(SparePartController.GetDropdown))!);
        }

        [Fact]
        public void Service_and_store_roles_do_not_gain_company_user_administration()
        {
            var roles = ActionRoles<CompanyController>(nameof(CompanyController.GetCompanyUsers))!;
            Assert.DoesNotContain("ServiceManager", roles);
            Assert.DoesNotContain("Storekeeper", roles);
            Assert.DoesNotContain("Technician", roles);
        }
    }
}
