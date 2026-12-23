namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance GST engine (F3.5): EncryptzBL/Common/Finance/GstEngine.cs, ProjectDB/89_Finance_Gst_Engine.sql,
    // MainDB/113_Hsn_Rates_On.sql. Used by the item vouchers (Purchase, Sales, notes with items).
    // =========================================================================

    /// <summary>The GST registration of the branch (dbo.Locations): 1 Regular, 2 Composition, 3 Unregistered.</summary>
    public class GstBranchInfo
    {
        public int LocationId { get; set; }
        public string? Name { get; set; }
        public string? Gstin { get; set; }
        public byte? RegType { get; set; }
        public string? StateCode { get; set; }
    }

    /// <summary>The party ledger: 1 Regular, 2 Composition, 3 Unregistered, 4 Consumer, 5 SEZ.</summary>
    public class GstPartyInfo
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? Gstin { get; set; }
        public byte? RegType { get; set; }
        public string? StateCode { get; set; }
    }

    /// <summary>What the engine needs of an item (fin.Item).</summary>
    public class GstItemInfo
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        /// <summary>1 Goods, 2 Service.</summary>
        public byte Kind { get; set; } = 1;
        public string? HsnCode { get; set; }
        /// <summary>1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST.</summary>
        public byte Taxability { get; set; } = 1;
        /// <summary>1 Inputs, 2 Capital goods, 3 Ineligible.</summary>
        public byte ItcType { get; set; } = 1;
        public bool RatesIncludeGst { get; set; }
        /// <summary>The rate chosen on the item when its HSN has more than one rate (null = none chosen).</summary>
        public decimal? GstRateChoice { get; set; }
    }

    /// <summary>One item line of a voucher as typed.</summary>
    public class GstLineInput
    {
        /// <summary>The caller's own key for the line (returned as given).</summary>
        public string? Key { get; set; }
        public int ItemId { get; set; }
        public decimal Qty { get; set; }
        public decimal Rate { get; set; }
        public decimal? DiscountPercent { get; set; }
        /// <summary>A discount amount; wins over the percent.</summary>
        public decimal? Discount { get; set; }
        /// <summary>Null = the item's own setting.</summary>
        public bool? RatesIncludeGst { get; set; }
        /// <summary>This line is under reverse charge (the whole voucher can be too).</summary>
        public bool ReverseCharge { get; set; }
        /// <summary>The rate chosen on the line when the HSN has more than one rate on the date (wins over the item's).</summary>
        public decimal? GstRateChoice { get; set; }
    }

    /// <summary>POST api/finance/gst/preview: the tax of the lines of a voucher, nothing saved.</summary>
    public class GstPreviewDto
    {
        public int LocationId { get; set; }
        public int? PartyLedgerId { get; set; }
        public DateTime Date { get; set; }
        /// <summary>1 outward (sales side), 2 inward (purchase side).</summary>
        public byte Side { get; set; } = 1;
        /// <summary>A two-digit state code; empty = worked out.</summary>
        public string? PlaceOfSupply { get; set; }
        public bool ReverseCharge { get; set; }
        public List<GstLineInput> Lines { get; set; } = new();
    }

    public class GstLineResult
    {
        public string? Key { get; set; }
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? HsnCode { get; set; }
        public decimal Qty { get; set; }
        /// <summary>Qty × rate before the discount.</summary>
        public decimal Gross { get; set; }
        public decimal Discount { get; set; }
        public decimal Taxable { get; set; }
        public decimal GstRate { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal CessPercent { get; set; }
        public decimal CessPerUnit { get; set; }
        public decimal Cess { get; set; }
        /// <summary>The supplier charges this tax on the invoice (false: no tax, or reverse charge).</summary>
        public bool Charged { get; set; }
        /// <summary>Tax payable by the receiver under reverse charge.</summary>
        public bool ReverseCharge { get; set; }
        /// <summary>Inward only: the tax can be taken as input tax credit.</summary>
        public bool ItcEligible { get; set; }
        /// <summary>Taxable value plus the tax charged on the invoice.</summary>
        public decimal Total { get; set; }
        public bool RateNotVerified { get; set; }
        /// <summary>"Exempt", "Nil rated", "Non-GST", "No tax: composition supplier" …</summary>
        public string? Note { get; set; }
    }

    /// <summary>One row of the HSN summary (GSTR-1 table 12; written to fin.VoucherGst).</summary>
    public class GstHsnRow
    {
        public string HsnCode { get; set; } = "";
        public decimal GstRate { get; set; }
        public decimal CessPercent { get; set; }
        public decimal Qty { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        public bool ReverseCharge { get; set; }
    }

    public class GstResultDto
    {
        public string? SupplierState { get; set; }
        public string? PlaceOfSupply { get; set; }
        public bool InterState { get; set; }
        /// <summary>"CGST + SGST", "IGST" or "No GST".</summary>
        public string TaxMode { get; set; } = "No GST";
        /// <summary>Outward: 1 Tax invoice, 2 Bill of supply. Inward: 0.</summary>
        public byte DocKind { get; set; }
        public bool ReverseCharge { get; set; }
        public List<GstLineResult> Lines { get; set; } = new();
        public List<GstHsnRow> Hsn { get; set; } = new();
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        /// <summary>The tax charged on the invoice.</summary>
        public decimal Tax { get; set; }
        /// <summary>Tax under reverse charge (not in the invoice total).</summary>
        public decimal ReverseChargeTax { get; set; }
        /// <summary>Taxable + tax charged, before rounding.</summary>
        public decimal Gross { get; set; }
        public decimal RoundOff { get; set; }
        public decimal Total { get; set; }
        /// <summary>Shown, the voucher can still be saved (rate not verified …).</summary>
        public List<string> Warnings { get; set; } = new();
        /// <summary>The voucher cannot be saved until these are fixed.</summary>
        public List<string> Problems { get; set; } = new();
    }
}
