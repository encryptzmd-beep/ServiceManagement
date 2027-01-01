namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Reports › Sales Register / Purchase Register (page 36, ProjectDB 101). Read only.</summary>
    public class GstRegisterQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The returns (Sales Return / Purchase Return) as minus rows; default on.</summary>
        public bool Returns { get; set; } = true;
        /// <summary>List cancelled documents too (never in the totals).</summary>
        public bool Cancelled { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 200;
    }

    /// <summary>The figures of a month or of the period: saved documents only, returns minus (net).</summary>
    public class GstRegisterTotalsDto
    {
        public int Invoices { get; set; }
        public int Returns { get; set; }
        public int Cancelled { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        public decimal Total { get; set; }
        public decimal Gst => Cgst + Sgst + Igst + Cess;
    }

    public class GstRegisterMonthRow : GstRegisterTotalsDto
    {
        public int Ym { get; set; }
    }

    public class GstRegisterMonthDto : GstRegisterTotalsDto
    {
        /// <summary>yyyymm</summary>
        public int Ym { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
    }

    public class GstRegisterSeriesDto
    {
        public int SeriesId { get; set; }
        public string? Name { get; set; }
    }

    public class GstRegisterMonthsDto
    {
        /// <summary>S sales, P purchase.</summary>
        public string Side { get; set; } = "S";
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public List<GstRegisterMonthDto> Months { get; set; } = new();
        public GstRegisterTotalsDto Totals { get; set; } = new();
        public List<GstRegisterSeriesDto> Series { get; set; } = new();
    }

    public class GstRegisterRowDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public byte Status { get; set; }
        public bool IsReturn { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public string? PlaceOfSupply { get; set; }
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        public bool IsReverseCharge { get; set; }
        /// <summary>A return: the invoices (bills) its lines came from.</summary>
        public string? Against { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        public decimal Total { get; set; }
    }

    public class GstRegisterRowsDto
    {
        public string Side { get; set; } = "S";
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public int AllCount { get; set; }
        public GstRegisterTotalsDto Totals { get; set; } = new();
        public List<GstRegisterRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }
}
