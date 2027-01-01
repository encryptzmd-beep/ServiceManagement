using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The HSN / SAC list (MainDB 109 standard list, ProjectDB 85 a tenant's own list): what a code, a rate
    /// change and an import row may be. Shared by the platform console and Finance.
    /// </summary>
    public static class HsnRules
    {
        public const string Standard = "Standard";
        public const string Own = "Own";
        public const int MaxImportRows = 2000;

        /// <summary>The GST rates in use (full rate, CGST + SGST or IGST).</summary>
        public static readonly decimal[] Rates = { 0m, 0.1m, 0.25m, 1.5m, 3m, 5m, 6m, 12m, 18m, 28m, 40m };

        private static readonly Regex StandardCode = new(@"^(\d{2}|\d{4}|\d{6}|\d{8})$", RegexOptions.CultureInvariant);
        private static readonly Regex OwnCode = new(@"^[A-Za-z0-9]{2,20}$", RegexOptions.CultureInvariant);
        private static readonly Regex Uqc = new(@"^[A-Z]{3}$", RegexOptions.CultureInvariant);

        /// <summary>Spaces and dots out, as people type "8415 10 10" or "8415.10".</summary>
        public static string CleanCode(string? code) => Regex.Replace(code ?? "", @"[\s.]", "").ToUpperInvariant();

        /// <summary>Goods (G) or services (S); a code of chapter 99 is a service.</summary>
        public static char KindOf(string code) => code.StartsWith("99", StringComparison.Ordinal) ? 'S' : 'G';

        /// <summary>Null when the code head may be saved. <paramref name="own"/>: a tenant's own code (letters too, up to 20).</summary>
        public static string? CodeProblem(HsnSaveDto dto, bool own)
        {
            dto.Code = CleanCode(dto.Code);
            dto.Description = (dto.Description ?? "").Trim();
            dto.Uqc = string.IsNullOrWhiteSpace(dto.Uqc) ? null : dto.Uqc.Trim().ToUpperInvariant();
            dto.Kind = (dto.Kind ?? "").Trim().ToUpperInvariant();
            if (dto.HsnSacId == 0)
            {
                if (own ? !OwnCode.IsMatch(dto.Code) : !StandardCode.IsMatch(dto.Code))
                    return own ? "The code is 2 to 20 letters or digits." : "The code is 2, 4, 6 or 8 digits.";
                if (dto.Kind.Length == 0) dto.Kind = KindOf(dto.Code).ToString();
            }
            if (dto.Kind != "G" && dto.Kind != "S") return "Choose goods or services.";
            if (dto.Description.Length == 0) return "Enter the description.";
            if (dto.Description.Length > 2000) return "The description is at most 2000 characters.";
            if (dto.Uqc != null && !Uqc.IsMatch(dto.Uqc)) return "The unit (UQC) is 3 capital letters, like NOS or KGS.";
            return null;
        }

        /// <summary>Null when the rate change may be saved. <paramref name="sourceRequired"/>: the platform list needs the notification.</summary>
        public static string? RateProblem(HsnRateAddDto dto, bool sourceRequired)
        {
            dto.CondText = string.IsNullOrWhiteSpace(dto.CondText) ? null : dto.CondText.Trim();
            dto.Source = string.IsNullOrWhiteSpace(dto.Source) ? null : dto.Source.Trim();
            dto.Note = string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim();
            if (dto.FromDate == default) return "Enter the date the rate starts on.";
            if (dto.FromDate < new DateTime(2017, 7, 1)) return "GST started on 01-07-2017; the rate cannot start earlier.";
            if (!Rates.Contains(dto.GstRate)) return $"GST % must be one of {string.Join(", ", Rates.Select(r => r.ToString(CultureInfo.InvariantCulture)))}.";
            switch (dto.CondType)
            {
                case 0: dto.CondValue = null; dto.CondText = null; break;
                case 1:
                case 2:
                    if (dto.CondValue is not > 0) return "Enter the sale value the condition compares with.";
                    dto.CondText = null;
                    break;
                case 3:
                    if (dto.CondText == null) return "Enter the words the description contains.";
                    dto.CondValue = null;
                    break;
                default: return "Unknown condition.";
            }
            if (dto.CondText is { Length: > 300 }) return "The condition text is at most 300 characters.";
            switch (dto.CessType)
            {
                case 0: dto.CessPercent = null; dto.CessPerUnit = null; break;
                case 1: if (dto.CessPercent is not (> 0 and <= 300)) return "Enter the cess % (up to 300)."; dto.CessPerUnit = null; break;
                case 2: if (dto.CessPerUnit is not > 0) return "Enter the cess per unit."; dto.CessPercent = null; break;
                case 3: if (dto.CessPercent is not (> 0 and <= 300) || dto.CessPerUnit is not > 0) return "Enter both the cess % and the cess per unit."; break;
                default: return "Unknown cess type.";
            }
            if (sourceRequired && dto.Source == null) return "Enter the source (the notification), for example 9/2025-CT(Rate).";
            if (dto.Source is { Length: > 200 }) return "The source is at most 200 characters.";
            if (dto.Note is { Length: > 300 }) return "The note is at most 300 characters.";
            return null;
        }

        /// <summary>"5%", "5% / 18%" (several conditions), "—" (no rate).</summary>
        public static string RateText(decimal? min, decimal? max)
        {
            if (min == null) return "—";
            static string P(decimal v) => v.ToString("0.###", CultureInfo.InvariantCulture) + "%";
            return min == max ? P(min.Value) : $"{P(min.Value)} / {P(max!.Value)}";
        }

        /// <summary>The list mode stored in Gst.HsnList: anything but Own is the standard list.</summary>
        public static string Mode(string? stored) => string.Equals(stored, Own, StringComparison.OrdinalIgnoreCase) ? Own : Standard;

        /// <summary>
        /// One import row: the code (new or existing), and optionally a rate from a date. Fills the cleaned
        /// values into <paramref name="row"/>; null when it may be applied.
        /// </summary>
        public static string? ImportRowProblem(HsnImportRowDto row, bool own)
        {
            var head = new HsnSaveDto { Code = row.Code, Kind = row.Kind, Description = row.Description, Uqc = row.Uqc };
            // an existing code may come without a description: only the rate is added
            var needHead = !string.IsNullOrWhiteSpace(row.Description);
            if (needHead) { if (CodeProblem(head, own) is { } p) return p; }
            else
            {
                head.Code = CleanCode(row.Code);
                if (own ? !OwnCode.IsMatch(head.Code) : !StandardCode.IsMatch(head.Code))
                    return own ? "The code is 2 to 20 letters or digits." : "The code is 2, 4, 6 or 8 digits.";
            }
            row.Code = head.Code; row.Kind = head.Kind; row.Description = head.Description; row.Uqc = head.Uqc;

            if (row.GstRate == null) return needHead ? null : "Give a description, or a GST % with a date.";
            var rate = RateOf(row);
            if (RateProblem(rate, !own) is { } r) return r;
            row.Source = rate.Source; row.CessPercent = rate.CessPercent; row.CessPerUnit = rate.CessPerUnit;
            return null;
        }

        public static HsnRateAddDto RateOf(HsnImportRowDto row) => new()
        {
            FromDate = row.FromDate ?? default,
            CondType = 0,
            GstRate = row.GstRate ?? -1,
            CessType = (byte)((row.CessPercent is > 0 ? 1 : 0) + (row.CessPerUnit is > 0 ? 2 : 0)),
            CessPercent = row.CessPercent is > 0 ? row.CessPercent : null,
            CessPerUnit = row.CessPerUnit is > 0 ? row.CessPerUnit : null,
            Source = row.Source,
            IsVerified = row.Verified,
        };

        /// <summary>The rates valid on a date differ (by rate text or cess) between two list rows.</summary>
        public static bool Differs(HsnListRowDto own, HsnListRowDto? std)
            => std == null || own.MinRate != std.MinRate || own.MaxRate != std.MaxRate || own.HasCess != std.HasCess;
    }
}
