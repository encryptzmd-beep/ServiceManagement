using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance reports (page 13: Ledger; page 14: Daybook). Read only; every report is of the caller's branch (the one chosen at the top).</summary>
    public interface IFinanceReportService
    {
        Task<ApiResponse<LedgerReportDto>> Ledger(int companyId, int locationId, LedgerReportQueryDto q);
        Task<ApiResponse<List<LedgerBillDto>>> LedgerBills(int companyId, int locationId, int ledgerId, bool showSettled);
        Task<ApiResponse<DaybookDto>> Daybook(int companyId, int locationId, DaybookQueryDto q);
    }

    /// <summary>On the company database (ProjectDB/76_Finance_Ledger_Report.sql, 77_Finance_Daybook.sql).</summary>
    public sealed class FinanceReportService : BaseRepository, IFinanceReportService
    {
        public const string NoLedger = "Choose a ledger to see its entries.";
        public const string NotFound = "Ledger not found.";
        public const string BadPeriod = "The From date is after the To date.";
        public const string TooLong = "Choose a period of at most 10 years.";
        public const string DaybookTooLong = "Choose a period of one year or less.";
        public const string BadTypes = "Choose the voucher types again.";
        public const int MaxTake = 1000;

        public FinanceReportService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>The period asked for; without dates, the financial year (April to March) of today.</summary>
        public static (DateTime from, DateTime to, string? problem) Period(DateTime? from, DateTime? to, DateTime today)
        {
            var fyStart = new DateTime(today.Month >= 4 ? today.Year : today.Year - 1, 4, 1);
            var f = (from ?? fyStart).Date;
            var t = (to ?? fyStart.AddYears(1).AddDays(-1)).Date;
            if (f > t) return (f, t, BadPeriod);
            if (t > f.AddYears(10)) return (f, t, TooLong);
            return (f, t, null);
        }

        public Task<ApiResponse<LedgerReportDto>> Ledger(int companyId, int locationId, LedgerReportQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<LedgerReportDto>.Fail(FinanceVoucherService.NoBranch);
            if (q == null || q.LedgerId <= 0) return ApiResponse<LedgerReportDto>.Fail(NoLedger);
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<LedgerReportDto>.Fail(problem);
            var take = Math.Clamp(q.Take <= 0 ? 500 : q.Take, 1, MaxTake);
            var skip = Math.Max(0, q.Skip);

            var ds = await GetDataSetAsync("fin.sp_Report_Ledger", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@LedgerId", q.LedgerId),
                In("@From", from), In("@To", to), In("@Skip", skip), In("@Take", take),
            });
            var head = ds.Tables.Count > 0 ? ds.Tables[0].ToList<LedgerReportHeadDto>().FirstOrDefault() : null;
            if (head == null || ds.Tables.Count < 5) return ApiResponse<LedgerReportDto>.Fail(NotFound);

            var sum = ds.Tables[1].Rows[0];
            var rows = ds.Tables[2].ToList<LedgerReportRowDto>();
            var lines = ds.Tables[3].ToList<LedgerReportLineDto>();
            var allocs = ds.Tables[4].ToList<LedgerReportAllocDto>();
            foreach (var r in rows)
            {
                r.Lines = lines.Where(l => l.VoucherId == r.VoucherId).ToList();
                r.Allocations = allocs.Where(a => a.VoucherId == r.VoucherId).ToList();
            }
            var report = new LedgerReportDto
            {
                Ledger = head, From = from, To = to,
                Opening = Convert.ToDecimal(sum["Opening"]), Debit = Convert.ToDecimal(sum["Debit"]),
                Credit = Convert.ToDecimal(sum["Credit"]), Closing = Convert.ToDecimal(sum["Closing"]),
                Entries = Convert.ToInt32(sum["Entries"]), BranchName = sum["LocationName"]?.ToString(), Rows = rows,
            };
            report.HasMore = skip + rows.Count < report.Entries;

            if (head.IsBillWise)
            {
                var bills = await ReadBills(companyId, locationId, q.LedgerId, false);
                report.Overdue = bills.Where(b => b.RefKind != 3 && b.OverdueDays > 0).Sum(b => b.Pending);
            }
            return ApiResponse<LedgerReportDto>.Ok(report);
        });

        private Task<List<LedgerBillDto>> ReadBills(int companyId, int locationId, int ledgerId, bool showSettled)
            => GetListAsync<LedgerBillDto>("fin.sp_Report_LedgerBills", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@LedgerId", ledgerId), In("@ShowSettled", showSettled),
            });

        public Task<ApiResponse<List<LedgerBillDto>>> LedgerBills(int companyId, int locationId, int ledgerId, bool showSettled) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<LedgerBillDto>>.Fail(FinanceVoucherService.NoBranch);
            if (ledgerId <= 0) return ApiResponse<List<LedgerBillDto>>.Fail(NoLedger);
            // every row is filtered by the tenant: another tenant's ledger gives an empty list
            return ApiResponse<List<LedgerBillDto>>.Ok(await ReadBills(companyId, locationId, ledgerId, showSettled));
        });

        /// <summary>The Daybook's period; without dates, today (as Tally). At most one year.</summary>
        public static (DateTime from, DateTime to, string? problem) DaybookPeriod(DateTime? from, DateTime? to, DateTime today)
        {
            var f = (from ?? to ?? today).Date;
            var t = (to ?? from ?? today).Date;
            if (f > t) return (f, t, BadPeriod);
            if (t > f.AddYears(1).AddDays(-1)) return (f, t, DaybookTooLong);
            return (f, t, null);
        }

        /// <summary>"3,4" → "3,4" (ids only, no repeats); empty → null (all); anything else → a problem.</summary>
        public static (string? types, bool ok) DaybookTypes(string? types)
        {
            if (string.IsNullOrWhiteSpace(types)) return (null, true);
            var ids = new List<int>();
            foreach (var part in types.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!int.TryParse(part, out var id) || id <= 0 || id > 999) return (null, false);
                if (!ids.Contains(id)) ids.Add(id);
            }
            return ids.Count == 0 ? (null, true) : (string.Join(",", ids), true);
        }

        /// <summary>
        /// Tally's Particulars: a Receipt shows the ledger it was received from (the first Cr line that is not cash or bank) in the
        /// Credit column; a Payment the ledger paid to (the first such Dr line) in the Debit column; any other voucher its first Dr line.
        /// More = the other ledgers on that side.
        /// </summary>
        public static void SetMainLedger(DaybookRowDto r)
        {
            var side = r.VoucherTypeId == VoucherRules.Receipt ? "C" : "D";
            var onSide = r.Lines.Where(l => string.Equals(l.DrCr, side, StringComparison.OrdinalIgnoreCase)).OrderBy(l => l.LineNum).ToList();
            var main = r.VoucherTypeId == VoucherRules.Receipt || r.VoucherTypeId == VoucherRules.Payment
                ? onSide.FirstOrDefault(l => l.LedgerKind != 2 && l.LedgerKind != 3) ?? onSide.FirstOrDefault()
                : onSide.FirstOrDefault();
            r.Side = side;
            r.MainLedgerId = main?.LedgerId;
            r.MainLedger = main?.LedgerName;
            r.More = Math.Max(0, onSide.Select(l => l.LedgerId).Distinct().Count() - 1);
        }

        public Task<ApiResponse<DaybookDto>> Daybook(int companyId, int locationId, DaybookQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<DaybookDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new DaybookQueryDto();
            var (from, to, problem) = DaybookPeriod(q.From, q.To, Today());
            if (problem != null) return ApiResponse<DaybookDto>.Fail(problem);
            var (types, typesOk) = DaybookTypes(q.Types);
            if (!typesOk) return ApiResponse<DaybookDto>.Fail(BadTypes);
            var take = Math.Clamp(q.Take <= 0 ? 500 : q.Take, 1, MaxTake);
            var skip = Math.Max(0, q.Skip);

            var ds = await GetDataSetAsync("fin.sp_Report_Daybook", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to),
                In("@Types", types), In("@ShowCancelled", q.Cancelled), In("@Skip", skip), In("@Take", take),
            });
            if (ds.Tables.Count < 6) return ApiResponse<DaybookDto>.Fail(FinanceService.NotSetUp);

            var head = ds.Tables[0].Rows[0];
            int Int(object o) => o == DBNull.Value ? 0 : Convert.ToInt32(o);
            var items = ds.Tables[3].ToList<DaybookRowDto>();
            var lines = ds.Tables[4].ToList<LedgerReportLineDto>();
            var allocs = ds.Tables[5].ToList<LedgerReportAllocDto>();
            foreach (var r in items)
            {
                r.Lines = lines.Where(l => l.VoucherId == r.VoucherId).ToList();
                r.Allocations = allocs.Where(a => a.VoucherId == r.VoucherId).ToList();
                SetMainLedger(r);
            }
            var report = new DaybookDto
            {
                From = from, To = to, BranchName = head["LocationName"]?.ToString(),
                Vouchers = Int(head["Vouchers"]), Cancelled = Int(head["Cancelled"]),
                Debit = Convert.ToDecimal(head["Debit"]), Credit = Convert.ToDecimal(head["Credit"]),
                Types = ds.Tables[1].ToList<DaybookTypeDto>(), Days = ds.Tables[2].ToList<DaybookDayDto>(), Items = items,
            };
            report.Rows = report.Vouchers + (q.Cancelled ? report.Cancelled : 0);
            report.HasMore = skip + items.Count < report.Rows;
            return ApiResponse<DaybookDto>.Ok(report);
        });
    }
}
