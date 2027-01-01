using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Reports › Ledger (page 13): ProjectDB/76_Finance_Ledger_Report.sql
    // =========================================================================

    public class LedgerReportQueryDto
    {
        public int LedgerId { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class LedgerReportDto
    {
        public LedgerReportHeadDto Ledger { get; set; } = new();
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        /// <summary>Balance at From (+ Dr, − Cr), the period's totals, and the balance at To.</summary>
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Closing { get; set; }
        public int Entries { get; set; }
        /// <summary>The branch the report is of (the one chosen at the top).</summary>
        public string? BranchName { get; set; }
        /// <summary>Pending of the party's bills past their due date (a bill-wise party only).</summary>
        public decimal? Overdue { get; set; }
        public bool HasMore { get; set; }
        public List<LedgerReportRowDto> Rows { get; set; } = new();
    }

    public class LedgerReportHeadDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public int Nature { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public string? GSTIN { get; set; }
        public string? Address { get; set; }
        public string? Pin { get; set; }
        public string? Mobile { get; set; }
        public bool IsActive { get; set; }
        public int? CustomerId { get; set; }
        /// <summary>0 other, 1 party, 2 bank, 3 cash, 4 tax ...</summary>
        public int LedgerKind { get; set; }
    }

    /// <summary>One voucher of the period: this ledger's debit and credit in it, the balance after it, its lines and bills.</summary>
    public class LedgerReportRowDto
    {
        public int RowNo { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>A Credit / Debit Note with items: it opens on the Sales / Purchase Return page.</summary>
        public bool WithItems { get; set; }
        public string? VoucherTypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public List<LedgerReportLineDto> Lines { get; set; } = new();
        public List<LedgerReportAllocDto> Allocations { get; set; } = new();
    }

    public class LedgerReportLineDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        public int LedgerKind { get; set; }
        public string? DrCr { get; set; }
        public decimal Amount { get; set; }
        public string? LineNarration { get; set; }
        public int? InstrumentType { get; set; }
        public string? InstrumentNo { get; set; }
        public DateTime? InstrumentDate { get; set; }
    }

    public class LedgerReportAllocDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        /// <summary>1 Against, 2 New ref, 3 Advance, 4 On account.</summary>
        public int AllocType { get; set; }
        public decimal Amount { get; set; }
        public string? RefNo { get; set; }
    }

    /// <summary>A reference of a bill-wise party at the branch (Bills tab).</summary>
    public class LedgerBillDto
    {
        /// <summary>O = opening bill, V = made by a voucher (New ref / Advance), A = the part of the balance on no bill.</summary>
        public string? Source { get; set; }
        /// <summary>1 bill, 2 new ref, 3 advance, 4 on account.</summary>
        public int RefKind { get; set; }
        public string? RefNo { get; set; }
        public DateTime RefDate { get; set; }
        public DateTime? DueDate { get; set; }
        public string? DrCr { get; set; }
        public int? VoucherId { get; set; }
        public int? VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public decimal Original { get; set; }
        public decimal Settled { get; set; }
        public decimal Pending { get; set; }
        public int? OverdueDays { get; set; }
        public string? SettledBy { get; set; }
    }

    // =========================================================================
    // Finance › Reports › Daybook (page 14): ProjectDB/77_Finance_Daybook.sql
    // =========================================================================

    public class DaybookQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>Comma list of voucher type ids; empty = all.</summary>
        public string? Types { get; set; }
        public bool Cancelled { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class DaybookDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Saved vouchers of the period (cancelled ones are counted apart and have no amount).</summary>
        public int Vouchers { get; set; }
        public int Cancelled { get; set; }
        /// <summary>From the postings: always equal for balanced vouchers.</summary>
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        /// <summary>Rows listed (saved, plus cancelled when asked), for paging.</summary>
        public int Rows { get; set; }
        public bool HasMore { get; set; }
        public List<DaybookTypeDto> Types { get; set; } = new();
        public List<DaybookDayDto> Days { get; set; } = new();
        public List<DaybookRowDto> Items { get; set; } = new();
    }

    public class DaybookTypeDto
    {
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
        public int Vouchers { get; set; }
    }

    public class DaybookDayDto
    {
        public DateTime VoucherDate { get; set; }
        public int Vouchers { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>One voucher: its main ledger (Tally's Particulars) and the side its amount is shown on.</summary>
    public class DaybookRowDto
    {
        public int RowNo { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>A Credit / Debit Note with items: it opens on the Sales / Purchase Return page.</summary>
        public bool WithItems { get; set; }
        public string? VoucherTypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Amount { get; set; }
        /// <summary>1 saved, 3 cancelled.</summary>
        public int Status { get; set; }
        public string? CancelReason { get; set; }
        public string? EnteredBy { get; set; }
        public DateTime? EnteredAt { get; set; }
        /// <summary>The main ledger: the party of a Receipt (Cr) / Payment (Dr), else the first Dr line.</summary>
        public int? MainLedgerId { get; set; }
        public string? MainLedger { get; set; }
        /// <summary>D or C: the column the amount is shown in.</summary>
        public string? Side { get; set; }
        /// <summary>Other ledgers on the same side ("+ n more").</summary>
        public int More { get; set; }
        public List<LedgerReportLineDto> Lines { get; set; } = new();
        public List<LedgerReportAllocDto> Allocations { get; set; } = new();
    }

    // =========================================================================
    // Finance › Reports › Trial Balance (page 15): ProjectDB/78_Finance_Trial_Balance.sql
    // =========================================================================

    public class TrialBalanceQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>Also ledgers with no opening and no entry.</summary>
        public bool Zero { get; set; }
    }

    public class TrialBalanceDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime BooksStart { get; set; }
        public DateTime FyStart { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Groups and ledgers in Tally order: a group, its sub-groups, then its ledgers.</summary>
        public List<TrialBalanceRowDto> Rows { get; set; } = new();
        /// <summary>The sum of the openings entered (Dr +, Cr -); not zero when they do not tally.</summary>
        public decimal OpeningDifference { get; set; }
        /// <summary>The openings entered, debit side and credit side.</summary>
        public decimal OpeningsDebit { get; set; }
        public decimal OpeningsCredit { get; set; }
        public decimal PeriodDebit { get; set; }
        public decimal PeriodCredit { get; set; }
        /// <summary>Grand Total of the closing columns, the difference row included.</summary>
        public decimal ClosingDebit { get; set; }
        public decimal ClosingCredit { get; set; }
        public int Ledgers { get; set; }
    }

    public class TrialBalanceRowDto
    {
        /// <summary>G a group, L a ledger.</summary>
        public string Kind { get; set; } = "L";
        public int Id { get; set; }
        /// <summary>The group this row is under (null: a top group).</summary>
        public int? ParentGroupId { get; set; }
        public int Level { get; set; }
        public string? Name { get; set; }
        public int Nature { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>Dr +, Cr -.</summary>
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        /// <summary>Dr +, Cr -.</summary>
        public decimal Closing { get; set; }
    }

    public class TrialBalanceGroupRow
    {
        public int GroupId { get; set; }
        public int? ParentGroupId { get; set; }
        public string? Name { get; set; }
        public int Nature { get; set; }
        public int SortOrder { get; set; }
    }

    public class TrialBalanceLedgerRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public int GroupId { get; set; }
        public bool IsActive { get; set; }
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal BooksOpening { get; set; }
    }

    // =========================================================================
    // Finance › Reports › Cash / Bank book (page 16): ProjectDB/79_Finance_Cash_Bank_Book.sql
    // =========================================================================

    public class CashBankQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>Also ledgers with no opening and no entry.</summary>
        public bool Zero { get; set; }
    }

    public class CashBankDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime BooksStart { get; set; }
        public string? BranchName { get; set; }
        /// <summary>The cash / bank groups and their ledgers in Tally order (the Trial Balance tree).</summary>
        public List<TrialBalanceRowDto> Rows { get; set; } = new();
        /// <summary>Cash ledgers whose day-end balance went below zero in the period.</summary>
        public List<CashBelowZeroDto> BelowZero { get; set; } = new();
        /// <summary>Dr +, Cr -.</summary>
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        /// <summary>Dr +, Cr -.</summary>
        public decimal Closing { get; set; }
        public int Ledgers { get; set; }
        /// <summary>The closing of the cash ledgers and of the bank ledgers (Dr +, Cr -), and how many of each are in use.</summary>
        public decimal Cash { get; set; }
        public int CashLedgers { get; set; }
        public decimal Bank { get; set; }
        public int BankLedgers { get; set; }
    }

    public class CashBelowZeroDto
    {
        public int LedgerId { get; set; }
        /// <summary>The first day the day-end balance was below zero.</summary>
        public DateTime Date { get; set; }
        /// <summary>The lowest day-end balance (negative).</summary>
        public decimal Balance { get; set; }
    }

    public class CashBankLedgerRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public int GroupId { get; set; }
        public bool IsActive { get; set; }
        public int Kind { get; set; }
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal BooksOpening { get; set; }
        public decimal? LowBalance { get; set; }
        public DateTime? LowDate { get; set; }
    }

    public class CashBankMonthRow
    {
        public int Ym { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
    }

    /// <summary>One cash / bank ledger month by month (Tally Monthly Summary).</summary>
    public class CashBankMonthsDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public string? BranchName { get; set; }
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        /// <summary>2 bank, 3 cash.</summary>
        public int Kind { get; set; }
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Closing { get; set; }
        /// <summary>Every month of the period, also those without entries.</summary>
        public List<CashBankMonthDto> Months { get; set; } = new();
    }

    public class CashBankMonthDto
    {
        /// <summary>The first day of the month inside the period (the period start for the first month).</summary>
        public DateTime From { get; set; }
        /// <summary>The last day of the month inside the period (the period end for the last month).</summary>
        public DateTime To { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        /// <summary>Dr +, Cr -: the balance at the end of the month.</summary>
        public decimal Closing { get; set; }
    }

    // =========================================================================
    // Finance › Reports › Profit & Loss (page 17): ProjectDB/80_Finance_Profit_Loss.sql
    // =========================================================================

    public class ProfitLossQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
    }

    /// <summary>
    /// Tally's Profit &amp; Loss A/c. Each side is a Trial Balance tree (groups, sub-groups, ledgers) whose Closing is the
    /// period's debit − credit: positive on the expense sides, negative on the income sides.
    /// </summary>
    public class ProfitLossDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime BooksStart { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Trading, left: Purchase Accounts, Direct Expenses (and own groups that affect gross profit).</summary>
        public List<TrialBalanceRowDto> TradingDr { get; set; } = new();
        /// <summary>Trading, right: Sales Accounts, Direct Incomes.</summary>
        public List<TrialBalanceRowDto> TradingCr { get; set; } = new();
        /// <summary>Profit &amp; Loss, left: Indirect Expenses.</summary>
        public List<TrialBalanceRowDto> PlDr { get; set; } = new();
        /// <summary>Profit &amp; Loss, right: Indirect Incomes.</summary>
        public List<TrialBalanceRowDto> PlCr { get; set; } = new();
        /// <summary>The Stock-in-Hand ledgers, balance on the first and the last day; not used on a day with an entered closing stock (page 38).</summary>
        public List<ProfitLossStockDto> Stock { get; set; } = new();
        public decimal OpeningStock { get; set; }
        public decimal ClosingStock { get; set; }
        /// <summary>The date of the closing stock entered by the user that is the opening / closing stock; null = the ledgers' balance.</summary>
        public DateTime? OpeningStockOn { get; set; }
        public DateTime? ClosingStockOn { get; set; }
        /// <summary>The branch keeps stock but no closing stock is entered inside the period.</summary>
        public bool ClosingStockMissing { get; set; }
        /// <summary>Sales and direct incomes (credit − debit).</summary>
        public decimal Sales { get; set; }
        /// <summary>Purchase and direct expenses (debit − credit).</summary>
        public decimal DirectCost { get; set; }
        /// <summary>Gross profit (+) or gross loss (−).</summary>
        public decimal GrossProfit { get; set; }
        public decimal IndirectExpenses { get; set; }
        public decimal IndirectIncomes { get; set; }
        /// <summary>Nett profit (+) or nett loss (−).</summary>
        public decimal NettProfit { get; set; }
        /// <summary>The two Trading sides add to this.</summary>
        public decimal TradingTotal { get; set; }
        /// <summary>The two Profit &amp; Loss sides add to this.</summary>
        public decimal PlTotal { get; set; }
        /// <summary>Nett profit ÷ sales and direct incomes, in %; null without sales.</summary>
        public decimal? Margin { get; set; }
    }

    public class ProfitLossStockDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public decimal Opening { get; set; }
        public decimal Closing { get; set; }
    }

    public class ProfitLossGroupRow : TrialBalanceGroupRow
    {
        public bool AffectsGrossProfit { get; set; }
        public int LedgerKind { get; set; }
    }

    public class ProfitLossLedgerRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public int GroupId { get; set; }
        public bool IsActive { get; set; }
        public bool Stock { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal OpenBal { get; set; }
        public decimal CloseBal { get; set; }
    }

    // =========================================================================
    // Finance › Reports › Balance Sheet (page 18): ProjectDB/81_Finance_Balance_Sheet.sql
    // =========================================================================

    public class BalanceSheetQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
    }

    /// <summary>
    /// Tally's Balance Sheet as at To. Each side is a Trial Balance tree (groups, sub-groups, ledgers): Opening on From,
    /// Debit and Credit of the period, Closing as at To (Dr +, Cr −; liabilities are negative). The Profit &amp; Loss A/c
    /// ledger is not in its group: it is the Profit &amp; Loss A/c line.
    /// </summary>
    public class BalanceSheetDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime BooksStart { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Left: Capital Account, Loans, Current Liabilities and the other liability groups.</summary>
        public List<TrialBalanceRowDto> Liabilities { get; set; } = new();
        /// <summary>Right: Fixed Assets, Investments, Current Assets and the other asset groups.</summary>
        public List<TrialBalanceRowDto> Assets { get; set; } = new();
        /// <summary>The date of the closing stock entered by the user (page 38) shown under Stock-in-Hand; null = the ledgers' balance.</summary>
        public DateTime? ClosingStockOn { get; set; }
        /// <summary>Profit &amp; Loss A/c: the profit before the period (with the ledger's own opening), + profit, − loss.</summary>
        public decimal PlOpening { get; set; }
        /// <summary>The Nett Profit (+) or Loss (−) of the period: the same as the Profit &amp; Loss page.</summary>
        public decimal PlCurrent { get; set; }
        /// <summary>Entries made on the Profit &amp; Loss A/c ledger in the period (credit +, debit −).</summary>
        public decimal PlTransferred { get; set; }
        public decimal PlTotal { get; set; }
        /// <summary>Assets − (liabilities + Profit &amp; Loss A/c): + shown on the liabilities side, − on the assets side.</summary>
        public decimal Difference { get; set; }
        /// <summary>Σ Dr − Σ Cr of the openings entered for the branch (the Trial Balance's difference).</summary>
        public decimal OpeningDifference { get; set; }
        /// <summary>Both sides add to this.</summary>
        public decimal Total { get; set; }
        public decimal TotalAssets { get; set; }
        public decimal TotalLiabilities { get; set; }
        /// <summary>Capital Account + Profit &amp; Loss A/c.</summary>
        public decimal OwnFunds { get; set; }
        /// <summary>The liabilities other than the Capital Account.</summary>
        public decimal OtherLiabilities { get; set; }
        public decimal CurrentAssets { get; set; }
        public decimal CurrentLiabilities { get; set; }
        public decimal WorkingCapital { get; set; }
        /// <summary>Current assets ÷ current liabilities; null without current liabilities.</summary>
        public decimal? CurrentRatio { get; set; }
    }

    public class BalanceSheetGroupRow : TrialBalanceGroupRow
    {
        public int? SystemNo { get; set; }
        public int LedgerKind { get; set; }
    }

    public class BalanceSheetLedgerRow : TrialBalanceLedgerRow
    {
        public bool PlLedger { get; set; }
    }

    // =========================================================================
    // Finance › Vouchers › Voucher Register (page 19): ProjectDB/82_Finance_Voucher_Register.sql
    // =========================================================================

    public class VoucherRegisterQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>Comma list of voucher type ids; empty = every type the caller may see.</summary>
        public string? Types { get; set; }
        public int? LedgerId { get; set; }
        public decimal? AmountFrom { get; set; }
        public decimal? AmountTo { get; set; }
        /// <summary>1 saved (default), 3 cancelled, 0 both.</summary>
        public int Status { get; set; } = 1;
        public int? CostCentreId { get; set; }
        public int? FinProjectId { get; set; }
        public int? SeriesId { get; set; }
        public int? EnteredBy { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class VoucherRegisterMonthsDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Vouchers of the period dated before the one before them in their series.</summary>
        public int OutOfOrder { get; set; }
        /// <summary>The types the caller may see (the columns).</summary>
        public List<DaybookTypeDto> Types { get; set; } = new();
        public List<VoucherRegisterMonthDto> Months { get; set; } = new();
        public int Vouchers { get; set; }
        public int Cancelled { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>One month (Ym = yyyymm), with its per-type counts.</summary>
    public class VoucherRegisterMonthDto
    {
        public int Ym { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public int Vouchers { get; set; }
        public int Cancelled { get; set; }
        public decimal Amount { get; set; }
        public List<VoucherRegisterMonthRow> ByType { get; set; } = new();
    }

    public class VoucherRegisterMonthRow
    {
        public int Ym { get; set; }
        public int VoucherTypeId { get; set; }
        public int Vouchers { get; set; }
        public int Cancelled { get; set; }
        public decimal Amount { get; set; }
    }

    public class VoucherRegisterDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public string? BranchName { get; set; }
        public int Rows { get; set; }
        public int Vouchers { get; set; }
        public int Cancelled { get; set; }
        /// <summary>Total of the saved vouchers found (all pages).</summary>
        public decimal Amount { get; set; }
        public bool HasMore { get; set; }
        public List<DaybookTypeDto> Types { get; set; } = new();
        public List<VoucherRegisterSeriesDto> Series { get; set; } = new();
        public List<VoucherRegisterUserDto> People { get; set; } = new();
        public List<VoucherRegisterRowDto> Items { get; set; } = new();
    }

    /// <summary>A Daybook row plus its series and, when it is dated before the voucher before it in the series, that voucher.</summary>
    public class VoucherRegisterRowDto : DaybookRowDto
    {
        public int SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? PrevNo { get; set; }
        public DateTime? PrevDate { get; set; }
        public bool OutOfOrder => PrevDate.HasValue;
        /// <summary>The other side's ledgers ("Federal Bank", or "Federal Bank + 1").</summary>
        public string? OtherSide { get; set; }
        /// <summary>The first cheque / UTR number on the voucher.</summary>
        public string? InstrumentNo { get; set; }
    }

    public class VoucherRegisterSeriesDto
    {
        public int SeriesId { get; set; }
        public string? Name { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
    }

    public class VoucherRegisterUserDto
    {
        public int UserId { get; set; }
        public string? FullName { get; set; }
    }

    // =========================================================================
    // Finance › Reports › Outstanding and Accounts (page 20): ProjectDB/83_Finance_Outstanding_Group_Vouchers.sql
    // =========================================================================

    public class OutstandingQueryDto
    {
        /// <summary>Default today.</summary>
        public DateTime? AsOn { get; set; }
        /// <summary>"due" (default): age from the due date; "bill": from the bill date.</summary>
        public string? Basis { get; set; }
        /// <summary>One group and its sub-groups; empty = every group of kind Party.</summary>
        public int? GroupId { get; set; }
    }

    public class OutstandingDto
    {
        public DateTime AsOn { get; set; }
        public string Basis { get; set; } = "due";
        public string? BranchName { get; set; }
        public OutstandingSideDto Receivables { get; set; } = new() { Side = "D" };
        public OutstandingSideDto Payables { get; set; } = new() { Side = "C" };
    }

    /// <summary>The ageing columns: NotDue (due basis only), 1–30 (0–30 by bill date), 31–60, 61–90, over 90; OnAccount is not aged.</summary>
    public class OutstandingAgeing
    {
        public decimal NotDue { get; set; }
        public decimal Days30 { get; set; }
        public decimal Days60 { get; set; }
        public decimal Days90 { get; set; }
        public decimal Over90 { get; set; }
        public decimal OnAccount { get; set; }
        /// <summary>Everything above: the balance.</summary>
        public decimal Pending { get; set; }
        /// <summary>Past the due date (whatever the basis).</summary>
        public decimal Overdue { get; set; }
        public int Bills { get; set; }

        public void Add(int bucket, decimal amount)
        {
            switch (bucket)
            {
                case 0: NotDue += amount; break;
                case 1: Days30 += amount; break;
                case 2: Days60 += amount; break;
                case 3: Days90 += amount; break;
                case 4: Over90 += amount; break;
                default: OnAccount += amount; break;
            }
            Pending += amount;
        }

        public void AddAll(OutstandingAgeing x)
        {
            NotDue += x.NotDue; Days30 += x.Days30; Days60 += x.Days60; Days90 += x.Days90; Over90 += x.Over90;
            OnAccount += x.OnAccount; Pending += x.Pending; Overdue += x.Overdue; Bills += x.Bills;
        }
    }

    /// <summary>Receivables (D: parties with a debit balance) or Payables (C).</summary>
    public class OutstandingSideDto : OutstandingAgeing
    {
        public string Side { get; set; } = "D";
        public List<OutstandingPartyDto> Parties { get; set; } = new();
        /// <summary>Advances and on-account amounts held against the bills (shown in brackets).</summary>
        public decimal Advances { get; set; }
    }

    public class OutstandingPartyDto : OutstandingAgeing
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public string? Mobile { get; set; }
        /// <summary>The ledger balance on the side of the list (always positive here).</summary>
        public decimal Balance { get; set; }
        public List<OutstandingBillDto> Lines { get; set; } = new();
    }

    /// <summary>A line of a party: a bill, an advance on the other side (negative), an entry of a party that is not bill-wise, or the amount on account.</summary>
    public class OutstandingBillDto
    {
        /// <summary>bill, advance, entry, onaccount.</summary>
        public string Kind { get; set; } = "bill";
        public string? RefNo { get; set; }
        public DateTime? RefDate { get; set; }
        public DateTime? DueDate { get; set; }
        public int? VoucherId { get; set; }
        public int? VoucherTypeId { get; set; }
        /// <summary>A Credit / Debit Note with items: it opens on the Sales / Purchase Return page.</summary>
        public bool WithItems { get; set; }
        public string? VoucherNo { get; set; }
        public bool Opening { get; set; }
        public decimal Original { get; set; }
        public decimal Settled { get; set; }
        /// <summary>On the side of the list; an advance against it is negative.</summary>
        public decimal Pending { get; set; }
        public string? SettledBy { get; set; }
        public int? OverdueDays { get; set; }
        /// <summary>0 not due … 4 over 90; -1 not aged.</summary>
        public int Bucket { get; set; } = -1;
    }

    public class OutstandingPartyRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public string? Mobile { get; set; }
        public decimal Balance { get; set; }
    }

    public class OutstandingRefRow
    {
        public int LedgerId { get; set; }
        public string? Source { get; set; }
        public int RefKind { get; set; }
        public string? RefNo { get; set; }
        public DateTime RefDate { get; set; }
        public DateTime? DueDate { get; set; }
        public string? DrCr { get; set; }
        public int? VoucherId { get; set; }
        public int? VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public decimal Original { get; set; }
        public decimal Settled { get; set; }
        public decimal Pending { get; set; }
        public string? SettledBy { get; set; }
    }

    public class OutstandingEntryRow
    {
        public int LedgerId { get; set; }
        public DateTime PostDate { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public int? VoucherId { get; set; }
        public string? VoucherNo { get; set; }
    }

    public class GroupVouchersQueryDto
    {
        public int GroupId { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class GroupVouchersDto
    {
        public int GroupId { get; set; }
        public string? GroupName { get; set; }
        public string? BranchName { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        /// <summary>Dr +, Cr −.</summary>
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Closing { get; set; }
        public int Rows { get; set; }
        public bool HasMore { get; set; }
        public List<GroupVoucherRowDto> Items { get; set; } = new();
    }

    public class GroupVoucherRowDto
    {
        public int RowNo { get; set; }
        public DateTime PostDate { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>A Credit / Debit Note with items: it opens on the Sales / Purchase Return page.</summary>
        public bool WithItems { get; set; }
        public string? VoucherTypeName { get; set; }
        public string? VoucherNo { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        public string? Against { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        /// <summary>After this entry: Dr +, Cr −.</summary>
        public decimal Balance { get; set; }
        public string? Narration { get; set; }
    }
}
