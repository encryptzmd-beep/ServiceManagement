using System.Globalization;
using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Provisioning
{
    /// <summary>
    /// The applications and plans a new customer chooses (MainDB 84, SignupChoosePlans). The database checks every
    /// plan and price again when the business is created; this refuses what can never be right and writes the words.
    /// </summary>
    public static class SignupPlanRules
    {
        public const string ChooseOne = "Choose at least one application";
        public const string HelpSubject = "The set-up did not finish";
        public const int MaxProducts = 20;
        private static readonly string[] Cycles = { "Monthly", "Quarterly", "HalfYearly", "Yearly" };

        /// <summary>Why the choice is refused; null when it can go to the database.</summary>
        public static string? Problem(IReadOnlyCollection<SignupProduct>? products)
        {
            if (products == null || products.Count == 0) return ChooseOne;
            if (products.Count > MaxProducts || products.Any(p => p == null || p.ModuleId <= 0 || p.PlanId <= 0)
                || products.Select(p => p.ModuleId).Distinct().Count() != products.Count)
                return "Choose one plan for each application";
            if (products.Any(p => !string.IsNullOrWhiteSpace(p.BillingCycle) && !Cycles.Contains(p.BillingCycle)))
                return "Choose how often each paid plan is billed";
            return null;
        }

        /// <summary>The details the new steps require (the old form leaves them optional).</summary>
        public static string? MissingDetails(NewCompany c)
            => c.Address == null ? "Enter the address" : c.City == null ? "Enter the city" : c.PhoneNumber == null ? "Enter the phone number" : null;

        public static string Json(IEnumerable<SignupProduct> products)
            => JsonSerializer.Serialize(products.Select(p => new
            {
                moduleId = p.ModuleId,
                planId = p.PlanId,
                billingCycle = string.IsNullOrWhiteSpace(p.BillingCycle) ? null : p.BillingCycle,
                price = p.Price
            }));

        /// <summary>The customer's screens say "business" where the older messages say "company".</summary>
        public static string InBusinessWords(string message)
            => message.Replace("companies", "businesses").Replace("company", "business").Replace("Company", "Business");

        /// <summary>
        /// The short lines under a plan. The first plan lists what it has; a later one says "Everything in X" and
        /// only what it adds: more users or branches, no ads, more screens, other features.
        /// </summary>
        public static List<string> Points(SignupPlan plan, SignupPlan? previous,
            IReadOnlyCollection<SignupPlanMenu> menus, IReadOnlyCollection<SignupPlanFeature> features)
        {
            List<string> Screens(int planId) => menus.Where(m => m.PlanId == planId).Select(m => m.MenuName.Trim()).Distinct().ToList();
            List<SignupPlanFeature> Others(int planId) => features.Where(f => f.PlanId == planId && f.FeatureKey != "MaxBranches").ToList();
            string? Branches(int planId) => features.FirstOrDefault(f => f.PlanId == planId && f.FeatureKey == "MaxBranches")?.Value;

            var points = new List<string>();
            var size = $"{Count(plan.IncludedUsers, "user", "users")}, {BranchText(Branches(plan.PlanId))}";
            var screens = Screens(plan.PlanId);
            var others = Others(plan.PlanId);
            if (previous == null)
                points.Add(size);
            else
            {
                points.Add($"Everything in {previous.PlanName}");
                if (plan.IncludedUsers != previous.IncludedUsers || (Branches(plan.PlanId) ?? "1") != (Branches(previous.PlanId) ?? "1")) points.Add(size);
                if (previous.ShowAds && !plan.ShowAds) points.Add("No ads");
                screens = screens.Except(Screens(previous.PlanId)).ToList();
                var had = Others(previous.PlanId).ToDictionary(f => f.FeatureKey, f => f.Value);
                others = others.Where(f => !had.TryGetValue(f.FeatureKey, out var v) || v != f.Value).ToList();
            }
            if (screens.Count > 0) points.Add(string.Join(", ", screens));
            points.AddRange(others.Select(FeatureText).Where(t => t.Length > 0));
            return points;
        }

        private static string Count(int n, string one, string many) => n == 1 ? $"1 {one}" : $"{n} {many}";

        private static string BranchText(string? value)
            => value == "-1" ? "any number of branches"
               : int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n > 0 ? Count(n, "branch", "branches") : "1 branch";

        private static string FeatureText(SignupPlanFeature f)
        {
            var value = (f.Value ?? "").Trim();
            if (f.ValueType == "Flag") return value is "1" or "true" ? f.Name : "";
            if (value is "" or "0") return "";
            return value == "-1" ? $"{f.Name}: no limit" : $"{f.Name}: {value}";
        }

        /// <summary>The catalogue the steps show: each application with its plans, the Free plan first.</summary>
        public static List<SignupApplication> Catalogue(List<SignupApplication> apps, List<SignupPlan> plans,
            List<SignupPrice> prices, List<SignupPlanMenu> menus, List<SignupPlanFeature> features)
        {
            foreach (var app in apps)
            {
                app.Plans = plans.Where(p => p.ModuleId == app.ModuleId).ToList();
                SignupPlan? previous = null;
                foreach (var plan in app.Plans)
                {
                    plan.Prices = prices.Where(x => x.PlanId == plan.PlanId).OrderBy(x => Array.IndexOf(Cycles, x.BillingCycle)).ToList();
                    plan.Points = Points(plan, previous, menus, features);
                    previous = plan;
                }
            }
            return apps;
        }
    }
}
