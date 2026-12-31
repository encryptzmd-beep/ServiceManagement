namespace EncryptzBL.DTO_s
{
    // Finance › Banking › Bank Reconciliation and its Statement templates (page 56). ProjectDB 131.

    // ── rows of the procedures ──

    public class BankRow
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = "";
        public string? BankName { get; set; }
        public string? AccountNo { get; set; }
        public bool IsActive { get; set; }
        public int? TemplateId { get; set; }
        /// <summary>Branches that use the account and that this person cannot open; empty = all are open.</summary>
        public string? Closed { get; set; }
    }

    public class BankHeadRow
    {
        public DateTime? BooksStart { get; set; }
        public decimal BookBalance { get; set; }
        public decimal? BankBalance { get; set; }
        /// <summary>The day of the last line up to the chosen day.</summary>
        public DateTime? BankDate { get; set; }
        public DateTime? FirstLine { get; set; }
        public DateTime? LastLine { get; set; }
    }

    /// <summary>What names an entry of the bank account: a voucher and its figures. The figures changed = another entry.</summary>
    public class BankEntryKeyRow
    {
        public int VoucherId { get; set; }
        public int OldEntryId { get; set; }
        /// <summary>D received, C paid.</summary>
        public string DrCr { get; set; } = "D";
        public decimal Amount { get; set; }
        public string RefNo { get; set; } = "";
        public int Nth { get; set; } = 1;
    }

    public class BankEntryRow : BankEntryKeyRow
    {
        public DateTime EntryDate { get; set; }
        public int? LocationId { get; set; }
        public string? BranchName { get; set; }
        public int? VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public string? Reference { get; set; }
        /// <summary>1 cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 other.</summary>
        public int? RefType { get; set; }
        public DateTime? RefDate { get; set; }
        public string? Party { get; set; }
        public int? MatchId { get; set; }
        public DateTime? ClearDate { get; set; }
        public int? LineId { get; set; }
        public int? How { get; set; }
    }

    public class BankLineRow
    {
        public int LineId { get; set; }
        public DateTime LineDate { get; set; }
        public string Text { get; set; } = "";
        public string? RefNo { get; set; }
        public decimal Withdrawn { get; set; }
        public decimal Deposited { get; set; }
        public decimal? Balance { get; set; }
    }

    public class BankApartRow : BankEntryKeyRow { public int LineId { get; set; } }
    public class BankMatchIdRow { public int MatchId { get; set; } }

    public class BankClearedRow : BankEntryRow
    {
        public string? ByName { get; set; }
        public DateTime MadeAt { get; set; }
        public string? LineText { get; set; }
        public int Total { get; set; }
    }

    public class BankAccountTemplateRow { public int TemplateId { get; set; } public int LedgerId { get; set; } public string Name { get; set; } = ""; }

    // ── the page ──

    public class BankDto
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = "";
        public string? AccountNo { get; set; }
        public int? TemplateId { get; set; }
    }

    public class BankEntryDto
    {
        public string Key { get; set; } = "";
        public int VoucherId { get; set; }
        public int OldEntryId { get; set; }
        public int? VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime Date { get; set; }
        public int? LocationId { get; set; }
        public string? BranchName { get; set; }
        public string? Party { get; set; }
        public int? RefType { get; set; }
        public string? RefNo { get; set; }
        public decimal Paid { get; set; }
        public decimal Received { get; set; }
        /// <summary>Cleared after the chosen day (or, in the ahead list, on or before it while the voucher is dated later).</summary>
        public DateTime? ClearDate { get; set; }
    }

    public class BankLineDto
    {
        public int LineId { get; set; }
        public DateTime Date { get; set; }
        public string Text { get; set; } = "";
        public string? RefNo { get; set; }
        public decimal Withdrawn { get; set; }
        public decimal Deposited { get; set; }
        /// <summary>The entry it is perhaps; null = nothing in the books looks like it.</summary>
        public BankEntryDto? Perhaps { get; set; }
        /// <summary>How many other entries have the same amount.</summary>
        public int Others { get; set; }
    }

    public class BankRecDto
    {
        public List<BankDto> Banks { get; set; } = new();
        public int LedgerId { get; set; }
        /// <summary>The branch chosen at the top: a voucher opens in its own branch only.</summary>
        public int LocationId { get; set; }
        public DateTime To { get; set; }
        public DateTime? BooksStart { get; set; }
        /// <summary>Plus = Dr.</summary>
        public decimal BookBalance { get; set; }
        public int PaidCount { get; set; }
        public decimal Paid { get; set; }
        public int ReceivedCount { get; set; }
        public decimal Received { get; set; }
        /// <summary>At the bank already, with a later voucher date: plus = received.</summary>
        public decimal Ahead { get; set; }
        public decimal ShouldBe { get; set; }
        /// <summary>null = nothing imported up to that day, or the file has no balance.</summary>
        public decimal? BankBalance { get; set; }
        public DateTime? BankDate { get; set; }
        public DateTime? LastLine { get; set; }
        /// <summary>The statement less what the bank should have.</summary>
        public decimal? Difference { get; set; }
        /// <summary>The lines to look at, plus = deposited.</summary>
        public decimal LinesNet { get; set; }
        /// <summary>The part of the difference no line explains.</summary>
        public decimal? NotExplained { get; set; }
        /// <summary>Lines and entries with the same number and amount: Match puts them together.</summary>
        public int Sure { get; set; }
        /// <summary>Not cleared on that day, oldest first; at most MostEntries of EntryCount.</summary>
        public List<BankEntryDto> Entries { get; set; } = new();
        public int EntryCount { get; set; }
        public List<BankEntryDto> AheadEntries { get; set; } = new();
        public List<BankLineDto> Lines { get; set; } = new();
        public int LineCount { get; set; }
    }

    public class BankClearedDto
    {
        public int Total { get; set; }
        public List<BankClearedItemDto> Rows { get; set; } = new();
    }
    public class BankClearedItemDto : BankEntryDto
    {
        public int MatchId { get; set; }
        /// <summary>1 date typed, 2 by number, 3 said to be the same, 4 chosen by hand, 5 older entries together.</summary>
        public int How { get; set; }
        public string? ByName { get; set; }
        public DateTime MadeAt { get; set; }
        public string? LineText { get; set; }
    }

    public class BankClearDto { public int LedgerId { get; set; } public string? Key { get; set; } public DateTime? Date { get; set; } }
    public class BankSameDto { public int LedgerId { get; set; } public int LineId { get; set; } public List<string> Keys { get; set; } = new(); }
    public class BankOlderDto { public int LedgerId { get; set; } public DateTime? UpTo { get; set; } /// <summary>How many the page showed; null = only count.</summary>
        public int? Count { get; set; } }
    public class BankUndoDto { public int LedgerId { get; set; } public int Id { get; set; } }
    public class BankLedgerDto { public int LedgerId { get; set; } }
    public class BankOldEntryDto { public int LedgerId { get; set; } public DateTime? Date { get; set; } public bool Received { get; set; } public string? Party { get; set; } public string? RefNo { get; set; } public decimal Amount { get; set; } }

    // ── import ──

    public class BankImportLineDto
    {
        public DateTime Date { get; set; }
        public string? Text { get; set; }
        public string? RefNo { get; set; }
        public decimal Withdrawn { get; set; }
        public decimal Deposited { get; set; }
        public decimal? Balance { get; set; }
    }
    public class BankImportDto
    {
        public int LedgerId { get; set; }
        public int TemplateId { get; set; }
        public string? FileName { get; set; }
        public List<BankImportLineDto> Lines { get; set; } = new();
    }
    public class BankPreviewDto { public DateTime From { get; set; } public DateTime To { get; set; } public int Lines { get; set; } public int Before { get; set; } }
    public class BankImportedDto { public int Lines { get; set; } public int Matched { get; set; } public DateTime To { get; set; } }
    public class BankStatementDto
    {
        public int StatementId { get; set; }
        public string FileName { get; set; } = "";
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public int Lines { get; set; }
        public int Skipped { get; set; }
        public DateTime ImportedAt { get; set; }
        public string? ByName { get; set; }
        public int Matched { get; set; }
    }

    // ── templates ──

    public class BankTemplateDto
    {
        public int TemplateId { get; set; }
        public string Name { get; set; } = "";
        /// <summary>1 day-month-year, 2 month-day-year, 3 year-month-day.</summary>
        public int DateOrder { get; set; } = 1;
        /// <summary>1 withdrawn and deposited apart, 2 one amount with Dr / Cr, 3 one amount, minus is withdrawn.</summary>
        public int AmountKind { get; set; } = 1;
        public string? ColDate { get; set; }
        public string? ColText { get; set; }
        public string? ColRef { get; set; }
        public string? ColOut { get; set; }
        public string? ColIn { get; set; }
        public string? ColAmount { get; set; }
        public string? ColSide { get; set; }
        public string? ColBalance { get; set; }
        /// <summary>The accounts that use it, of those this person may open.</summary>
        public List<int> Accounts { get; set; } = new();
    }
    public class BankTemplatesDto { public List<BankDto> Banks { get; set; } = new(); public List<BankTemplateDto> Templates { get; set; } = new(); }
}
