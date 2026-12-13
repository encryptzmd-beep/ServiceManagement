namespace EncryptzBL.Common
{
    /// <summary>The kinds of SMS the platform sends (SmsLog.SmsType, MainDB 83) and how a number is shown in reports.</summary>
    public static class SmsTypes
    {
        public const string SignUp = "SignUp";
        public const string CustomerPortal = "CustomerPortal";
        public const string OwnNumber = "OwnNumber";

        /// <summary>
        /// The number with its middle digits hidden: "+919876543210" gives "+91 98•••••210". The log never
        /// keeps the whole number: the report only needs to tell rows apart.
        /// </summary>
        public static string Mask(string? e164)
        {
            var digits = new string((e164 ?? "").Where(char.IsDigit).ToArray());
            if (digits.Length < 6) return new string('•', digits.Length);
            var country = digits.Length > 10 ? digits[..(digits.Length - 10)] : "";
            var local = digits[country.Length..];
            var shown = local[..2] + new string('•', local.Length - 5) + local[^3..];
            return country.Length > 0 ? $"+{country} {shown}" : shown;
        }
    }
}

namespace EncryptzBL.Common.Platform
{
    /// <summary>Rules of the Reports page of the platform console (MainDB 83).</summary>
    public static class ReportRules
    {
        /// <summary>The longest period one report reads.</summary>
        public const int MaxDays = 366 * 5;

        /// <summary>Why a period cannot be read, or null when it can.</summary>
        public static string? PeriodProblem(DateTime? from, DateTime? to)
        {
            if (from == null || to == null) return "Choose the From and To dates.";
            if (to.Value.Date < from.Value.Date) return "The To date is before the From date.";
            if ((to.Value.Date - from.Value.Date).TotalDays > MaxDays) return "Choose a period of at most five years.";
            return null;
        }
    }
}
