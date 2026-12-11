using System.Data;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.User.Modules;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Task 7: the tenant role editor learns which menus are outside the plan; the entitlement carries tier and branch licenses.</summary>
    public class CompanyAccessPlanTests
    {
        private static DataSet Overview(bool withInPlan)
        {
            var ds = new DataSet();
            var mods = new DataTable();
            foreach (var c in new[] { "ModuleId", "ModuleKey", "ModuleName", "Icon", "SortOrder" }) mods.Columns.Add(c);
            mods.Rows.Add(1, "SERVICE", "Operations", "", 1);
            var menus = new DataTable();
            foreach (var c in new[] { "MenuId", "MenuName", "GroupName", "ModuleKey", "SortOrder" }) menus.Columns.Add(c);
            if (withInPlan) menus.Columns.Add("InPlan", typeof(bool));
            if (withInPlan) { menus.Rows.Add(10, "Invoices", "", "SERVICE", 1, true); menus.Rows.Add(11, "Reports", "", "SERVICE", 2, false); }
            else { menus.Rows.Add(10, "Invoices", "", "SERVICE", 1); menus.Rows.Add(11, "Reports", "", "SERVICE", 2); }
            ds.Tables.Add(mods); ds.Tables.Add(menus);
            var roles = new DataTable();
            foreach (var c in new[] { "CompanyRoleId", "RoleName", "Description", "AccessLevel", "UserCount" }) roles.Columns.Add(c);
            ds.Tables.Add(roles);
            var rm = new DataTable(); rm.Columns.Add("CompanyRoleId"); rm.Columns.Add("ModuleKey"); ds.Tables.Add(rm);
            var ra = new DataTable();
            foreach (var c in new[] { "CompanyRoleId", "MenuId", "CanView", "CanCreate", "CanEdit", "CanDelete" }) ra.Columns.Add(c);
            ds.Tables.Add(ra);
            var users = new DataTable();
            foreach (var c in new[] { "UserId", "FullName", "Email", "MobileNumber", "RoleInCompany", "IsActive", "IsTenantAdmin", "CanManage" }) users.Columns.Add(c);
            ds.Tables.Add(users);
            var ur = new DataTable(); ur.Columns.Add("UserId"); ur.Columns.Add("CompanyRoleId"); ds.Tables.Add(ur);
            var um = new DataTable(); um.Columns.Add("UserId"); um.Columns.Add("ModuleKey"); ds.Tables.Add(um);
            return ds;
        }

        [Fact]
        public void The_overview_marks_menus_outside_the_plan()
        {
            var o = CompanyAccessService.Build(Overview(true));
            var menus = o.Modules.Single().Menus;
            Assert.True(menus.Single(m => m.MenuId == 10).InPlan);
            Assert.False(menus.Single(m => m.MenuId == 11).InPlan);
        }

        [Fact]
        public void An_older_database_without_the_column_keeps_every_menu_in_plan()
        {
            var o = CompanyAccessService.Build(Overview(false));
            Assert.All(o.Modules.Single().Menus, m => Assert.True(m.InPlan));
        }

        [Fact]
        public void The_entitlement_carries_tier_and_branch_license()
        {
            var s = new EntitlementSnapshot { BillingState = "Managed", Enforced = true, LicensedBranches = 3, TierName = "Standard" };
            var d = s.ToDto();
            Assert.Equal(3, d.LicensedBranches);
            Assert.Equal("Standard", d.TierName);
            Assert.Null(new EntitlementSnapshot().ToDto().LicensedBranches);
        }
    }
}
