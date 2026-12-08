using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// The checks of the Plans and prices and Sales partners screens, before the procedures run
    /// their own (MainDB 46). Each returns null when the request is fine, else the message to show.
    /// </summary>
    public static partial class CatalogueRules
    {
        public static readonly string[] BillingCycles = { "Monthly", "Quarterly", "HalfYearly", "Yearly" };

        [GeneratedRegex("^[A-Z0-9_-]{2,40}$")] private static partial Regex PlanCodePattern();
        [GeneratedRegex("^[A-Z0-9_-]{2,30}$")] private static partial Regex PartnerCodePattern();
        [GeneratedRegex("^[A-Za-z0-9_]{2,50}$")] private static partial Regex FeatureKeyPattern();
        [GeneratedRegex("^[A-Z0-9]{15}$")] private static partial Regex GstinPattern();
        [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")] private static partial Regex EmailPattern();
        [GeneratedRegex(@"^0x[0-9A-Fa-f]{16}$")] private static partial Regex RowVerPattern();

        public static bool IsRowVer(string? value) => !string.IsNullOrEmpty(value) && RowVerPattern().IsMatch(value);

        public static string? PlanProblem(SavePlanRequest? r)
        {
            if (r == null) return "Nothing to save.";
            if (r.ModuleId <= 0) return "Choose the application.";
            if (!PlanCodePattern().IsMatch((r.PlanCode ?? "").Trim().ToUpperInvariant()))
                return "The plan code needs 2 to 40 letters, digits, - or _.";
            var name = (r.PlanName ?? "").Trim();
            if (name.Length is 0 or > 100) return "Give the plan a name (up to 100 characters).";
            if ((r.Description ?? "").Trim().Length > 400) return "The description is up to 400 characters.";
            if (r.TrialDays is < 0 or > 365 || r.GraceDays is < 0 or > 90) return "Trial days are 0 to 365 and grace days 0 to 90.";
            if (r.IncludedUsers is < 1 or > 100000) return "A plan includes at least 1 user.";
            if (r.IsDefaultTrial && r.IsFree) return "A Free plan cannot be the default trial.";
            if (r.IsDefaultTrial && r.TrialDays < 1) return "The default trial plan needs at least 1 trial day.";
            if (r.IsDefaultTrial && !r.IsActive) return "An inactive plan cannot be the default trial.";
            if (r.PlanId > 0 && !IsRowVer(r.RowVer)) return "Open the plan again before saving.";
            foreach (var f in r.Features ?? new())
            {
                if (!FeatureKeyPattern().IsMatch(f.FeatureKey ?? "")) return "A feature value is not valid.";
                if (f.Value < -1) return "A limit is a number; -1 means no limit.";
            }
            if ((r.Features ?? new()).GroupBy(f => f.FeatureKey).Any(g => g.Count() > 1)) return "A feature is listed twice.";
            return null;
        }

        /// <summary>today: the India date (prices start today or later).</summary>
        public static string? PriceProblem(SetPriceRequest? r, DateTime today, bool needsPlan)
        {
            if (r == null) return "Nothing to save.";
            if (needsPlan && r.PlanId <= 0) return "Choose the plan.";
            if (!BillingCycles.Contains(r.BillingCycle)) return "Choose the billing cycle.";
            if (r.EffectiveFrom.Date < today.Date) return "A price starts today or later.";
            if (r.EffectiveFrom.Date > today.Date.AddYears(2)) return "A price starts within two years.";
            if (r.Price is { } price)
            {
                if (price < 0 || price > 10_000_000) return "The price is 0 to 1,00,00,000.";
                if (decimal.Round(price, 2) != price) return "The price has at most 2 decimals.";
                if (r.GstPercent is < 0 or > 28) return "GST is 0 to 28 %.";
            }
            return null;
        }

        public static string? FeatureProblem(SaveFeatureRequest? r)
        {
            if (r == null) return "Nothing to save.";
            if (r.ModuleId <= 0) return "Choose the application.";
            if (!FeatureKeyPattern().IsMatch((r.FeatureKey ?? "").Trim()))
                return "The feature key needs 2 to 50 letters, digits or _ (for example MaxBranches).";
            if ((r.Name ?? "").Trim().Length is 0 or > 100) return "Give the feature a name (up to 100 characters).";
            if (r.ValueType is not ("Flag" or "Limit")) return "A feature is a switch (Flag) or a number (Limit).";
            if ((r.Description ?? "").Trim().Length > 400) return "The description is up to 400 characters.";
            return null;
        }

        public static string? PartnerProblem(SaveSalesPartnerRequest? r)
        {
            if (r == null) return "Nothing to save.";
            if (!PartnerCodePattern().IsMatch((r.PartnerCode ?? "").Trim().ToUpperInvariant()))
                return "The partner code needs 2 to 30 letters, digits, - or _.";
            if ((r.PartnerName ?? "").Trim().Length is 0 or > 200) return "Give the partner's name (up to 200 characters).";
            var email = (r.Email ?? "").Trim();
            if (email.Length > 0 && (email.Length > 256 || !EmailPattern().IsMatch(email))) return "The e-mail is not valid.";
            var gstin = (r.GSTIN ?? "").Trim().ToUpperInvariant();
            if (gstin.Length > 0 && !GstinPattern().IsMatch(gstin)) return "A GSTIN has 15 letters and digits.";
            if ((r.Mobile ?? "").Trim().Length > 20) return "The mobile number is too long.";
            if ((r.ContactPerson ?? "").Trim().Length > 150) return "The contact person is up to 150 characters.";
            if ((r.Address ?? "").Trim().Length > 400) return "The address is up to 400 characters.";
            if ((r.City ?? "").Trim().Length > 100 || (r.State ?? "").Trim().Length > 100) return "City and state are up to 100 characters.";
            if (r.PartnerId > 0 && !IsRowVer(r.RowVer)) return "Open the partner again before saving.";
            return null;
        }
    }
}
