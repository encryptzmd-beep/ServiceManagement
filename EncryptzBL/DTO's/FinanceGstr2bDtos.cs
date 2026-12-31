namespace EncryptzBL.DTO_s
{
    // Finance › GST & TDS › GSTR-2B Reconciliation (page 55). ProjectDB 130.

    /// <summary>A document of a GSTR-2B file, as the supplier filed it. A credit note is not minus here.</summary>
    public class Gstr2bDocRow : Gstr1FiguresDto
    {
        public int Gstr2bDocId { get; set; }
        /// <summary>yyyymm of the file.</summary>
        public int Ym { get; set; }
        /// <summary>1 invoice, 2 credit note, 3 debit note, 4 import of goods, 5 credit from an input service distributor.</summary>
        public int Kind { get; set; }
        public string? SupplierGstin { get; set; }
        public string? SupplierName { get; set; }
        public string DocNo { get; set; } = "";
        public DateTime DocDate { get; set; }
        public decimal Amount { get; set; }
        public string? PlaceOfSupply { get; set; }
        public bool IsReverseCharge { get; set; }
        public bool ItcAvailable { get; set; } = true;
        public string? ItcReason { get; set; }
        /// <summary>The supplier corrected an earlier document with it.</summary>
        public bool IsAmendment { get; set; }
        public string? OriginalNo { get; set; }
        public DateTime? OriginalDate { get; set; }
    }

    /// <summary>A purchase, a purchase return or goods received from a branch with another GSTIN. A return is not minus here.</summary>
    public class Gstr2bBillRow : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>1 purchase, 2 purchase return, 3 received from a branch with another GSTIN.</summary>
        public int Kind { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? RefNo { get; set; }
        public DateTime? RefDate { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public bool IsReverseCharge { get; set; }
        public decimal Amount { get; set; }
        /// <summary>The part of the tax taken as credit.</summary>
        public decimal Taken { get; set; }
    }

    public class Gstr2bDecisionRow
    {
        public int DecisionId { get; set; }
        /// <summary>1 the same bill, 2 not the same bill, 3 accepted as it is, 4 not ours.</summary>
        public int Kind { get; set; }
        public string? DocKey { get; set; }
        public int? VoucherId { get; set; }
        public string? Mark { get; set; }
        public string? Reason { get; set; }
        public DateTime DecidedAt { get; set; }
        public string? ByName { get; set; }
    }

    public class Gstr2bSupplierRow
    {
        public string Gstin { get; set; } = "";
        public int LedgerId { get; set; }
    }

    public class Gstr2bFileDto
    {
        public int FileId { get; set; }
        public int Ym { get; set; }
        public DateTime? GeneratedOn { get; set; }
        public string FileName { get; set; } = "";
        public int Documents { get; set; }
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
        public DateTime ImportedAt { get; set; }
        public string? ImportedByName { get; set; }
    }

    /// <summary>One side of a row; a credit note or a return is minus.</summary>
    public class Gstr2bDocDto : Gstr1FiguresDto
    {
        public string Key { get; set; } = "";
        public int Ym { get; set; }
        public int Kind { get; set; }
        public string Number { get; set; } = "";
        public DateTime Date { get; set; }
        public decimal Amount { get; set; }
        public bool ReverseCharge { get; set; }
        public bool CreditAvailable { get; set; }
        /// <summary>The document is in the GSTR-2B of the month shown.</summary>
        public bool InMonth { get; set; }
    }

    public class Gstr2bBillDto : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? Number { get; set; }
        public DateTime? Date { get; set; }
        public decimal Amount { get; set; }
        public bool ReverseCharge { get; set; }
        /// <summary>The credit taken: 0 none, 1 a part, 2 all.</summary>
        public int Credit { get; set; }
        public bool InMonth { get; set; }
    }

    public class Gstr2bRowDto
    {
        public string Key { get; set; } = "";
        /// <summary>1 different figures, 2 perhaps the same bill, 3 in GSTR-2B only, 4 in the books only, 5 agreed, 6 accepted, 7 not ours, 8 only listed.</summary>
        public int State { get; set; }
        public string Supplier { get; set; } = "";
        public string? Gstin { get; set; }
        public Gstr2bDocDto? Doc { get; set; }
        public Gstr2bBillDto? Bill { get; set; }
        /// <summary>What to see, in words.</summary>
        public string Text { get; set; } = "";
        /// <summary>The supplier's ledger, to enter the purchase.</summary>
        public int? PartyLedgerId { get; set; }
        /// <summary>The decision that made the row what it is; Undo takes it away.</summary>
        public int? DecisionId { get; set; }
        public int DecisionKind { get; set; }
        public string? Reason { get; set; }
        public string? ByName { get; set; }
        public DateTime? DecidedAt { get; set; }
    }

    public class Gstr2bTotalDto : Gstr1FiguresDto
    {
        public int Documents { get; set; }
    }

    public class Gstr2bDto
    {
        public List<Gstr1GstinDto> Gstins { get; set; } = new();
        public string Gstin { get; set; } = "";
        public int LocationId { get; set; }
        public int Ym { get; set; }
        /// <summary>The file of the month; null = not imported.</summary>
        public Gstr2bFileDto? File { get; set; }
        /// <summary>A later month was imported: what is not in the books or the files so far can be told.</summary>
        public bool Later { get; set; }
        public List<Gstr2bRowDto> Rows { get; set; } = new();
        /// <summary>The documents of the month's file (imports of goods are only listed), and the bills of the month.</summary>
        public Gstr2bTotalDto InFile { get; set; } = new();
        public Gstr2bTotalDto InBooks { get; set; } = new();
        public Gstr2bTotalDto Agreed { get; set; } = new();
        public int ToLookAt { get; set; }
        public int OnlyListed { get; set; }
    }

    public class Gstr2bPartDto
    {
        public string Name { get; set; } = "";
        public string Content { get; set; } = "";
    }

    /// <summary>The downloaded file, or its parts when the portal made more than one.</summary>
    public class Gstr2bImportDto
    {
        public string Gstin { get; set; } = "";
        public List<Gstr2bPartDto> Files { get; set; } = new();
    }

    /// <summary>What is in a file, before it is imported.</summary>
    public class Gstr2bPreviewDto
    {
        public string FileName { get; set; } = "";
        public string Gstin { get; set; } = "";
        public string State { get; set; } = "";
        public int Ym { get; set; }
        public DateTime? GeneratedOn { get; set; }
        public int Invoices { get; set; }
        public int CreditNotes { get; set; }
        public int DebitNotes { get; set; }
        public int Imports { get; set; }
        public int Distributed { get; set; }
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
        /// <summary>When this month was imported before.</summary>
        public DateTime? ImportedBefore { get; set; }
        /// <summary>Parts of the file this program does not read.</summary>
        public List<string> NotRead { get; set; } = new();
    }

    public class Gstr2bDecideDto
    {
        public string Gstin { get; set; } = "";
        public int Ym { get; set; }
        /// <summary>1 the same bill, 2 not the same bill, 3 accept, 4 not ours.</summary>
        public int Kind { get; set; }
        public string? DocKey { get; set; }
        public int? VoucherId { get; set; }
        public string? Reason { get; set; }
    }

    public class Gstr2bUndoDto
    {
        public string Gstin { get; set; } = "";
        public int DecisionId { get; set; }
    }

    /// <summary>A bill a document can be matched with by hand.</summary>
    public class Gstr2bChoiceDto
    {
        public int VoucherId { get; set; }
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? Number { get; set; }
        public string? PartyName { get; set; }
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
    }
}
