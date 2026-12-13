using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzBL.Common.Platform;
using Microsoft.AspNetCore.Mvc.Routing;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Catalogue API of the plan tiers feature (MainDB 66, sections 6 to 8).</summary>
    public class PlanCatalogueTests
    {
        [Theory]
        [InlineData("RemovePlan", "POST", "plans/{planId}/remove", true)]
        [InlineData("MenuGrantPreview", "GET", "menus/{menuId}/grant-preview", false)]
        [InlineData("MenuGrant", "POST", "menus/{menuId}/grant", true)]
        [InlineData("FeatureGrantPreview", "GET", "features/{planId}/{featureKey}/grant-preview", false)]
        [InlineData("FeatureGrant", "POST", "features/{planId}/{featureKey}/grant", true)]
        [InlineData("BranchLicensePrices", "GET", "branch-license-prices", false)]
        [InlineData("SetBranchLicensePrice", "POST", "branch-license-prices/set", true)]
        [InlineData("FeatureTiers", "GET", "feature-tiers", false)]
        [InlineData("SaveFeatureTiers", "POST", "feature-tiers/save", true)]
        [InlineData("SaveSharedFeature", "POST", "features/save-shared", true)]
        public void Catalogue_endpoints_need_step_up(string action, string verb, string route, bool stepUp)
        {
            var m = typeof(PlatformCatalogueController).GetMethod(action);
            Assert.NotNull(m);
            Assert.Equal(stepUp, m!.GetCustomAttribute<PlatformStepUpAttribute>() != null);
            var http = m.GetCustomAttributes<HttpMethodAttribute>().Single();
            Assert.Equal(verb, http.HttpMethods.Single());
            Assert.Equal(route, http.Template);
        }

        [Fact]
        public void Catalogue_controller_needs_plans_manage()
        {
            var perm = typeof(PlatformCatalogueController).GetCustomAttribute<PlatformPermissionAttribute>();
            Assert.Equal("plans.manage", perm!.Permission);
        }

        [Fact]
        public void Every_catalogue_change_action_needs_step_up()
        {
            foreach (var m in typeof(PlatformCatalogueController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                if (m.GetCustomAttributes<HttpPostAttribute>().Any())
                    Assert.True(m.GetCustomAttribute<PlatformStepUpAttribute>() != null, m.Name);
        }

        [Fact]
        public void Plan_request_has_a_tier_default_Enterprise()
        {
            Assert.Null(new SavePlanRequest().TierId);   // null keeps the plan's tier
            Assert.Equal(4, new CataloguePlan().TierId);
            Assert.NotNull(typeof(GrantCount).GetProperty("Companies"));
        }

        [Fact]
        public void Plan_tier_must_be_one_to_four()
        {
            Assert.NotNull(CatalogueRules.PlanProblem(new SavePlanRequest { ModuleId = 1, PlanCode = "ABC", PlanName = "Abc", TierId = 5 }));
            Assert.NotNull(CatalogueRules.PlanProblem(new SavePlanRequest { ModuleId = 1, PlanCode = "ABC", PlanName = "Abc", TierId = 0 }));
            Assert.Null(CatalogueRules.PlanProblem(new SavePlanRequest { ModuleId = 1, PlanCode = "ABC", PlanName = "Abc", TierId = 2 }));
        }

        [Fact]
        public void Company_licenses_request_has_purchased_branches()
        {
            var p = typeof(SetLicensesRequest).GetProperty("PurchasedBranches");
            Assert.NotNull(p);
            Assert.Equal(typeof(int?), p!.PropertyType);
        }

        [Fact]
        public void Menu_dto_carries_the_tier()
        {
            Assert.Equal(typeof(int?), typeof(PlatformMenuDto).GetProperty("TierId")!.PropertyType);   // null keeps the tier
        }

        [Fact]
        public void Feature_tier_values_are_checked()
        {
            FeatureTierValue V(string key, int tier, int? value) => new() { FeatureKey = key, TierId = tier, Value = value };
            SaveFeatureTiersRequest R(params FeatureTierValue[] v) => new() { ModuleId = 1, Values = v.ToList() };

            Assert.Null(CatalogueRules.FeatureTiersProblem(R(V("CustomerPortal", 2, 1), V("Technicians", 4, -1), V("Sms", 1, null))));
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(R()));                                  // nothing to save
            Assert.Null(CatalogueRules.FeatureTiersProblem(new SaveFeatureTiersRequest { ModuleId = 0, Values = { V("Ab", 1, 1) } }));   // 0 = platform features
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(new SaveFeatureTiersRequest { ModuleId = -1, Values = { V("Ab", 1, 1) } }));
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(R(V("Ab", 5, 1))));                     // tier 1 to 4
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(R(V("Ab", 0, 1))));
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(R(V("Ab", 1, -2))));                    // -1 = no limit is the lowest
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(R(V("a b", 1, 1))));                    // key: letters, digits, _
            Assert.NotNull(CatalogueRules.FeatureTiersProblem(null));
        }

        [Fact]
        public void Shared_features_are_checked()
        {
            SaveSharedFeatureRequest F(string key = "CustomerPortal", string type = "Flag", params int[] apps) =>
                new() { FeatureKey = key, Name = "Customer portal", ValueType = type, ModuleIds = apps.ToList() };

            Assert.Null(CatalogueRules.SharedFeatureProblem(F()));                                  // no application: a platform feature
            Assert.Null(CatalogueRules.SharedFeatureProblem(F(apps: new[] { 1, 3 })));
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(F(apps: new[] { 0 })));
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(F("MaxBranches", "Limit")));         // a license now
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(F("a b")));
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(F(type: "Text")));
            var flag = F(); flag.Tiers = new() { new FeatureTierValue { TierId = 2, Value = 5 } };
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(flag));                               // on / off takes 0 or 1
            var limit = F(type: "Limit"); limit.Tiers = new() { new FeatureTierValue { TierId = 4, Value = -1 }, new FeatureTierValue { TierId = 1, Value = 5 } };
            Assert.Null(CatalogueRules.SharedFeatureProblem(limit));
            var tier = F(); tier.Tiers = new() { new FeatureTierValue { TierId = 9, Value = 1 } };
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(tier));
            Assert.NotNull(CatalogueRules.SharedFeatureProblem(null));
        }

        [Fact]
        public void Service_has_the_new_methods()
        {
            var t = typeof(IPlatformCatalogueService);
            foreach (var n in new[] { "RemovePlan", "MenuGrantPreview", "MenuGrant", "FeatureGrantPreview", "FeatureGrant", "BranchLicensePrices", "SetBranchLicensePrice", "FeatureTiers", "SaveFeatureTiers", "SaveSharedFeature" })
                Assert.NotNull(t.GetMethod(n));
        }
    }
}
