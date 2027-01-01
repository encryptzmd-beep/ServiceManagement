using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of Finance › Opening Balances (page 3), apart from the database: what can be saved,
    /// and the audit text (old -> new) of a branch's opening, split rows and party bills.
    /// </summary>
    public static class OpeningRules
    {
        public const int Bill = 1, Advance = 2;
        private const decimal Max = 999_999_999_999m;

        /// <summary>Upper-cases Dr / Cr and says what is wrong with one amount, or null.</summary>
        private static string? AmountProblem(decimal amount, ref string drCr, bool zeroAllowed)
        {
            drCr = (drCr ?? "").Trim().ToUpperInvariant();
            if (drCr is "DR") drCr = "D";
            if (drCr is "CR") drCr = "C";
            if (amount < 0) return "An amount cannot be negative; choose Dr or Cr.";
            if (!zeroAllowed && amount == 0) return "Enter the amount.";
            if (amount > Max) return "The amount is too large.";
            if (decimal.Round(amount, 2) != amount) return "An amount has at most 2 decimals.";
            if (drCr is not ("D" or "C")) return "Choose Dr or Cr.";
            return null;
        }

        /// <summary>Typed openings of a branch: one row per ledger, amount 0 removes it.</summary>
        public static string? EntriesProblem(OpeningSaveDto? dto)
        {
            if (dto == null || dto.Rows.Count == 0) return "Nothing to save.";
            if (dto.LocationId <= 0) return "Choose the branch.";
            if (dto.Rows.Count > 5000) return "Save at most 5,000 rows at a time.";
            foreach (var r in dto.Rows)
            {
                var dc = r.DrCr;
                if (r.LedgerId <= 0) return "Ledger not found.";
                if (AmountProblem(r.Amount, ref dc, true) is { } p) return p;
                r.DrCr = dc;
            }
            if (dto.Rows.GroupBy(r => r.LedgerId).Any(g => g.Count() > 1)) return "A ledger is in the list twice.";
            return null;
        }

        /// <summary>The cost centre / project rows of a split ledger; rows with no amount are dropped.</summary>
        public static string? SplitProblem(OpeningSplitSaveDto? dto, int trackBy)
        {
            if (dto == null || dto.LedgerId <= 0) return "Ledger not found.";
            if (dto.LocationId <= 0) return "Choose the branch.";
            if (trackBy is not (1 or 2)) return "This ledger is not split by cost centre or project.";
            dto.Rows = dto.Rows.Where(r => r.Amount != 0).ToList();
            if (dto.Rows.Count > 500) return "At most 500 rows.";
            foreach (var r in dto.Rows)
            {
                var dc = r.DrCr;
                if (AmountProblem(r.Amount, ref dc, false) is { } p) return p;
                r.DrCr = dc;
                if (r.CostCentreId <= 0) return "Choose the cost centre of every row.";
                if (trackBy == 1) r.FinProjectId = null;
                else if (r.FinProjectId is not > 0) return "Choose the project of every row.";
            }
            if (dto.Rows.GroupBy(r => (r.CostCentreId, r.FinProjectId)).Any(g => g.Count() > 1))
                return "A cost centre or project is in two rows. Put its amount in one row.";
            return null;
        }

        /// <summary>
        /// The open bills of a bill-wise party: a bill number once per party and branch, dated on or before
        /// the books start, due by default after the party's credit days. Rows with no amount are dropped.
        /// </summary>
        public static string? BillsProblem(OpeningBillSaveDto? dto, int trackBy, DateTime? booksStart, int? creditDays)
        {
            if (dto == null || dto.LedgerId <= 0) return "Party not found.";
            if (dto.LocationId <= 0) return "Choose the branch.";
            dto.Rows = dto.Rows.Where(r => r.Amount != 0 || !string.IsNullOrWhiteSpace(r.BillNo)).ToList();
            if (dto.Rows.Count > 2000) return "At most 2,000 bills.";
            var n = 0;
            foreach (var r in dto.Rows)
            {
                n++;
                var at = $" (line {n})";
                if (r.RefType is not (Bill or Advance)) return "Choose Bill or Advance" + at + ".";
                r.BillNo = (r.BillNo ?? "").Trim();
                if (r.BillNo.Length == 0)
                {
                    if (r.RefType == Bill) return "Enter the bill number" + at + ".";
                    r.BillNo = "On account";
                }
                if (r.BillNo.Length > 40) return "A bill number is at most 40 characters" + at + ".";
                var dc = r.DrCr;
                if (AmountProblem(r.Amount, ref dc, false) is { } p) return p.TrimEnd('.') + at + ".";
                r.DrCr = dc;
                if (r.BillDate == null) return "Enter the bill date" + at + ".";
                r.BillDate = r.BillDate.Value.Date;
                if (booksStart != null && r.BillDate > booksStart.Value.Date)
                    return $"A bill dated after the books start ({booksStart.Value.ToString("dd-MMM-yyyy", CultureInfo.InvariantCulture)}) is not an opening" + at + ".";
                if (r.RefType == Bill && r.DueDate == null && creditDays is > 0) r.DueDate = r.BillDate.Value.AddDays(creditDays.Value);
                if (r.RefType == Advance) r.DueDate = null;
                r.DueDate = r.DueDate?.Date;
                if (r.DueDate < r.BillDate) return "The due date is before the bill date" + at + ".";
                r.Notes = string.IsNullOrWhiteSpace(r.Notes) ? null : r.Notes.Trim();
                if (r.Notes?.Length > 200) return "Notes are at most 200 characters" + at + ".";
                if (trackBy == 0) { r.CostCentreId = null; r.FinProjectId = null; }
                else
                {
                    if (r.CostCentreId is not > 0) return "Choose the cost centre" + at + ".";
                    if (trackBy == 1) r.FinProjectId = null;
                    else if (r.FinProjectId is not > 0) return "Choose the project" + at + ".";
                }
            }
            var twice = dto.Rows.Where(r => r.RefType == Bill).GroupBy(r => r.BillNo, StringComparer.OrdinalIgnoreCase)
                .FirstOrDefault(g => g.Count() > 1);
            if (twice != null) return $"Bill number {twice.Key} is used twice.";
            return null;
        }

        /// <summary>Dr is plus, Cr is minus.</summary>
        public static decimal Net(IEnumerable<(decimal Amount, string DrCr)> rows) => rows.Sum(r => r.DrCr == "C" ? -r.Amount : r.Amount);

        public static string Money(decimal amount, string drCr)
            => amount == 0 ? "0" : amount.ToString("#,##0.00", CultureInfo.InvariantCulture) + (drCr == "C" ? " Cr" : " Dr");

        public static string? MoneyOrNull(decimal amount, string drCr) => amount == 0 ? null : Money(amount, drCr);

        public static string? SplitText(IEnumerable<OpeningSplitDto> rows)
        {
            var list = rows.Where(r => r.Amount != 0)
                .Select(r => $"{r.CostCentreName ?? "#" + r.CostCentreId}{(r.FinProjectId > 0 ? " › " + (r.ProjectName ?? "#" + r.FinProjectId) : "")}: {Money(r.Amount, r.DrCr)}")
                .OrderBy(s => s, StringComparer.Ordinal).ToList();
            return list.Count == 0 ? null : string.Join("; ", list);
        }

        public static string? BillsText(IEnumerable<OpeningBillDto> rows)
        {
            var list = rows.Where(r => r.Amount != 0)
                .Select(r => $"{(r.RefType == Advance ? "Advance " : "")}{r.BillNo} {r.BillDate?.ToString("dd-MMM-yyyy", CultureInfo.InvariantCulture)}{(r.DueDate != null ? " due " + r.DueDate.Value.ToString("dd-MMM-yyyy", CultureInfo.InvariantCulture) : "")}: {Money(r.Amount, r.DrCr)}")
                .OrderBy(s => s, StringComparer.Ordinal).ToList();
            return list.Count == 0 ? null : string.Join("; ", list);
        }
    }
}
