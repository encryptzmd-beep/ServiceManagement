using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The LUT / bond of a branch (Finance Settings › Branches &amp; GST, ProjectDB 92): exports and supplies to a SEZ
    /// without IGST need one valid on the invoice date. One per period (usually a financial year); old ones are kept.
    /// </summary>
    public static class BranchLutRules
    {
        private static readonly Regex ArnShape = new("^[0-9A-Z]{10,20}$", RegexOptions.Compiled);

        /// <summary>The LUT shown for a branch: the one valid today, else the latest.</summary>
        public static BranchLutDto? Current(IEnumerable<BranchLutDto> luts, DateTime today)
        {
            var list = luts.ToList();
            return list.Where(l => l.ValidFrom.Date <= today.Date && l.ValidTo.Date >= today.Date).OrderByDescending(l => l.ValidFrom).FirstOrDefault()
                ?? list.OrderByDescending(l => l.ValidFrom).FirstOrDefault();
        }

        /// <summary>Why a LUT may not be saved; null when it may. Nothing typed = nothing to save.</summary>
        public static string? Problem(string? arn, DateTime? from, DateTime? to, bool regular)
        {
            var a = Clean(arn);
            if (a == null && from == null && to == null) return null;
            if (!regular) return "Only a regular GST registration files a LUT.";
            if (a == null) return "Enter the LUT / bond ARN.";
            if (!ArnShape.IsMatch(a)) return "The LUT ARN has 10 to 20 letters and digits.";
            if (from == null || to == null) return "Give the dates the LUT is valid from and to.";
            if (to.Value.Date < from.Value.Date) return "The LUT cannot end before it starts.";
            if ((to.Value - from.Value).TotalDays > 366) return "A LUT is valid for at most one financial year.";
            return null;
        }

        public static string? Clean(string? arn) => string.IsNullOrWhiteSpace(arn) ? null : arn.Trim().ToUpperInvariant();

        /// <summary>The audit text of a LUT.</summary>
        public static string? Text(string? arn, DateTime? from, DateTime? to)
            => Clean(arn) is { } a ? $"{a} ({from:dd-MM-yyyy} to {to:dd-MM-yyyy})" : null;
    }
}
