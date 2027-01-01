using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of Finance Settings that need no database: GSTIN check, voucher number format,
    /// and the allowed values of every setting. Shared by the API and the tests.
    /// </summary>
    public static class FinanceRules
    {
        /// <summary>A GST document number may be at most 16 characters (GST invoice rules).</summary>
        public const int GstNumberMaxLength = 16;

        private const string Chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        private static readonly Regex GstinShape = new(@"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$", RegexOptions.CultureInvariant);

        /// <summary>The Indian state and UT codes used in GSTINs (first two digits).</summary>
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
            ["97"] = "Other Territory",
        };

        /// <summary>The check character of the first 14 characters of a GSTIN.</summary>
        public static char GstinCheckChar(string first14)
        {
            var sum = 0;
            for (var i = 0; i < 14; i++)
            {
                var product = Chars.IndexOf(first14[i]) * (i % 2 == 0 ? 1 : 2);
                sum += product / 36 + product % 36;
            }
            return Chars[(36 - sum % 36) % 36];
        }

        /// <summary>Null when the GSTIN is right; otherwise what is wrong, in words for the screen.</summary>
        public static string? GstinProblem(string? gstin)
        {
            var g = (gstin ?? "").Trim().ToUpperInvariant();
            if (g.Length != 15) return "A GSTIN has 15 characters.";
            if (!GstinShape.IsMatch(g)) return "This is not the shape of a GSTIN (e.g. 32AABCM1234F1Z5).";
            if (!States.ContainsKey(g[..2])) return "The first two digits are not a state code.";
            if (GstinCheckChar(g[..14]) != g[14]) return "GSTIN check digit does not match.";
            return null;
        }

        public static string? StateOfGstin(string? gstin)
            => gstin != null && gstin.Length >= 2 && States.ContainsKey(gstin[..2]) ? gstin[..2] : null;

        /// <summary>The financial year a date falls in, by its first month (April = 4).</summary>
        public static (DateTime Start, DateTime End) FinancialYear(DateTime date, int startMonth = 4)
        {
            var year = date.Month >= startMonth ? date.Year : date.Year - 1;
            var start = new DateTime(year, startMonth, 1);
            return (start, start.AddYears(1).AddDays(-1));
        }

        /// <summary>The year part of a number: 1 = 27-28, 2 = 2027-28, 3 = 2728.</summary>
        public static string FyText(DateTime fyStart, int format) => format switch
        {
            1 => $"{fyStart:yy}-{fyStart.AddYears(1):yy}",
            2 => $"{fyStart:yyyy}-{fyStart.AddYears(1):yy}",
            3 => $"{fyStart:yy}{fyStart.AddYears(1):yy}",
            _ => "",
        };

        public static readonly string[] PartCodes = { "P", "B", "Y", "M", "N", "S" };

        /// <summary>The order of the parts, checked: each of P, B, Y, M, N, S exactly once.</summary>
        public static bool ValidPartOrder(string? order)
        {
            var parts = (order ?? "").Split(',', StringSplitOptions.TrimEntries);
            return parts.Length == PartCodes.Length && PartCodes.All(p => parts.Count(x => x == p) == 1);
        }

        /// <summary>
        /// A voucher number of a series, e.g. INV/HO/27-28/0001. Parts that are switched off or
        /// empty are left out together with their separator.
        /// </summary>
        public static string FormatNumber(NumberFormat f, long number, DateTime date, int fyStartMonth = 4)
            => Compose(f, number.ToString(CultureInfo.InvariantCulture).PadLeft(Math.Clamp(f.Digits, 3, 6), '0'), date, fyStartMonth);

        /// <summary>The number with {N} where the counter goes (the voucher save puts the next number there).</summary>
        public static string NumberTemplate(NumberFormat f, DateTime date, int fyStartMonth = 4) => Compose(f, "{N}", date, fyStartMonth);

        private static string Compose(NumberFormat f, string numberText, DateTime date, int fyStartMonth)
        {
            var (fyStart, _) = FinancialYear(date, fyStartMonth);
            var values = new Dictionary<string, string>
            {
                ["P"] = (f.PrefixText ?? "").Trim(),
                ["B"] = f.IncludeBranch ? (f.BranchCode ?? "").Trim() : "",
                ["Y"] = FyText(fyStart, f.FyFormat),
                ["M"] = f.IncludeMonth ? date.ToString("MM", CultureInfo.InvariantCulture) : "",
                ["N"] = numberText,
                ["S"] = (f.SuffixText ?? "").Trim(),
            };
            var order = ValidPartOrder(f.PartOrder) ? f.PartOrder!.Split(',', StringSplitOptions.TrimEntries) : PartCodes;
            var sep = string.IsNullOrEmpty(f.Separator) ? "" : f.Separator;
            return string.Join(sep, order.Select(p => values[p]).Where(v => v.Length > 0));
        }

        /// <summary>The longest number the series can give (all digits used, month 12): checked against 16.</summary>
        public static int LongestNumberLength(NumberFormat f)
            => FormatNumber(f, (long)Math.Pow(10, Math.Clamp(f.Digits, 3, 6)) - 1, new DateTime(2099, 12, 1)).Length;

        /// <summary>Null when the series can be saved; otherwise why not.</summary>
        public static string? SeriesProblem(NumberFormat f)
        {
            if (f.Digits < 3 || f.Digits > 6) return "Number digits must be 3 to 6.";
            if (!ValidPartOrder(f.PartOrder)) return "The order of the number parts is not valid.";
            if (f.Separator is { Length: > 0 } s && !new[] { "/", "-", "." }.Contains(s)) return "The separator must be / - . or none.";
            if ((f.PrefixText ?? "").Length > 10 || (f.SuffixText ?? "").Length > 10) return "Prefix and suffix are at most 10 characters.";
            if (!Regex.IsMatch((f.PrefixText ?? "") + (f.SuffixText ?? ""), @"^[A-Za-z0-9/\-]*$"))
                return "Prefix and suffix may use letters, digits, / and - only (GST rule).";
            if (f.FyFormat < 0 || f.FyFormat > 3) return "Unknown financial year format.";
            var longest = LongestNumberLength(f);
            if (longest > GstNumberMaxLength)
                return $"The number can be {longest} characters long; GST allows at most {GstNumberMaxLength}. Shorten the prefix, suffix or digits.";
            return null;
        }

        /// <summary>The settings this page saves and the values each may take (null = free text checked elsewhere).</summary>
        public static readonly IReadOnlyDictionary<string, string[]?> SettingValues = new Dictionary<string, string[]?>
        {
            ["Finance.Enabled"] = new[] { "0", "1" },
            ["Books.StartDate"] = null,
            ["Books.FyStartMonth"] = new[] { "4" },
            ["Qty.Decimals"] = new[] { "0", "2", "3", "4" },
            ["Rate.Decimals"] = new[] { "2", "3", "4" },
            ["Invoice.Rounding"] = new[] { "0", "0.5", "1" },
            ["Voucher.DateDefault"] = new[] { "Today", "LastUsed" },
            ["Stock.ReduceOn"] = new[] { "Invoice", "Despatch" },
            ["Stock.Negative"] = new[] { "Allow", "Warn", "Block" },
            ["Stock.Costing"] = new[] { "Average", "FIFO" },
            ["Stock.TrackingAllowed"] = new[] { "0", "1" },
            ["Stock.MultipleGodowns"] = new[] { "0", "1" },
            ["Party.CreditLimitMode"] = new[] { "Warn", "Block" },
            ["Party.DefaultCreditDays"] = null,
            ["Party.OverdueWarning"] = new[] { "0", "1" },
            ["Approval.Enabled"] = new[] { "0", "1" },
            ["Print.UpiId"] = null,
            ["Print.UpiName"] = null,
        };

        private static readonly Regex UpiId = new(@"^[A-Za-z0-9.\-_]{2,256}@[A-Za-z]{2,64}$", RegexOptions.CultureInvariant);

        /// <summary>Null when the value is allowed for the key.</summary>
        public static string? SettingProblem(string key, string? value)
        {
            if (!SettingValues.TryGetValue(key, out var allowed)) return $"Unknown setting {key}.";
            var v = (value ?? "").Trim();
            if (allowed != null) return allowed.Contains(v) ? null : $"{key}: choose one of {string.Join(", ", allowed)}.";
            return key switch
            {
                "Books.StartDate" => DateTime.TryParseExact(v, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
                    ? null : "Enter the books start date.",
                "Party.DefaultCreditDays" => int.TryParse(v, out var d) && d >= 0 && d <= 365 ? null : "Credit days must be 0 to 365.",
                "Print.UpiId" => v.Length == 0 || UpiId.IsMatch(v) ? null : "Enter a UPI ID like name@bank.",
                "Print.UpiName" => v.Length <= 60 ? null : "The payee name is at most 60 characters.",
                _ => null,
            };
        }

        /// <summary>The audit text of a change: JSON list of { field, old, new } for the fields that differ.</summary>
        public static string Changes(IEnumerable<(string Field, object? Old, object? New)> fields)
        {
            var sb = new StringBuilder("[");
            var first = true;
            foreach (var (field, oldValue, newValue) in fields)
            {
                var o = Text(oldValue);
                var n = Text(newValue);
                if (o == n) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"field\":").Append(Json(field)).Append(",\"old\":").Append(Json(o)).Append(",\"new\":").Append(Json(n)).Append('}');
            }
            return sb.Append(']').ToString();
        }

        private static string Text(object? v) => v switch
        {
            null => "",
            DateTime d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            bool b => b ? "1" : "0",
            IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
            _ => v.ToString() ?? "",
        };

        private static string Json(string s) => System.Text.Json.JsonSerializer.Serialize(s);
    }

    /// <summary>What decides the look of a voucher number.</summary>
    public sealed class NumberFormat
    {
        public string? PrefixText { get; set; }
        public string? SuffixText { get; set; }
        public string? Separator { get; set; }
        public bool IncludeBranch { get; set; }
        public string? BranchCode { get; set; }
        public int FyFormat { get; set; }
        public bool IncludeMonth { get; set; }
        public string? PartOrder { get; set; } = "P,B,Y,M,N,S";
        public int Digits { get; set; } = 4;
    }
}
