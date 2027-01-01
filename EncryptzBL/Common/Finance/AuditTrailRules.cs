using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>The rules of Finance › Audit › Audit Trail, apart from the database.</summary>
    public static class AuditTrailRules
    {
        public const int DefaultDays = 30;
        public const int DefaultTake = 100;
        public const int MaxTake = 500;

        /// <summary>The masters whose changes are written to fin.MasterAudit (the same list as their History).</summary>
        public static readonly IReadOnlyList<string> Entities = new[]
            { "Setting", "Branch", "CostCentre", "Project", "VoucherSeries", "ApprovalRule", "FinancialYear", "Group", "Ledger", "Unit", "Godown", "Salesman", "CustomField", "Item", "ItemGroup", "PriceList", "Bom", "BooksLock", "ClosingStock", "GstReturn", "Gstr2b", "BankRec", "BankTemplate" };

        /// <summary>
        /// Fills the defaults (the last 30 days, 100 rows) and checks the filters. Returns the problem, or null.
        /// today: the tenant's date (India time), so "today" is the same day the audit rows are written in.
        /// </summary>
        public static string? Prepare(AuditTrailQueryDto q, DateTime today)
        {
            q.To = (q.To ?? today).Date;
            q.From = (q.From ?? q.To.Value.AddDays(1 - DefaultDays)).Date;
            if (q.From > q.To) return "The From date is after the To date.";

            q.Entity = string.IsNullOrWhiteSpace(q.Entity) ? null : q.Entity.Trim();
            if (q.Entity != null && !Entities.Contains(q.Entity, StringComparer.Ordinal)) return "Choose one of the masters.";

            q.Action = string.IsNullOrWhiteSpace(q.Action) ? null : q.Action.Trim().ToUpperInvariant();
            if (q.Action != null && q.Action is not ("C" or "U" or "D")) return "Choose Created, Changed or Deactivated.";

            q.Search = string.IsNullOrWhiteSpace(q.Search) ? null : q.Search.Trim();
            if (q.Search?.Length > 100) q.Search = q.Search[..100];

            if (q.UserId <= 0) q.UserId = null;
            if (q.BeforeId <= 0) q.BeforeId = null;
            q.Take = q.Take is null or < 1 ? DefaultTake : Math.Min(q.Take.Value, MaxTake);
            return null;
        }

        /// <summary>The procedure returns one row more than asked when there are more: trim it and say so.</summary>
        public static AuditTrailPageDto Page(List<AuditTrailRowDto> rows, int take)
        {
            var more = rows.Count > take;
            if (more) rows.RemoveRange(take, rows.Count - take);
            return new AuditTrailPageDto { Rows = rows, HasMore = more };
        }
    }
}
