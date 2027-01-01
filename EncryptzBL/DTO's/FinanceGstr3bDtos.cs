namespace EncryptzBL.DTO_s
{
    /// <summary>An inward document as read (ProjectDB 120): one row for each kind of item, taxability and way the tax was taken.</summary>
    public class Gstr3bInwardRow : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>1 purchase, 2 purchase return, 3 goods received from another branch.</summary>
        public int Kind { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyRefNo { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public int? RegType { get; set; }
        public string? StateCode { get; set; }
        /// <summary>1 goods, 2 service.</summary>
        public int ItemKind { get; set; }
        public int Taxability { get; set; } = 1;
        /// <summary>1 inputs, 2 capital goods, 3 not allowed.</summary>
        public int ItcType { get; set; } = 1;
        public bool IsReverseCharge { get; set; }
    }

    /// <summary>A journal (or a note without items) on a GST ledger: not in the return.</summary>
    public class Gstr3bJournalRow
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string LedgerName { get; set; } = "";
        public decimal Amount { get; set; }
    }

    public class Gstr3bTaxDto
    {
        public decimal Igst { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Cess { get; set; }
    }

    /// <summary>An amount of the month the books do not hold.</summary>
    public class Gstr3bAmountDto : Gstr3bTaxDto
    {
        /// <summary>1 import of goods, 2 ISD, 3 taken back for good, 4 taken back for now, 5 taken again, 6 credit from the month before, 7 interest, 8 late fee.</summary>
        public int Kind { get; set; }
    }

    public class Gstr3bAmountsDto
    {
        public string? Gstin { get; set; }
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        public List<Gstr3bAmountDto> Amounts { get; set; } = new();
    }

    /// <summary>A line of the return.</summary>
    public class Gstr3bLineDto : Gstr1FiguresDto
    {
        public string Id { get; set; } = "";
        public string Table { get; set; } = "";
        public string Group { get; set; } = "";
        public string Name { get; set; } = "";
        /// <summary>The line has a taxable value; it has the taxes.</summary>
        public bool HasValue { get; set; }
        public bool HasTax { get; set; }
        /// <summary>An amount typed for the month is in it.</summary>
        public bool Typed { get; set; }
        public bool IsTotal { get; set; }
        public int Documents { get; set; }
    }

    public class Gstr3bDocDto : Gstr1DocDto
    {
        public string? PartyRefNo { get; set; }
    }

    public class Gstr3bDocsDto
    {
        public Gstr3bLineDto Line { get; set; } = new();
        public List<Gstr3bDocDto> Rows { get; set; } = new();
        public int Count { get; set; }
        public Gstr1FiguresDto Total { get; set; } = new();
    }

    /// <summary>How a tax is paid: IGST, CGST, SGST or Cess.</summary>
    public class Gstr3bPayDto
    {
        public string Tax { get; set; } = "";
        public decimal OnSales { get; set; }
        public decimal ReverseCharge { get; set; }
        public decimal ByIgst { get; set; }
        public decimal ByCgst { get; set; }
        public decimal BySgst { get; set; }
        public decimal ByCess { get; set; }
        public decimal Interest { get; set; }
        public decimal LateFee { get; set; }
        public decimal Cash { get; set; }
        /// <summary>The credit of this tax: from the month before, of this month, used, left.</summary>
        public decimal Before { get; set; }
        public decimal OfMonth { get; set; }
        public decimal Used { get; set; }
        public decimal Left { get; set; }
    }

    public class Gstr3bDto
    {
        public List<Gstr1GstinDto> Gstins { get; set; } = new();
        public string Gstin { get; set; } = "";
        public int LocationId { get; set; }
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public List<Gstr3bLineDto> Lines { get; set; } = new();
        public List<Gstr3bPayDto> Pay { get; set; } = new();
        public List<Gstr3bAmountDto> Amounts { get; set; } = new();
        public List<Gstr1CheckDto> Checks { get; set; } = new();
        /// <summary>Purchases without tax from suppliers without a GSTIN: in no table of the return.</summary>
        public decimal OutsidePurchases { get; set; }
    }
}
