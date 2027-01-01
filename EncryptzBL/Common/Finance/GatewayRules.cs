using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Finance › Gateway (page 60): what is taken from each report. The figures are those of the report, never worked out again.</summary>
    public static class GatewayRules
    {
        /// <summary>Supplier bills due within so many days, and batches that expire within so many.</summary>
        public const int PayDays = 7, ExpiryDays = 30;
        public const int Recent = 10;

        /// <summary>The first day of the financial year of a date (1 April).</summary>
        public static DateTime YearStart(DateTime day) => new(day.Month >= 4 ? day.Year : day.Year - 1, 4, 1);

        public static GatewayMoneyDto Money(CashBankDto r)
        {
            var rows = r.Rows.Where(x => x.Kind == "L").GroupBy(x => x.Id).ToDictionary(g => g.Key, g => g.First());
            return new GatewayMoneyDto
            {
                On = r.To, BranchName = r.BranchName, Cash = r.Cash, CashLedgers = r.CashLedgers, Bank = r.Bank, BankLedgers = r.BankLedgers,
                BelowZero = r.BelowZero.Where(b => rows.ContainsKey(b.LedgerId))
                    .Select(b => new GatewayCashDto { LedgerId = b.LedgerId, Name = rows[b.LedgerId].Name, Balance = rows[b.LedgerId].Closing, Lowest = b.Balance, First = b.Date })
                    .OrderBy(b => b.Balance >= 0).ThenBy(b => b.Balance).ToList(),
            };
        }

        public static GatewayDuesDto Dues(OutstandingDto r)
        {
            static IEnumerable<OutstandingBillDto> Bills(OutstandingSideDto s) => s.Parties.SelectMany(p => p.Lines).Where(l => l.Kind is "bill" or "entry" && l.Pending > 0 && l.DueDate != null);
            GatewayBillsDto Sum(IEnumerable<OutstandingBillDto> bills)
            {
                var list = bills.ToList();
                if (list.Count == 0) return new();
                var first = list.Min(b => b.DueDate!.Value.Date);
                return new() { Count = list.Count, Amount = list.Sum(b => b.Pending), First = first, Days = Math.Abs((r.AsOn.Date - first).Days) };
            }
            var day = r.AsOn.Date;
            return new GatewayDuesDto
            {
                On = day, Receive = r.Receivables.Pending, ReceiveOverdue = r.Receivables.Overdue, Pay = r.Payables.Pending, PayOverdue = r.Payables.Overdue,
                CustomersLate = Sum(Bills(r.Receivables).Where(b => b.DueDate!.Value.Date < day)),
                SuppliersLate = Sum(Bills(r.Payables).Where(b => b.DueDate!.Value.Date < day)),
                SuppliersSoon = Sum(Bills(r.Payables).Where(b => b.DueDate!.Value.Date >= day && b.DueDate.Value.Date <= day.AddDays(PayDays))),
            };
        }

        public static GatewayOpeningsDto Openings(OpeningGridDto r) => new() { Difference = Math.Round(r.Rows.Sum(x => x.DrCr == "C" ? -x.Amount : x.Amount), 2) };

        public static GatewayRecurringDto Recurring(RecurringPageDto r)
        {
            var due = r.Schedules.Where(s => s.DueDates.Count > 0).OrderBy(s => s.DueDates[0]).ToList();
            return new() { Count = due.Count, Name = due.FirstOrDefault()?.Name, Amount = due.FirstOrDefault()?.VoucherAmount ?? 0, First = due.FirstOrDefault()?.DueDates[0] };
        }

        public static GatewayReorderDto Reorder(StockReorderDto r)
        {
            var buy = r.Rows.Where(x => x.ToOrder > 0).ToList();
            return new() { Count = buy.Count, Name = buy.FirstOrDefault()?.Name };
        }

        /// <summary>A batch is counted once, however many godowns it is in; a batch without stock or without a date is not.</summary>
        public static GatewayBatchesDto Batches(StockBatchListDto r)
        {
            var ends = r.Rows.Where(x => x.ExpiryDate != null).GroupBy(x => (x.ItemId, Batch: x.BatchNo.ToUpperInvariant())).Where(g => g.Sum(x => x.Qty) > 0).Select(g => g.Max(x => x.ExpiryDate!.Value.Date)).ToList();
            return new() { Days = ExpiryDays, Expired = ends.Count(d => d < r.On.Date), Soon = ends.Count(d => d >= r.On.Date && d <= r.On.Date.AddDays(ExpiryDays)) };
        }
    }
}
