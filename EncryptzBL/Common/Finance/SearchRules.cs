using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Finance › Search everything (page 61): the words typed.</summary>
    public static class SearchRules
    {
        public const int MinLength = 2, MaxLength = 100, Take = 5, MoreTake = 20;
        /// <summary>The kinds "Show more" asks for, one at a time.</summary>
        public static readonly string[] Kinds = { "ledgers", "items", "serials", "vouchers", "amount" };

        /// <summary>One space between words, none around them.</summary>
        public static string Clean(string? words)
        {
            var s = Regex.Replace(words ?? "", @"\s+", " ").Trim();
            return s.Length > MaxLength ? s[..MaxLength].Trim() : s;
        }

        /// <summary>15000, 15,000, 1,18,000.50 or ₹ 15,000.00; anything else is not an amount.</summary>
        public static decimal? Amount(string words)
        {
            var m = Regex.Match(words, @"^(?:₹|Rs\.?)?\s*(\d{1,3}(?:,\d{2,3})+|\d{1,13})(\.\d{1,2})?$", RegexOptions.IgnoreCase);
            if (!m.Success) return null;
            var digits = m.Groups[1].Value.Replace(",", "");
            if (digits.Length > 13) return null;
            var v = decimal.Parse(digits + m.Groups[2].Value, CultureInfo.InvariantCulture);
            return v > 0 ? v : null;
        }

        /// <summary>The scope cut down to the one kind "Show more" asks for.</summary>
        public static SearchScope Only(SearchScope s, string? kind) => kind == null ? s : new SearchScope
        {
            Ledgers = s.Ledgers && kind == "ledgers", Balance = s.Balance, Items = s.Items && kind == "items", Stock = s.Stock, Serials = s.Serials && kind == "serials",
            Types = kind is "vouchers" or "amount" ? s.Types : new(), Returns = kind is "vouchers" or "amount" ? s.Returns : new(),
        };
    }
}
