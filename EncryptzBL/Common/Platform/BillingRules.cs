using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// The checks and the arithmetic of platform billing (SaaS plan, Phase 4, MainDB 48): GST state
    /// codes, the GSTIN and its check character, the GST of a line (CGST + SGST within the seller's
    /// state, IGST outside it), invoice numbers, and the forms of payments, extensions, suspensions,
    /// seller details and upgrade requests. Each check returns null when fine, else the message.
    /// The procedures make the same checks again.
    /// </summary>
    public static partial class BillingRules
    {
        /// <summary>GST state codes (the first two digits of a GSTIN) and their names.</summary>
        public static readonly IReadOnlyDictionary<string, string> States = new Dictionary<string, string>
        {
            ["01"] = "Jammu and Kashmir", ["02"] = "Himachal Pradesh", ["03"] = "Punjab", ["04"] = "Chandigarh",
            ["05"] = "Uttarakhand", ["06"] = "Haryana", ["07"] = "Delhi", ["08"] = "Rajasthan", ["09"] = "Uttar Pradesh",
            ["10"] = "Bihar", ["11"] = "Sikkim", ["12"] = "Arunachal Pradesh", ["13"] = "Nagaland", ["14"] = "Manipur",
            ["15"] = "Mizoram", ["16"] = "Tripura", ["17"] = "Meghalaya", ["18"] = "Assam", ["19"] = "West Bengal",
            ["20"] = "Jharkhand", ["21"] = "Odisha", ["22"] = "Chhattisgarh", ["23"] = "Madhya Pradesh", ["24"] = "Gujarat",
            ["26"] = "Dadra and Nagar Haveli and Daman and Diu", ["27"] = "Maharashtra", ["29"] = "Karnataka", ["30"] = "Goa",
            ["31"] = "Lakshadweep", ["32"] = "Kerala", ["33"] = "Tamil Nadu", ["34"] = "Puducherry",
            ["35"] = "Andaman and Nicobar Islands", ["36"] = "Telangana", ["37"] = "Andhra Pradesh", ["38"] = "Ladakh",
            ["97"] = "Other Territory"
        };

        public static readonly string[] PaymentModes = { "Cash", "BankTransfer", "UPI", "Cheque", "Card", "Other" };
        public static readonly string[] DashboardTiles =
            { "ActiveTenants", "TrialsEnding", "InGrace", "DroppedToFree", "DueThisMonth", "Unassigned", "Suspended", "ProvisionFailed", "UpgradeRequests",
              "Expiring30", "NewThisMonth", "TrialsRunning" };

        private const string GstinChars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

        [GeneratedRegex("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")] private static partial Regex GstinPattern();
        [GeneratedRegex("^[0-9]{4,8}$")] private static partial Regex SacPattern();
        [GeneratedRegex("^[A-Z0-9]{1,4}$")] private static partial Regex PrefixPattern();
        [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")] private static partial Regex EmailPattern();

        public static bool IsStateCode(string? code) => code != null && States.ContainsKey(code);

        /// <summary>A GSTIN of the right shape, a known state and the right check character.</summary>
        public static bool IsGstin(string? gstin)
        {
            var g = (gstin ?? "").Trim().ToUpperInvariant();
            if (!GstinPattern().IsMatch(g) || !IsStateCode(g[..2])) return false;
            var sum = 0;
            for (var i = 0; i < 14; i++)
            {
                var product = GstinChars.IndexOf(g[i]) * (i % 2 == 0 ? 1 : 2);
                sum += product / 36 + product % 36;
            }
            return g[14] == GstinChars[(36 - sum % 36) % 36];
        }

        /// <summary>The GST of one line, rounded to the paisa: CGST and SGST each half the rate within the state, IGST outside it.</summary>
        public static (decimal Cgst, decimal Sgst, decimal Igst) Gst(decimal taxable, decimal ratePercent, bool interState)
        {
            if (interState) return (0, 0, Math.Round(taxable * ratePercent / 100, 2, MidpointRounding.AwayFromZero));
            var half = Math.Round(taxable * ratePercent / 200, 2, MidpointRounding.AwayFromZero);
            return (half, half, 0);
        }

        /// <summary>The financial year (April to March) of a day, as 4 digits: 2627 for April 2026 to March 2027.</summary>
        public static string FinancialYear(DateTime day)
        {
            var start = day.Month >= 4 ? day.Year : day.Year - 1;
            return $"{start % 100:00}{(start + 1) % 100:00}";
        }

        /// <summary>EZ/2627/00001: at most 16 characters, as GST asks.</summary>
        public static string InvoiceNo(string prefix, DateTime day, int serial)
            => $"{prefix}/{FinancialYear(day)}/{serial:00000}";

        private static readonly Dictionary<string, int> CycleMonths = new()
            { ["Monthly"] = 1, ["Quarterly"] = 3, ["HalfYearly"] = 6, ["Yearly"] = 12 };

        /// <summary>The last day of some billing periods that start on the day (1 Jan, monthly, 2 → 28 Feb).</summary>
        public static DateTime PeriodEnd(DateTime from, string cycle, int periods)
            => from.Date.AddMonths(CycleMonths[cycle] * periods).AddDays(-1);

        public static string? ReasonProblem(string? reason) => SubscriptionRules.ReasonProblem(reason);

        public static string? ExtendProblem(ExtendSubscriptionRequest? r, DateTime today)
        {
            if (r == null || r.SubscriptionId <= 0) return "Nothing to extend.";
            if (r.NewEndsOn == null || r.NewEndsOn.Value.Date < today.Date) return "The new end date cannot be in the past.";
            if (!CatalogueRules.IsRowVer(r.RowVer)) return "Open the tenant again before saving.";
            return ReasonProblem(r.Reason);
        }

        public static string? ProfileProblem(SaveBillingProfileRequest? r)
        {
            if (r == null) return "Nothing to save.";
            var name = (r.SellerName ?? "").Trim();
            if (name.Length is 0 or > 200) return "Give the seller's name (up to 200 characters).";
            if (!IsGstin(r.SellerGstin)) return "Give a valid GSTIN of the seller (15 characters; the last one is a check character).";
            if (!IsStateCode(r.SellerStateCode)) return "Choose the seller's state.";
            if ((r.SellerGstin ?? "").Trim().ToUpperInvariant()[..2] != r.SellerStateCode) return "The GSTIN does not belong to the chosen state.";
            var address = (r.SellerAddress ?? "").Trim();
            if (address.Length is 0 or > 400) return "Give the seller's address (up to 400 characters).";
            var email = (r.SellerEmail ?? "").Trim();
            if (email.Length > 0 && (email.Length > 256 || !EmailPattern().IsMatch(email))) return "The e-mail is not valid.";
            if ((r.SellerPhone ?? "").Trim().Length > 20) return "The phone number is too long.";
            if (!SacPattern().IsMatch((r.SacCode ?? "").Trim())) return "The SAC code has 4 to 8 digits.";
            if (!PrefixPattern().IsMatch((r.InvoicePrefix ?? "").Trim().ToUpperInvariant())) return "The invoice prefix has 1 to 4 letters or digits.";
            if (!CatalogueRules.IsRowVer(r.RowVer)) return "Open the seller details again before saving.";
            return null;
        }

        public static string? PaymentProblem(RecordPlatformPaymentRequest? r, DateTime today)
        {
            if (r == null || r.CompanyId <= 0) return "Nothing to save.";
            if (r.RequestKey == Guid.Empty) return "Open the form again.";
            if (!PaymentModes.Contains(r.Mode ?? "")) return "Choose how it was paid.";
            if (r.PaidOn == null || r.PaidOn.Value.Date > today.Date) return "The payment date cannot be in the future.";
            if ((r.Reference ?? "").Trim().Length > 100) return "The reference is up to 100 characters.";
            if ((r.Notes ?? "").Trim().Length > 400) return "The note is up to 400 characters.";
            var buyer = (r.BuyerName ?? "").Trim();
            if (buyer.Length is 0 or > 200) return "Give the name to bill (up to 200 characters).";
            if (!IsStateCode(r.BuyerStateCode)) return "Choose the state of the buyer.";
            var gstin = (r.BuyerGstin ?? "").Trim().ToUpperInvariant();
            if (gstin.Length > 0 && !IsGstin(gstin)) return "The buyer's GSTIN is not valid.";
            if (gstin.Length > 0 && gstin[..2] != r.BuyerStateCode) return "The GSTIN does not belong to the chosen state.";
            if ((r.BuyerAddress ?? "").Trim().Length > 400) return "The address is up to 400 characters.";
            if (r.Lines == null || r.Lines.Count == 0) return "Add at least one line.";
            if (r.Lines.Count > 20) return "Up to 20 lines.";
            if (r.Lines.Count(l => l.Kind == "Users") > 1) return "One line of extra users.";
            if (r.Lines.Where(l => l.Kind == "Plan").GroupBy(l => l.ModuleId).Any(g => g.Count() > 1)) return "Each application once.";
            foreach (var l in r.Lines)
            {
                if (l.Kind is not ("Plan" or "Users")) return "Each line is a plan or extra users.";
                if (l.Kind == "Plan" && (l.ModuleId is null or <= 0 || l.PlanId is null or <= 0)) return "Choose the application and the plan of each line.";
                if (l.Kind == "Users" && l.Users is null or < 1 or > 100000) return "Give the number of extra users.";
                if (!CycleMonths.ContainsKey(l.BillingCycle ?? "")) return "Choose the billing cycle of each line.";
                if (l.Periods is < 1 or > 36) return "Each line is 1 to 36 periods.";
                if (l.FromDate == null || l.ToDate == null || l.ToDate.Value.Date < l.FromDate.Value.Date || l.ToDate.Value.Date < today.Date)
                    return "Each line needs dates, ending today or later.";
                var description = (l.Description ?? "").Trim();
                if (description.Length is 0 or > 300) return "Each line needs a description (up to 300 characters).";
                if (l.Taxable is < 0 or > 10_000_000) return "Give the amount of each line (before GST).";
                if (decimal.Round(l.Taxable, 2) != l.Taxable) return "Amounts have at most two decimals.";
                if (l.GstPercent is < 0 or > 28) return "GST is 0 to 28 %.";
            }
            return null;
        }

        public static string? UpgradeProblem(UpgradeRequestCreate? r)
        {
            if (r == null) return "Nothing to send.";
            if (r.Kind == "Plan" && string.IsNullOrWhiteSpace(r.ModuleKey)) return "Choose the application.";
            if (r.Kind == "Users" && r.WantedUsers is null or < 1 or > 10000) return "Give the number of users you need (1 or more).";
            if (r.Kind is not ("Plan" or "Users")) return "Choose what you want.";
            if ((r.Note ?? "").Trim().Length > 400) return "The note is up to 400 characters.";
            return null;
        }

        /// <summary>The message shown to a suspended tenant's users: with the reason when there is one.</summary>
        public static string SuspendedMessage(string? reason)
        {
            var r = (reason ?? "").Trim();
            return r.Length == 0
                ? "This company's account is suspended. Please contact Encryptz."
                : $"This company's account is suspended: {r}. Please contact Encryptz.";
        }
    }
}
