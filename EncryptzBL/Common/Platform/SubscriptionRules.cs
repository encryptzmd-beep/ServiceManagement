using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// The checks of the tenant screens of the platform console before the procedures of MainDB 47
    /// run their own. Each returns null when the request is fine, else the message to show.
    /// </summary>
    public static partial class SubscriptionRules
    {
        public const string Trial = "Trial", Paid = "Paid", Free = "Free";
        public static readonly string[] Modes = { Trial, Paid, Free };
        public static readonly string[] BillingStates = { "Unassigned", "Managed" };

        /// <summary>THROW numbers of MainDB 47: over the licensed users, the license lock not taken.</summary>
        public const int UserLimitError = 51010, LicenseBusyError = 51011;

        /// <summary>A refusal of the database that is meant for the user as it is.</summary>
        public static bool IsLimitError(int sqlErrorNumber) => sqlErrorNumber is UserLimitError or LicenseBusyError;

        [GeneratedRegex("^[A-Z0-9_-]{2,50}$")] private static partial Regex CompanyCodePattern();
        [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")] private static partial Regex EmailPattern();
        [GeneratedRegex("^[A-Za-z0-9_.]{2,60}$")] private static partial Regex FlagKeyPattern();

        private static string? EndsOnProblem(string mode, string? cycle, DateTime? endsOn, DateTime today, DateTime? start = null)
        {
            if (!Modes.Contains(mode)) return "Choose trial, paid or free.";
            if (mode == Free) return null;
            if (endsOn == null || endsOn.Value.Date <= today.Date || (start != null && endsOn.Value.Date <= start.Value.Date))
                return "The end date must be after today.";
            if (mode == Paid && !CatalogueRules.BillingCycles.Contains(cycle ?? "")) return "Choose the billing cycle.";
            if (mode == Trial && (endsOn.Value.Date - (start ?? today).Date).TotalDays > 365) return "A trial cannot be longer than a year.";
            return null;
        }

        public static string? SubscriptionProblem(SetSubscriptionRequest? r, DateTime today)
        {
            if (r == null) return "Nothing to save.";
            if (r.CompanyId <= 0 || r.ModuleId <= 0 || r.PlanId <= 0) return "Choose the application and the plan.";
            if (!string.IsNullOrEmpty(r.RowVer) && !CatalogueRules.IsRowVer(r.RowVer)) return "Open the tenant again before saving.";
            if ((r.Reason ?? "").Trim().Length > 400) return "The reason is up to 400 characters.";
            return EndsOnProblem(r.Mode ?? "", r.BillingCycle, r.EndsOn, today, r.StartDate);
        }

        /// <summary>The checks of Put on plans before the database: a plan per application at most once,
        /// none also switched off, each plan as Add application checks it, and a reason.</summary>
        public static string? PutOnPlansProblem(PutOnPlansRequest? r, DateTime today)
        {
            if (r == null || r.CompanyId <= 0) return "Nothing to save.";
            var plans = r.Plans ?? new();
            var off = r.SwitchOff ?? new();
            if (plans.Count == 0) return "Choose a plan for at least one application.";
            if (plans.Count > 50 || off.Count > 50) return "Too many applications.";
            var ids = plans.Select(p => p?.ModuleId ?? 0).ToList();
            if (ids.Any(id => id <= 0) || ids.Distinct().Count() != ids.Count || off.Any(id => id <= 0 || ids.Contains(id)))
                return "Each application gets one plan or is switched off.";
            foreach (var p in plans)
            {
                var one = new SetSubscriptionRequest { CompanyId = r.CompanyId, ModuleId = p.ModuleId, PlanId = p.PlanId, Mode = p.Mode ?? "",
                                                       BillingCycle = p.BillingCycle, EndsOn = p.EndsOn };
                if (SubscriptionProblem(one, today) is { } problem) return problem;
            }
            return ReasonProblem(r.Reason);
        }

        public static string? LicensesProblem(SetLicensesRequest? r, DateTime today)
        {
            if (r == null || r.CompanyId <= 0) return "Nothing to save.";
            if (r.PurchasedUsers is < 0 or > 100000) return "Give the number of extra users (0 or more).";
            if (r.PurchasedBranches is < 0 or > 100000) return "Give the number of extra branches (0 or more).";
            if ((r.PurchasedUsers > 0 || r.PurchasedBranches > 0) && (r.ValidUntil == null || r.ValidUntil.Value.Date < today.Date))
                return "Extra users and branches need a valid-until date, today or later.";
            if (!string.IsNullOrEmpty(r.RowVer) && !CatalogueRules.IsRowVer(r.RowVer)) return "Open the tenant again before saving.";
            return null;
        }

        public static string? ReasonProblem(string? reason)
        {
            var text = (reason ?? "").Trim();
            if (text.Length == 0) return "Give the reason.";
            return text.Length > 400 ? "The reason is up to 400 characters." : null;
        }

        public static string? CreateTenantProblem(CreateTenantRequest? r, DateTime today)
        {
            if (r == null) return "Nothing to save.";
            if (r.RequestKey == Guid.Empty) return "Open the form again.";
            var name = (r.CompanyName ?? "").Trim();
            if (name.Length is 0 or > 200) return "Give the company name (up to 200 characters).";
            if (!CompanyCodePattern().IsMatch((r.CompanyCode ?? "").Trim().ToUpperInvariant()))
                return "The company code needs 2 to 50 letters, digits, - or _.";
            if (r.PartnerId <= 0) return "Choose the partner.";
            var email = (r.OwnerEmail ?? "").Trim();
            if (email.Length > 256 || !EmailPattern().IsMatch(email)) return "Give the owner's e-mail.";
            if ((r.OwnerMobile ?? "").Trim().Length > 20) return "The mobile number is too long.";
            if (r.Products == null || r.Products.Count == 0) return "Choose at least one application.";
            if (r.Products.Select(p => p.ModuleId).Distinct().Count() != r.Products.Count) return "Each application once.";
            foreach (var p in r.Products)
            {
                if (p.ModuleId <= 0 || p.PlanId <= 0) return "Choose a plan for each application.";
                if (EndsOnProblem(p.Mode ?? "", p.BillingCycle, p.EndsOn, today) is { } problem) return problem;
            }
            if (r.PurchasedUsers is < 0 or > 100000) return "Give the number of extra users (0 or more).";
            if (r.PurchasedUsers > 0 && (r.LicenseValidUntil == null || r.LicenseValidUntil.Value.Date < today.Date))
                return "Extra users need a valid-until date, today or later.";
            return null;
        }

        public static string? FlagProblem(SaveFeatureFlagRequest? r)
        {
            if (r == null) return "Nothing to save.";
            if (!FlagKeyPattern().IsMatch((r.FlagKey ?? "").Trim())) return "The key needs 2 to 60 letters, digits, . or _.";
            var name = (r.Name ?? "").Trim();
            if (name.Length is 0 or > 100) return "Give the name (up to 100 characters).";
            if ((r.Description ?? "").Trim().Length > 400) return "The description is up to 400 characters.";
            if (!r.IsNew && !CatalogueRules.IsRowVer(r.RowVer)) return "Open the flag again before saving.";
            return null;
        }

        /// <summary>
        /// Null when one more active branch fits the plan, else the message. Limit null = not limited,
        /// -1 = no limit; otherwise the number of active branches allowed.
        /// </summary>
        public static string? BranchLimitProblem(int? limit, int otherActiveBranches)
        {
            if (limit is null or < 0 || otherActiveBranches + 1 <= limit) return null;
            return limit == 0
                ? "The company's plan has no branches. Change its plan first."
                : $"The company's plan allows {limit} active branch(es) and all are in use. Change its plan or deactivate a branch.";
        }

        /// <summary>A referral code as it may come from a link: up to 16 letters and digits, else nothing.</summary>
        public static string? CleanReferral(string? code)
        {
            var c = (code ?? "").Trim().ToUpperInvariant();
            return c.Length is >= 4 and <= 16 && c.All(ch => ch is >= 'A' and <= 'Z' or >= '0' and <= '9') ? c : null;
        }
    }
}
