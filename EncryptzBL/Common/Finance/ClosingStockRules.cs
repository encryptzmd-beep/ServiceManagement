using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>The rules of Finance › Inventory › Closing Stock (page 38), apart from the database.</summary>
    public static class ClosingStockRules
    {
        public const string AuditEntity = "ClosingStock";
        public const int NoteMax = 200;
        public const decimal Max = 9999999999999m;
        /// <summary>The id of the entered stock in the Balance Sheet's assets: not a ledger, it opens the Closing Stock page.</summary>
        public const int LineId = -1;

        /// <summary>The last day of the financial year a day is in (31 March).</summary>
        public static DateTime YearEnd(DateTime day) => new(day.Month >= 4 ? day.Year + 1 : day.Year, 3, 31);

        /// <summary>Tidies and checks an entry. Returns the problem, or null.</summary>
        public static string? Prepare(ClosingStockDto dto, DateTime today)
        {
            dto.Note = string.IsNullOrWhiteSpace(dto.Note) ? null : dto.Note.Trim();
            if (dto.AsOn == null) return "Enter the date.";
            dto.AsOn = dto.AsOn.Value.Date;
            if (dto.AsOn > YearEnd(today)) return "The date is after this financial year.";
            if (dto.Amount == null) return "Enter the closing stock value (0 when there is no stock).";
            dto.Amount = Math.Round(dto.Amount.Value, 2, MidpointRounding.AwayFromZero);
            if (dto.Amount < 0) return "The closing stock value cannot be negative.";
            if (dto.Amount > Max) return "The closing stock value is too large.";
            if (dto.Note?.Length > NoteMax) return $"The note is at most {NoteMax} characters.";
            return null;
        }

        /// <summary>Old → new for the History; now null = deleted.</summary>
        public static string Changes(ClosingStockDto? old, ClosingStockDto? now, string? branch)
        {
            static string? Day(ClosingStockDto? c) => c?.AsOn?.ToString("dd-MM-yyyy");
            static string? Sum(ClosingStockDto? c) => c?.Amount?.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            var key = old ?? now;
            return FinanceRules.Changes(new (string, object?, object?)[]
            {
                // a new or a deleted entry names its branch, so the Audit Trail reads by itself
                ("Branch", old == null ? null : now == null ? branch : null, now != null && old == null ? branch : null),
                ("As on", Day(old), Day(now)), ("Closing stock", Sum(old), Sum(now)), ("Note", old?.Note, now?.Note),
            });
        }
    }
}
