using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance reports (page 13: Ledger; page 14: Daybook; page 15: Trial Balance; page 16: Cash / Bank book; page 17: Profit & Loss; page 18: Balance Sheet; page 19: Voucher Register; page 20: Outstanding, Group Vouchers). Read only; every report is of the caller's branch (the one chosen at the top).</summary>
    public interface IFinanceReportService
    {
        Task<ApiResponse<LedgerReportDto>> Ledger(int companyId, int locationId, LedgerReportQueryDto q);
        Task<ApiResponse<List<LedgerBillDto>>> LedgerBills(int companyId, int locationId, int ledgerId, bool showSettled);
        Task<ApiResponse<DaybookDto>> Daybook(int companyId, int locationId, DaybookQueryDto q);
        Task<ApiResponse<TrialBalanceDto>> TrialBalance(int companyId, int locationId, TrialBalanceQueryDto q);
        Task<ApiResponse<CashBankDto>> CashBank(int companyId, int locationId, CashBankQueryDto q);
        Task<ApiResponse<CashBankMonthsDto>> CashBankMonths(int companyId, int locationId, int ledgerId, CashBankQueryDto q);
        Task<ApiResponse<ProfitLossDto>> ProfitLoss(int companyId, int locationId, ProfitLossQueryDto q);
        Task<ApiResponse<BalanceSheetDto>> BalanceSheet(int companyId, int locationId, BalanceSheetQueryDto q);
        // allowedTypes: the voucher types whose page the caller may view; the register never shows another type
        Task<ApiResponse<VoucherRegisterMonthsDto>> VoucherRegisterMonths(int companyId, int locationId, VoucherRegisterQueryDto q, IReadOnlyCollection<int> allowedTypes);
        Task<ApiResponse<VoucherRegisterDto>> VoucherRegister(int companyId, int locationId, VoucherRegisterQueryDto q, IReadOnlyCollection<int> allowedTypes);
        Task<ApiResponse<OutstandingDto>> Outstanding(int companyId, int locationId, OutstandingQueryDto q);
        Task<ApiResponse<GroupVouchersDto>> GroupVouchers(int companyId, int locationId, GroupVouchersQueryDto q);
    }

    /// <summary>On the company database (ProjectDB/76_Finance_Ledger_Report.sql, 77_Finance_Daybook.sql, 78_Finance_Trial_Balance.sql, 79_Finance_Cash_Bank_Book.sql, 80_Finance_Profit_Loss.sql, 81_Finance_Balance_Sheet.sql, 82_Finance_Voucher_Register.sql, 83_Finance_Outstanding_Group_Vouchers.sql).</summary>
    public sealed class FinanceReportService : BaseRepository, IFinanceReportService
    {
        public const string NoLedger = "Choose a ledger to see its entries.";
        public const string NotFound = "Ledger not found.";
        public const string NotCashBank = "Choose a cash or bank ledger.";
        public const string BadPeriod = "The From date is after the To date.";
        public const string TooLong = "Choose a period of at most 10 years.";
        public const string DaybookTooLong = "Choose a period of one year or less.";
        public const string BadTypes = "Choose the voucher types again.";
        public const int MaxTake = 1000;
        public const string BadAmounts = "The amount From is more than the amount To.";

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
            var goods = await NotesWithItems(companyId, rows.Select(r => ((int?)r.VoucherId, (int?)r.VoucherTypeId)));
            foreach (var r in rows)
            {
                r.WithItems = goods.Contains(r.VoucherId);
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
            var goods = await NotesWithItems(companyId, items.Select(r => ((int?)r.VoucherId, (int?)r.VoucherTypeId)));
            foreach (var r in items)
            {
                r.WithItems = goods.Contains(r.VoucherId);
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

        /// <summary>
        /// The Trial Balance tree in Tally order: each group, then its sub-groups (in their order), then its ledgers (by name).
        /// A group is listed only when a ledger under it is. Group amounts are the sums of everything under it.
        /// </summary>
        public static List<TrialBalanceRowDto> BuildTrialBalance(IReadOnlyList<TrialBalanceGroupRow> groups, IReadOnlyList<TrialBalanceLedgerRow> ledgers)
        {
            var known = groups.Select(g => g.GroupId).ToHashSet();
            var subs = groups.ToLookup(g => g.ParentGroupId is int p && known.Contains(p) ? p : (int?)null);
            var byGroup = ledgers.ToLookup(l => l.GroupId);
            var rows = new List<TrialBalanceRowDto>();

            // returns the group row (already added) or null when nothing is under it
            TrialBalanceRowDto? Walk(TrialBalanceGroupRow g, int? parent, int level, HashSet<int> seen)
            {
                if (!seen.Add(g.GroupId)) return null;                     // a loop in the tree is never followed twice
                var row = new TrialBalanceRowDto { Kind = "G", Id = g.GroupId, ParentGroupId = parent, Level = level, Name = g.Name, Nature = g.Nature };
                var at = rows.Count;
                rows.Add(row);
                var any = false;
                foreach (var c in subs[g.GroupId].OrderBy(x => x.SortOrder).ThenBy(x => x.GroupId))
                {
                    var cr = Walk(c, g.GroupId, level + 1, seen);
                    if (cr == null) continue;
                    any = true;
                    row.Opening += cr.Opening; row.Debit += cr.Debit; row.Credit += cr.Credit; row.Closing += cr.Closing;
                }
                foreach (var l in byGroup[g.GroupId].OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase))
                {
                    any = true;
                    var closing = l.Opening + l.Debit - l.Credit;
                    rows.Add(new TrialBalanceRowDto { Kind = "L", Id = l.LedgerId, ParentGroupId = g.GroupId, Level = level + 1, Name = l.Name, Nature = g.Nature,
                                                      IsActive = l.IsActive, Opening = l.Opening, Debit = l.Debit, Credit = l.Credit, Closing = closing });
                    row.Opening += l.Opening; row.Debit += l.Debit; row.Credit += l.Credit; row.Closing += closing;
                }
                if (any) return row;
                rows.RemoveRange(at, rows.Count - at);
                return null;
            }

            var seenAll = new HashSet<int>();
            foreach (var g in subs[null].OrderBy(x => x.SortOrder).ThenBy(x => x.GroupId)) Walk(g, null, 0, seenAll);
            return rows;
        }

        /// <summary>The totals of a built tree: period debit and credit, Grand Total of the closing columns with the difference row.</summary>
        public static void SetTrialBalanceTotals(TrialBalanceDto r, IReadOnlyList<TrialBalanceLedgerRow> ledgers)
        {
            r.OpeningsDebit = ledgers.Where(l => l.BooksOpening > 0).Sum(l => l.BooksOpening);
            r.OpeningsCredit = -ledgers.Where(l => l.BooksOpening < 0).Sum(l => l.BooksOpening);
            r.OpeningDifference = r.OpeningsDebit - r.OpeningsCredit;
            r.PeriodDebit = ledgers.Sum(l => l.Debit);
            r.PeriodCredit = ledgers.Sum(l => l.Credit);
            var top = r.Rows.Where(x => x.Level == 0).ToList();
            r.ClosingDebit = top.Where(x => x.Closing > 0).Sum(x => x.Closing);
            r.ClosingCredit = -top.Where(x => x.Closing < 0).Sum(x => x.Closing);
            // the difference row sits on the side that makes the totals equal
            if (r.OpeningDifference > 0) r.ClosingCredit += r.OpeningDifference; else r.ClosingDebit -= r.OpeningDifference;
            r.Ledgers = r.Rows.Count(x => x.Kind == "L");
        }

        public Task<ApiResponse<TrialBalanceDto>> TrialBalance(int companyId, int locationId, TrialBalanceQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<TrialBalanceDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new TrialBalanceQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<TrialBalanceDto>.Fail(problem);

            var ds = await GetDataSetAsync("fin.sp_Report_TrialBalance", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@ShowZero", q.Zero),
            });
            if (ds.Tables.Count < 3) return ApiResponse<TrialBalanceDto>.Fail(FinanceService.NotSetUp);

            var head = ds.Tables[0].Rows[0];
            var ledgers = ds.Tables[2].ToList<TrialBalanceLedgerRow>();
            var report = new TrialBalanceDto
            {
                From = Convert.ToDateTime(head["FromDate"]), To = Convert.ToDateTime(head["ToDate"]),
                BooksStart = Convert.ToDateTime(head["BooksStart"]), FyStart = Convert.ToDateTime(head["FyStart"]),
                BranchName = head["LocationName"]?.ToString(),
                Rows = BuildTrialBalance(ds.Tables[1].ToList<TrialBalanceGroupRow>(), ledgers),
            };
            SetTrialBalanceTotals(report, ledgers);
            return ApiResponse<TrialBalanceDto>.Ok(report);
        });

        // ---------------------------------------------------------------------
        // Cash / Bank book (page 16)
        // ---------------------------------------------------------------------

        private static TrialBalanceLedgerRow AsTb(CashBankLedgerRow l) => new()
        {
            LedgerId = l.LedgerId, Name = l.Name, GroupId = l.GroupId, IsActive = l.IsActive,
            Opening = l.Opening, Debit = l.Debit, Credit = l.Credit, BooksOpening = l.BooksOpening,
        };

        /// <summary>The list: the cash / bank tree, the totals and the cash ledgers that went below zero.</summary>
        public static CashBankDto BuildCashBank(IReadOnlyList<TrialBalanceGroupRow> groups, IReadOnlyList<CashBankLedgerRow> ledgers)
        {
            var r = new CashBankDto { Rows = BuildTrialBalance(groups, ledgers.Select(AsTb).ToList()) };
            var listed = r.Rows.Where(x => x.Kind == "L").Select(x => x.Id).ToHashSet();
            var mine = ledgers.Where(l => listed.Contains(l.LedgerId)).ToList();
            r.Opening = mine.Sum(l => l.Opening);
            r.Debit = mine.Sum(l => l.Debit);
            r.Credit = mine.Sum(l => l.Credit);
            r.Closing = r.Opening + r.Debit - r.Credit;
            r.Ledgers = mine.Count;
            decimal Sum(int kind) => mine.Where(l => l.Kind == kind).Sum(l => l.Opening + l.Debit - l.Credit);
            (r.Cash, r.Bank) = (Sum(3), Sum(2));
            (r.CashLedgers, r.BankLedgers) = (mine.Count(l => l.Kind == 3 && l.IsActive), mine.Count(l => l.Kind == 2 && l.IsActive));
            r.BelowZero = mine.Where(l => l.Kind == 3 && l.LowBalance is < 0 && l.LowDate != null)
                              .Select(l => new CashBelowZeroDto { LedgerId = l.LedgerId, Date = l.LowDate!.Value, Balance = l.LowBalance!.Value })
                              .ToList();
            return r;
        }

        /// <summary>Every month of the period (the first and last cut to the period) with its entries and the closing after it.</summary>
        public static List<CashBankMonthDto> BuildMonths(DateTime from, DateTime to, decimal opening, IReadOnlyList<CashBankMonthRow> rows)
        {
            var byYm = rows.GroupBy(x => x.Ym).ToDictionary(g => g.Key, g => (Dr: g.Sum(x => x.Debit), Cr: g.Sum(x => x.Credit)));
            var list = new List<CashBankMonthDto>();
            var bal = opening;
            for (var m = new DateTime(from.Year, from.Month, 1); m <= to; m = m.AddMonths(1))
            {
                byYm.TryGetValue(m.Year * 100 + m.Month, out var v);
                bal += v.Dr - v.Cr;
                var end = m.AddMonths(1).AddDays(-1);
                list.Add(new CashBankMonthDto { From = m < from ? from : m, To = end > to ? to : end, Debit = v.Dr, Credit = v.Cr, Closing = bal });
            }
            return list;
        }

        private async Task<(DataSet ds, DateTime from, DateTime to)?> ReadCashBank(int companyId, int locationId, DateTime from, DateTime to, int? ledgerId, bool zero)
        {
            var ds = await GetDataSetAsync("fin.sp_Report_CashBank", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to),
                In("@LedgerId", ledgerId), In("@ShowZero", zero),
            });
            if (ds.Tables.Count < 3) return null;
            var head = ds.Tables[0].Rows[0];
            return (ds, Convert.ToDateTime(head["FromDate"]), Convert.ToDateTime(head["ToDate"]));
        }

        public Task<ApiResponse<CashBankDto>> CashBank(int companyId, int locationId, CashBankQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<CashBankDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new CashBankQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<CashBankDto>.Fail(problem);

            var read = await ReadCashBank(companyId, locationId, from, to, null, q.Zero);
            if (read == null) return ApiResponse<CashBankDto>.Fail(FinanceService.NotSetUp);
            var (ds, f, t) = read.Value;
            var report = BuildCashBank(ds.Tables[1].ToList<TrialBalanceGroupRow>(), ds.Tables[2].ToList<CashBankLedgerRow>());
            report.From = f; report.To = t;
            report.BooksStart = Convert.ToDateTime(ds.Tables[0].Rows[0]["BooksStart"]);
            report.BranchName = ds.Tables[0].Rows[0]["LocationName"]?.ToString();
            return ApiResponse<CashBankDto>.Ok(report);
        });

        public Task<ApiResponse<CashBankMonthsDto>> CashBankMonths(int companyId, int locationId, int ledgerId, CashBankQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<CashBankMonthsDto>.Fail(FinanceVoucherService.NoBranch);
            if (ledgerId <= 0) return ApiResponse<CashBankMonthsDto>.Fail(NotCashBank);
            q ??= new CashBankQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<CashBankMonthsDto>.Fail(problem);

            var read = await ReadCashBank(companyId, locationId, from, to, ledgerId, true);
            if (read == null) return ApiResponse<CashBankMonthsDto>.Fail(FinanceService.NotSetUp);
            var (ds, f, t) = read.Value;
            var l = ds.Tables[2].ToList<CashBankLedgerRow>().FirstOrDefault();
            if (l == null || ds.Tables.Count < 4) return ApiResponse<CashBankMonthsDto>.Fail(NotCashBank);
            var group = ds.Tables[1].ToList<TrialBalanceGroupRow>().FirstOrDefault(g => g.GroupId == l.GroupId);
            return ApiResponse<CashBankMonthsDto>.Ok(new CashBankMonthsDto
            {
                From = f, To = t, BranchName = ds.Tables[0].Rows[0]["LocationName"]?.ToString(),
                LedgerId = l.LedgerId, Name = l.Name, GroupName = group?.Name, Kind = l.Kind,
                Opening = l.Opening, Debit = l.Debit, Credit = l.Credit, Closing = l.Opening + l.Debit - l.Credit,
                Months = BuildMonths(f, t, l.Opening, ds.Tables[3].ToList<CashBankMonthRow>()),
            });
        });

        // ---------------------------------------------------------------------
        // Profit & Loss (page 17)
        // ---------------------------------------------------------------------

        /// <summary>The four sides, the stock and the gross and nett figures, from the groups and ledgers of the period.</summary>
        public static ProfitLossDto BuildProfitLoss(IReadOnlyList<ProfitLossGroupRow> groups, IReadOnlyList<ProfitLossLedgerRow> ledgers, EnteredStockRow? entered = null)
        {
            var r = new ProfitLossDto();
            var tb = ledgers.Where(l => !l.Stock)
                            .Select(l => new TrialBalanceLedgerRow { LedgerId = l.LedgerId, Name = l.Name, GroupId = l.GroupId, IsActive = l.IsActive, Debit = l.Debit, Credit = l.Credit })
                            .ToList();
            List<TrialBalanceRowDto> Side(int nature, bool gp)
            {
                var gs = groups.Where(g => g.LedgerKind != 7 && g.Nature == nature && g.AffectsGrossProfit == gp).Cast<TrialBalanceGroupRow>().ToList();
                var ids = gs.Select(g => g.GroupId).ToHashSet();
                return BuildTrialBalance(gs, tb.Where(l => ids.Contains(l.GroupId)).ToList());
            }
            r.TradingDr = Side(4, true);
            r.TradingCr = Side(3, true);
            r.PlDr = Side(4, false);
            r.PlCr = Side(3, false);
            static decimal Top(List<TrialBalanceRowDto> rows) => rows.Where(x => x.Level == 0).Sum(x => x.Closing);

            r.Stock = ledgers.Where(l => l.Stock).Select(l => new ProfitLossStockDto { LedgerId = l.LedgerId, Name = l.Name, Opening = l.OpenBal, Closing = l.CloseBal }).ToList();
            // a closing stock entered by the user (page 38) takes the place of every Stock-in-Hand ledger's balance
            r.OpeningStock = entered?.OpenAmount ?? r.Stock.Sum(x => x.Opening);
            r.ClosingStock = entered?.CloseAmount ?? r.Stock.Sum(x => x.Closing);
            r.OpeningStockOn = entered?.OpenOn;
            r.ClosingStockOn = entered?.CloseOn;
            r.DirectCost = Top(r.TradingDr);
            r.Sales = -Top(r.TradingCr);
            r.IndirectExpenses = Top(r.PlDr);
            r.IndirectIncomes = -Top(r.PlCr);

            var tradingDr = r.OpeningStock + r.DirectCost;
            var tradingCr = r.Sales + r.ClosingStock;
            r.GrossProfit = tradingCr - tradingDr;
            r.TradingTotal = Math.Max(tradingDr, tradingCr);
            r.NettProfit = r.GrossProfit + r.IndirectIncomes - r.IndirectExpenses;
            // left: gross loss b/f, indirect expenses, nett profit; right: gross profit b/f, indirect incomes, nett loss
            r.PlTotal = Math.Max(0, -r.GrossProfit) + r.IndirectExpenses + Math.Max(0, r.NettProfit);
            r.Margin = r.Sales != 0 ? Math.Round(r.NettProfit * 100 / r.Sales, 2) : null;
            return r;
        }

        /// <summary>The closing stocks entered by the user that a period uses; null on a database without script 103.</summary>
        private async Task<EnteredStockRow?> EnteredStock(int companyId, int locationId, DateTime from, DateTime to)
        {
            try
            {
                return (await GetListAsync<EnteredStockRow>("fin.sp_ClosingStock_ForPeriod", new[]
                    { In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to) })).FirstOrDefault();
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return null; }
        }

        public Task<ApiResponse<ProfitLossDto>> ProfitLoss(int companyId, int locationId, ProfitLossQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProfitLossDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new ProfitLossQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<ProfitLossDto>.Fail(problem);

            var ds = await GetDataSetAsync("fin.sp_Report_ProfitLoss", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to),
            });
            if (ds.Tables.Count < 3) return ApiResponse<ProfitLossDto>.Fail(FinanceService.NotSetUp);
            var head = ds.Tables[0].Rows[0];
            // the From the procedure used: never before the books start
            var entered = await EnteredStock(companyId, locationId, Convert.ToDateTime(head["FromDate"]), to);
            var report = BuildProfitLoss(ds.Tables[1].ToList<ProfitLossGroupRow>(), ds.Tables[2].ToList<ProfitLossLedgerRow>(), entered);
            report.From = Convert.ToDateTime(head["FromDate"]);
            report.ClosingStockMissing = entered != null && (entered.CloseOn == null ? entered.HasStock : entered.CloseOn < report.From);
            report.To = Convert.ToDateTime(head["ToDate"]);
            report.BooksStart = Convert.ToDateTime(head["BooksStart"]);
            report.BranchName = head["LocationName"]?.ToString();
            return ApiResponse<ProfitLossDto>.Ok(report);
        });

        // ---------------------------------------------------------------------
        // Balance Sheet (page 18)
        // ---------------------------------------------------------------------

        /// <summary>
        /// One line "Closing Stock" in place of every Stock-in-Hand ledger: the stock entered before the period (else the
        /// ledgers' balance) and the entered closing stock. The profit before the period changes by the same amount.
        /// </summary>
        private static (IReadOnlyList<BalanceSheetLedgerRow>, decimal) WithEnteredStock(IReadOnlyList<BalanceSheetGroupRow> groups,
            IReadOnlyList<BalanceSheetLedgerRow> ledgers, decimal priorProfit, EnteredStockRow entered)
        {
            var stock = groups.Where(g => g.LedgerKind == 7).OrderBy(g => g.SystemNo == 25 ? 0 : 1).Select(g => g.GroupId).ToList();
            if (stock.Count == 0) return (ledgers, priorProfit);
            var old = ledgers.Where(l => stock.Contains(l.GroupId)).ToList();
            var ledgerOpening = old.Sum(l => l.Opening);
            var opening = entered.OpenAmount ?? ledgerOpening;
            var change = entered.CloseAmount!.Value - opening;
            var line = new BalanceSheetLedgerRow
            {
                LedgerId = ClosingStockRules.LineId, Name = "Closing Stock", GroupId = stock[0], IsActive = true,
                Opening = opening, Debit = Math.Max(0, change), Credit = Math.Max(0, -change),
            };
            return (ledgers.Except(old).Append(line).ToList(), priorProfit + opening - ledgerOpening);
        }

        /// <summary>
        /// The two sides as at To, the Profit &amp; Loss A/c line and the figures of the strip. priorProfit: the profit before
        /// the period; nettProfit: the period's, from the Profit &amp; Loss build; openingDifference: the openings' Dr − Cr.
        /// </summary>
        public static BalanceSheetDto BuildBalanceSheet(IReadOnlyList<BalanceSheetGroupRow> groups, IReadOnlyList<BalanceSheetLedgerRow> ledgers,
                                                        decimal priorProfit, decimal nettProfit, decimal openingDifference, EnteredStockRow? entered = null)
        {
            var r = new BalanceSheetDto();
            if (entered?.CloseOn != null) (ledgers, priorProfit) = WithEnteredStock(groups, ledgers, priorProfit, entered);
            r.ClosingStockOn = entered?.CloseOn;
            var pl = ledgers.Where(l => l.PlLedger).ToList();
            var tb = ledgers.Where(l => !l.PlLedger).Cast<TrialBalanceLedgerRow>().ToList();
            List<TrialBalanceRowDto> Side(int nature)
            {
                var gs = groups.Where(g => g.Nature == nature).Cast<TrialBalanceGroupRow>().ToList();
                var ids = gs.Select(g => g.GroupId).ToHashSet();
                return BuildTrialBalance(gs, tb.Where(l => ids.Contains(l.GroupId)).ToList());
            }
            r.Liabilities = Side(2);
            r.Assets = Side(1);

            // Profit & Loss A/c: what the ledger held on From and the profit before, the period's profit, entries on the ledger
            r.PlOpening = priorProfit - pl.Sum(l => l.Opening);
            r.PlCurrent = nettProfit;
            r.PlTransferred = pl.Sum(l => l.Credit - l.Debit);
            r.PlTotal = r.PlOpening + r.PlCurrent + r.PlTransferred;

            static decimal Top(List<TrialBalanceRowDto> rows) => rows.Where(x => x.Level == 0).Sum(x => x.Closing);
            var assets = Top(r.Assets);
            var liabilities = -Top(r.Liabilities);
            r.Difference = assets - (liabilities + r.PlTotal);
            r.OpeningDifference = openingDifference;
            r.TotalLiabilities = liabilities + r.PlTotal + Math.Max(0, r.Difference);
            r.TotalAssets = assets + Math.Max(0, -r.Difference);
            r.Total = r.TotalAssets;

            decimal BySystemNo(List<TrialBalanceRowDto> rows, int no)
            {
                var ids = groups.Where(g => g.SystemNo == no).Select(g => g.GroupId).ToHashSet();
                return rows.Where(x => x.Kind == "G" && x.Level == 0 && ids.Contains(x.Id)).Sum(x => x.Closing);
            }
            var capital = -BySystemNo(r.Liabilities, 2);
            r.OwnFunds = capital + r.PlTotal;
            r.OtherLiabilities = liabilities - capital;
            r.CurrentAssets = BySystemNo(r.Assets, 3);
            r.CurrentLiabilities = -BySystemNo(r.Liabilities, 4);
            r.WorkingCapital = r.CurrentAssets - r.CurrentLiabilities;
            r.CurrentRatio = r.CurrentLiabilities > 0 ? Math.Round(r.CurrentAssets / r.CurrentLiabilities, 2) : null;
            return r;
        }

        public Task<ApiResponse<BalanceSheetDto>> BalanceSheet(int companyId, int locationId, BalanceSheetQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BalanceSheetDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new BalanceSheetQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<BalanceSheetDto>.Fail(problem);

            var ds = await GetDataSetAsync("fin.sp_Report_BalanceSheet", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to),
            });
            if (ds.Tables.Count < 4) return ApiResponse<BalanceSheetDto>.Fail(FinanceService.NotSetUp);
            // the period's Nett Profit is the Profit & Loss page's own figure
            var plr = await ProfitLoss(companyId, locationId, new ProfitLossQueryDto { From = from, To = to });
            if (!plr.Success || plr.Data == null) return ApiResponse<BalanceSheetDto>.Fail(plr.Message);

            var head = ds.Tables[0].Rows[0];
            var extra = ds.Tables[3].Rows[0];
            var report = BuildBalanceSheet(ds.Tables[1].ToList<BalanceSheetGroupRow>(), ds.Tables[2].ToList<BalanceSheetLedgerRow>(),
                                           Convert.ToDecimal(extra["PriorProfit"]), plr.Data.NettProfit, Convert.ToDecimal(extra["OpeningDifference"]),
                                           await EnteredStock(companyId, locationId, Convert.ToDateTime(head["FromDate"]), to));
            report.From = Convert.ToDateTime(head["FromDate"]);
            report.To = Convert.ToDateTime(head["ToDate"]);
            report.BooksStart = Convert.ToDateTime(head["BooksStart"]);
            report.BranchName = head["LocationName"]?.ToString();
            return ApiResponse<BalanceSheetDto>.Ok(report);
        });

        // ── Voucher Register (page 19) ──

        /// <summary>The voucher types built so far, in the order of the register's columns.</summary>
        public static readonly IReadOnlyList<(int id, string name)> RegisterTypeNames = new[]
        {
            (VoucherRules.Receipt, "Receipt"), (VoucherRules.Payment, "Payment"), (VoucherRules.Journal, "Journal"), (VoucherRules.Contra, "Contra"),
        };

        /// <summary>
        /// The types to list: those asked (empty = all) that the caller may view. None left → "0" (no rows), never all.
        /// </summary>
        public static (string types, bool ok) RegisterTypes(string? asked, IReadOnlyCollection<int> allowed)
        {
            var (list, ok) = DaybookTypes(asked);
            if (!ok) return ("0", false);
            var want = list == null ? allowed.ToList() : list.Split(',').Select(int.Parse).Where(allowed.Contains).ToList();
            want = want.Where(VoucherRules.IsOpen).Distinct().OrderBy(t => t).ToList();
            return (want.Count == 0 ? "0" : string.Join(",", want), true);
        }

        /// <summary>The other side of the voucher ("Federal Bank - Current A/c + 1") and its first cheque / UTR number.</summary>
        public static void SetOtherSide(VoucherRegisterRowDto r)
        {
            var other = r.Lines.Where(l => !string.Equals(l.DrCr, r.Side, StringComparison.OrdinalIgnoreCase)).OrderBy(l => l.LineNum).ToList();
            var names = other.Select(l => l.LedgerName).Distinct().ToList();
            r.OtherSide = names.Count == 0 ? null : names[0] + (names.Count > 1 ? " + " + (names.Count - 1) : "");
            r.InstrumentNo = r.Lines.OrderBy(l => l.LineNum).FirstOrDefault(l => !string.IsNullOrWhiteSpace(l.InstrumentNo))?.InstrumentNo;
        }

        /// <summary>Every month of the period (an empty one too, as Tally), each clipped to the period, with its per-type rows.</summary>
        public static List<VoucherRegisterMonthDto> BuildRegisterMonths(DateTime from, DateTime to, IReadOnlyList<VoucherRegisterMonthRow> rows)
        {
            var months = new List<VoucherRegisterMonthDto>();
            for (var m = new DateTime(from.Year, from.Month, 1); m <= to; m = m.AddMonths(1))
            {
                var ym = m.Year * 100 + m.Month;
                var end = m.AddMonths(1).AddDays(-1);
                var mine = rows.Where(r => r.Ym == ym).ToList();
                months.Add(new VoucherRegisterMonthDto
                {
                    Ym = ym,
                    From = m < from ? from : m,
                    To = end > to ? to : end,
                    Vouchers = mine.Sum(r => r.Vouchers), Cancelled = mine.Sum(r => r.Cancelled), Amount = mine.Sum(r => r.Amount),
                    ByType = mine,
                });
            }
            return months;
        }

        private static List<DaybookTypeDto> RegisterTypeList(string types)
        {
            var ids = types.Split(',').Select(int.Parse).ToList();
            return RegisterTypeNames.Where(t => ids.Contains(t.id)).Select(t => new DaybookTypeDto { VoucherTypeId = t.id, VoucherTypeName = t.name }).ToList();
        }

        public Task<ApiResponse<VoucherRegisterMonthsDto>> VoucherRegisterMonths(int companyId, int locationId, VoucherRegisterQueryDto q, IReadOnlyCollection<int> allowedTypes) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<VoucherRegisterMonthsDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new VoucherRegisterQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<VoucherRegisterMonthsDto>.Fail(problem);
            var (types, ok) = RegisterTypes(q.Types, allowedTypes);
            if (!ok) return ApiResponse<VoucherRegisterMonthsDto>.Fail(BadTypes);

            var ds = await GetDataSetAsync("fin.sp_Voucher_RegisterMonths", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@Types", types),
            });
            if (ds.Tables.Count < 2) return ApiResponse<VoucherRegisterMonthsDto>.Fail(FinanceService.NotSetUp);
            var head = ds.Tables[0].Rows[0];
            var months = BuildRegisterMonths(from, to, ds.Tables[1].ToList<VoucherRegisterMonthRow>());
            return ApiResponse<VoucherRegisterMonthsDto>.Ok(new VoucherRegisterMonthsDto
            {
                From = from, To = to, BranchName = head["LocationName"]?.ToString(),
                OutOfOrder = head["OutOfOrder"] == DBNull.Value ? 0 : Convert.ToInt32(head["OutOfOrder"]),
                Types = RegisterTypeList(types), Months = months,
                Vouchers = months.Sum(m => m.Vouchers), Cancelled = months.Sum(m => m.Cancelled), Amount = months.Sum(m => m.Amount),
            });
        });

        public Task<ApiResponse<VoucherRegisterDto>> VoucherRegister(int companyId, int locationId, VoucherRegisterQueryDto q, IReadOnlyCollection<int> allowedTypes) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<VoucherRegisterDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new VoucherRegisterQueryDto();
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<VoucherRegisterDto>.Fail(problem);
            var (types, ok) = RegisterTypes(q.Types, allowedTypes);
            if (!ok) return ApiResponse<VoucherRegisterDto>.Fail(BadTypes);
            if (q.AmountFrom.HasValue && q.AmountTo.HasValue && q.AmountFrom > q.AmountTo) return ApiResponse<VoucherRegisterDto>.Fail(BadAmounts);
            var status = q.Status is 0 or VoucherRules.StatusCancelled ? q.Status : VoucherRules.StatusSaved;
            var take = Math.Clamp(q.Take <= 0 ? 500 : q.Take, 1, MaxTake);
            var skip = Math.Max(0, q.Skip);
            var search = string.IsNullOrWhiteSpace(q.Search) ? null : q.Search.Trim();
            if (search?.Length > 100) search = search[..100];
            int? Id(int? v) => v is > 0 ? v : null;

            var ds = await GetDataSetAsync("fin.sp_Voucher_Register", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@Types", types),
                In("@LedgerId", Id(q.LedgerId)), In("@AmountFrom", q.AmountFrom), In("@AmountTo", q.AmountTo), In("@Status", status),
                In("@CostCentreId", Id(q.CostCentreId)), In("@FinProjectId", Id(q.FinProjectId)), In("@SeriesId", Id(q.SeriesId)),
                In("@EnteredBy", Id(q.EnteredBy)), In("@Search", search), In("@Skip", skip), In("@Take", take),
            });
            if (ds.Tables.Count < 6) return ApiResponse<VoucherRegisterDto>.Fail(FinanceService.NotSetUp);

            var head = ds.Tables[0].Rows[0];
            int Int(object o) => o == DBNull.Value ? 0 : Convert.ToInt32(o);
            var items = ds.Tables[1].ToList<VoucherRegisterRowDto>();
            var lines = ds.Tables[2].ToList<LedgerReportLineDto>();
            var allocs = ds.Tables[3].ToList<LedgerReportAllocDto>();
            foreach (var r in items)
            {
                r.Lines = lines.Where(l => l.VoucherId == r.VoucherId).ToList();
                r.Allocations = allocs.Where(a => a.VoucherId == r.VoucherId).ToList();
                SetMainLedger(r);
                SetOtherSide(r);
            }
            var report = new VoucherRegisterDto
            {
                From = from, To = to, BranchName = head["LocationName"]?.ToString(),
                Rows = Int(head["RowsFound"]), Vouchers = Int(head["Vouchers"]), Cancelled = Int(head["Cancelled"]),
                Amount = head["Amount"] == DBNull.Value ? 0 : Convert.ToDecimal(head["Amount"]),
                Types = RegisterTypeList(types), Series = ds.Tables[4].ToList<VoucherRegisterSeriesDto>(),
                People = ds.Tables[5].ToList<VoucherRegisterUserDto>(), Items = items,
            };
            report.HasMore = skip + items.Count < report.Rows;
            return ApiResponse<VoucherRegisterDto>.Ok(report);
        });

        // ---------------------------------------------------------------------
        // Outstanding (page 20)
        // ---------------------------------------------------------------------

        /// <summary>Of these notes, the ones with items (goods returned): the others open on the Credit / Debit Note page.</summary>
        private async Task<HashSet<int>> NotesWithItems(int companyId, IEnumerable<(int? Id, int? Type)> rows)
        {
            var ids = rows.Where(r => r.Id is > 0 && r.Type is VoucherRules.CreditNote or VoucherRules.DebitNote).Select(r => r.Id!.Value).Distinct().ToList();
            if (ids.Count == 0) return new();
            var t = await GetDataTableByQueryAsync(
                "SELECT DISTINCT x.VoucherId FROM OPENJSON(@Ids) j JOIN fin.VoucherItem x ON x.VoucherId = CAST(j.value AS INT) WHERE x.CompanyId = @CompanyId",
                new[] { In("@Ids", System.Text.Json.JsonSerializer.Serialize(ids)), In("@CompanyId", companyId) });
            return t.Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["VoucherId"])).ToHashSet();
        }

        public const string NoGroup = "Choose a group.";
        public const string GroupNotFound = "Group not found.";

        /// <summary>The ageing column of an amount: 0 not due, 1 up to 30 days, 2 up to 60, 3 up to 90, 4 over 90. By bill date there is no "not due": 0–30 days is column 1.</summary>
        public static int Bucket(int days, bool byBillDate)
        {
            if (!byBillDate && days <= 0) return 0;
            if (days <= 30) return 1;
            if (days <= 60) return 2;
            if (days <= 90) return 3;
            return 4;
        }

        /// <summary>The due date of a bill: its own, else the bill date plus the party's credit days.</summary>
        public static DateTime DueOf(DateTime refDate, DateTime? dueDate, int? creditDays)
            => (dueDate ?? refDate.AddDays(creditDays is > 0 ? creditDays.Value : 0)).Date;

        private static void Age(OutstandingAgeing to, OutstandingBillDto b, DateTime asOn, bool byBillDate, int? creditDays)
        {
            var due = DueOf(b.RefDate!.Value, b.DueDate, creditDays);
            b.DueDate = due;
            var late = (asOn - due).Days;
            b.OverdueDays = late > 0 ? late : null;
            b.Bucket = Bucket(byBillDate ? (asOn - b.RefDate.Value.Date).Days : late, byBillDate);
            to.Add(b.Bucket, b.Pending);
            if (late > 0) to.Overdue += b.Pending;
            to.Bills++;
        }

        /// <summary>
        /// One party: a bill-wise party by its pending bills (the advances and bills on the other side as minus lines, the rest on account);
        /// any other party by its entries, newest first, until the balance is covered (first in, first out).
        /// </summary>
        public static OutstandingPartyDto BuildParty(OutstandingPartyRow p, IReadOnlyList<OutstandingRefRow> refs, IReadOnlyList<OutstandingEntryRow> entries,
                                                     DateTime asOn, bool byBillDate, out decimal advances)
        {
            var side = p.Balance > 0 ? "D" : "C";
            var amount = Math.Abs(p.Balance);
            var r = new OutstandingPartyDto
            {
                LedgerId = p.LedgerId, Name = p.Name, GroupName = p.GroupName, IsBillWise = p.IsBillWise,
                CreditDays = p.CreditDays, Mobile = p.Mobile, Balance = amount,
            };
            advances = 0;
            decimal covered = 0;
            if (p.IsBillWise)
            {
                foreach (var x in refs.Where(x => x.LedgerId == p.LedgerId && x.Pending > 0))
                {
                    var mine = x.DrCr == side;
                    var b = new OutstandingBillDto
                    {
                        Kind = mine ? "bill" : "advance", RefNo = x.RefNo, RefDate = x.RefDate.Date, DueDate = x.DueDate?.Date,
                        VoucherId = x.VoucherId, VoucherTypeId = x.VoucherTypeId, VoucherNo = x.VoucherNo, Opening = x.Source == "O",
                        Original = x.Original, Settled = x.Settled, Pending = mine ? x.Pending : -x.Pending, SettledBy = x.SettledBy,
                    };
                    if (mine) Age(r, b, asOn, byBillDate, p.CreditDays);
                    else { r.Add(-1, b.Pending); advances += x.Pending; }
                    covered += b.Pending;
                    r.Lines.Add(b);
                }
            }
            else
            {
                var picked = new List<OutstandingBillDto>();
                foreach (var e in entries.Where(x => x.LedgerId == p.LedgerId).OrderByDescending(x => x.PostDate).ThenByDescending(x => x.VoucherId ?? 0))
                {
                    if (covered >= amount) break;
                    var v = side == "D" ? e.Debit : e.Credit;
                    if (v <= 0) continue;
                    var take = Math.Min(v, amount - covered);
                    picked.Add(new OutstandingBillDto
                    {
                        Kind = "entry", RefNo = e.VoucherNo ?? "Opening balance", RefDate = e.PostDate.Date, VoucherId = e.VoucherId,
                        VoucherNo = e.VoucherNo, Opening = e.VoucherId == null, Original = v, Settled = v - take, Pending = take,
                    });
                    covered += take;
                }
                picked.Reverse();
                foreach (var b in picked) { Age(r, b, asOn, byBillDate, p.CreditDays); r.Lines.Add(b); }
            }
            var rest = amount - covered;
            if (rest != 0)
            {
                r.Add(-1, rest);
                if (rest < 0) advances -= rest;
                r.Lines.Add(new OutstandingBillDto { Kind = "onaccount", RefNo = "On account", Pending = rest });
            }
            return r;
        }

        /// <summary>Both lists: a party with a debit balance is receivable, one with a credit balance payable.</summary>
        public static OutstandingDto BuildOutstanding(IReadOnlyList<OutstandingPartyRow> parties, IReadOnlyList<OutstandingRefRow> refs,
                                                      IReadOnlyList<OutstandingEntryRow> entries, DateTime asOn, bool byBillDate)
        {
            var o = new OutstandingDto { AsOn = asOn, Basis = byBillDate ? "bill" : "due" };
            foreach (var p in parties.Where(x => x.Balance != 0))
            {
                var row = BuildParty(p, refs, entries, asOn, byBillDate, out var adv);
                var side = p.Balance > 0 ? o.Receivables : o.Payables;
                side.Parties.Add(row);
                side.AddAll(row);
                side.Advances += adv;
            }
            return o;
        }

        public Task<ApiResponse<OutstandingDto>> Outstanding(int companyId, int locationId, OutstandingQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<OutstandingDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new OutstandingQueryDto();
            var asOn = (q.AsOn ?? Today()).Date;
            var byBill = string.Equals(q.Basis, "bill", StringComparison.OrdinalIgnoreCase);
            var ds = await GetDataSetAsync("fin.sp_Report_Outstanding", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", asOn), In("@GroupId", q.GroupId is > 0 ? q.GroupId : null),
            });
            if (ds.Tables.Count < 4) return ApiResponse<OutstandingDto>.Fail(FinanceService.NotSetUp);
            var report = BuildOutstanding(ds.Tables[1].ToList<OutstandingPartyRow>(), ds.Tables[2].ToList<OutstandingRefRow>(),
                                          ds.Tables[3].ToList<OutstandingEntryRow>(), asOn, byBill);
            report.BranchName = ds.Tables[0].Rows[0]["LocationName"]?.ToString();
            var bills = new[] { report.Receivables, report.Payables }.SelectMany(s => s.Parties).SelectMany(p => p.Lines).ToList();
            var goods = await NotesWithItems(companyId, bills.Select(b => (b.VoucherId, b.VoucherTypeId)));
            foreach (var b in bills) b.WithItems = b.VoucherId is { } id && goods.Contains(id);
            return ApiResponse<OutstandingDto>.Ok(report);
        });

        public Task<ApiResponse<GroupVouchersDto>> GroupVouchers(int companyId, int locationId, GroupVouchersQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GroupVouchersDto>.Fail(FinanceVoucherService.NoBranch);
            if (q == null || q.GroupId <= 0) return ApiResponse<GroupVouchersDto>.Fail(NoGroup);
            var (from, to, problem) = Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<GroupVouchersDto>.Fail(problem);
            var take = Math.Clamp(q.Take <= 0 ? 500 : q.Take, 1, MaxTake);
            var skip = Math.Max(0, q.Skip);
            var ds = await GetDataSetAsync("fin.sp_Report_GroupVouchers", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@GroupId", q.GroupId), In("@From", from), In("@To", to),
                In("@Skip", skip), In("@Take", take),
            });
            if (ds.Tables.Count < 2) return ApiResponse<GroupVouchersDto>.Fail(FinanceService.NotSetUp);
            var head = ds.Tables[0].Rows[0];
            if (head["GroupName"] == DBNull.Value) return ApiResponse<GroupVouchersDto>.Fail(GroupNotFound);
            decimal Dec(object o) => o == DBNull.Value ? 0 : Convert.ToDecimal(o);
            var r = new GroupVouchersDto
            {
                GroupId = q.GroupId, GroupName = head["GroupName"]?.ToString(), BranchName = head["LocationName"]?.ToString(),
                From = from, To = to, Opening = Dec(head["Opening"]), Debit = Dec(head["Debit"]), Credit = Dec(head["Credit"]),
                Rows = Convert.ToInt32(head["RowsFound"]), Items = ds.Tables[1].ToList<GroupVoucherRowDto>(),
            };
            var goods = await NotesWithItems(companyId, r.Items.Select(x => ((int?)x.VoucherId, (int?)x.VoucherTypeId)));
            foreach (var x in r.Items) x.WithItems = goods.Contains(x.VoucherId);
            r.Closing = r.Opening + r.Debit - r.Credit;
            r.HasMore = skip + r.Items.Count < r.Rows;
            return ApiResponse<GroupVouchersDto>.Ok(r);
        });
    }
}
