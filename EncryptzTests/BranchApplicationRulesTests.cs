using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using System.Reflection;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Applications per branch (MainDB 72).</summary>
    public class BranchApplicationRulesTests
    {
        private const int Crm = 1, Sales = 2, Ops = 3;
        private const int HeadOffice = 10, Kunnamkulam = 11, Irinjalakuda = 12;

        private static BranchApplicationsDto Company(params (int Location, int Module)[] rules) => new()
        {
            Applications = new()
            {
                new BranchApplicationDto { ModuleId = Crm, ModuleName = "CRM" },
                new BranchApplicationDto { ModuleId = Sales, ModuleName = "Sales" },
                new BranchApplicationDto { ModuleId = Ops, ModuleName = "Operations" },
            },
            Rules = rules.Select(r => new BranchApplicationRuleDto { LocationId = r.Location, ModuleId = r.Module }).ToList()
        };

        private static SetBranchApplicationsRequest Set(int location, params int[] modules)
            => new() { LocationId = location, ModuleIds = modules.ToList(), Reason = "Kunnamkulam does service only" };

        [Fact]
        public void A_branch_without_rows_uses_every_application()
        {
            var rules = Company((Kunnamkulam, Ops)).Rules;
            Assert.True(BranchApplicationRules.BranchUses(rules, HeadOffice, Sales));
            Assert.True(BranchApplicationRules.BranchUses(rules, Kunnamkulam, Ops));
            Assert.False(BranchApplicationRules.BranchUses(rules, Kunnamkulam, Sales));
        }

        [Fact]
        public void Only_these_is_allowed_while_another_active_branch_keeps_the_rest()
        {
            var active = new[] { HeadOffice, Kunnamkulam };
            Assert.Null(BranchApplicationRules.SetProblem(Company(), active, Set(Kunnamkulam, Ops)));
            Assert.Null(BranchApplicationRules.SetProblem(Company((Kunnamkulam, Ops)), active, Set(Kunnamkulam)));   // back to all
        }

        [Fact]
        public void An_application_is_never_left_without_an_active_branch()
        {
            var active = new[] { HeadOffice, Kunnamkulam };
            var problem = BranchApplicationRules.SetProblem(Company((Kunnamkulam, Ops)), active, Set(HeadOffice, Crm));
            Assert.Equal("Sales would have no active branch left: keep it in at least one active branch.", problem);

            // an inactive branch does not count
            Assert.NotNull(BranchApplicationRules.SetProblem(Company(), new[] { HeadOffice }, Set(HeadOffice, Crm)));
            Assert.Null(BranchApplicationRules.SetProblem(Company(), new[] { HeadOffice, Irinjalakuda }, Set(HeadOffice, Crm)));
        }

        [Fact]
        public void Needs_a_reason_and_the_company_s_own_applications()
        {
            var active = new[] { HeadOffice, Kunnamkulam };
            Assert.Equal("Give the reason.", BranchApplicationRules.SetProblem(Company(), active,
                new SetBranchApplicationsRequest { LocationId = Kunnamkulam, ModuleIds = new() { Ops }, Reason = " " }));
            Assert.Equal("An application chosen is not one of this company's applications.",
                BranchApplicationRules.SetProblem(Company(), active, Set(Kunnamkulam, 99)));
        }

        [Fact]
        public void The_console_reads_with_tenants_view_and_saves_with_tenants_edit_and_the_code()
        {
            var get = typeof(PlatformConsoleAdminController).GetMethod("GetBranchApplications")!;
            Assert.Equal("tenants.view", get.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);

            var set = typeof(PlatformConsoleAdminController).GetMethod("SetBranchApplications")!;
            Assert.Equal("tenants.edit", set.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
            Assert.NotNull(set.GetCustomAttribute<PlatformStepUpAttribute>());
        }
    }
}
