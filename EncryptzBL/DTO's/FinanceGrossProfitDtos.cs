namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Reports › Gross Profit (page 48, ProjectDB 116): sales without GST, less what the goods cost.</summary>
    public class ProfitFiguresDto
    {
        public decimal Sales { get; set; }
        public decimal Cost { get; set; }
        /// <summary>Only services, notes without goods or items kept without stock: there is no cost.</summary>
        public bool NoCost { get; set; }
        public decimal Profit => Sales - Cost;
        /// <summary>Profit in percent of the sales; null when nothing was sold (or more came back).</summary>
        public decimal? Margin => Sales > 0 ? Math.Round(Profit / Sales * 100, 1, MidpointRounding.AwayFromZero) : null;
    }

    /// <summary>All of the period: the same on every tab. Vouchers whose cost is not known are not in it.</summary>
    public class ProfitTotalsDto : ProfitFiguresDto
    {
        public int Vouchers { get; set; }
        /// <summary>Invoices sold for less than the goods cost, and what was lost on them.</summary>
        public int BelowCount { get; set; }
        public decimal BelowLoss { get; set; }
    }

    public class ProfitInvoiceRowDto : ProfitFiguresDto
    {
        public int VoucherId { get; set; }
        public short VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int? PartyLedgerId { get; set; }
        /// <summary>1 invoice, 2 sales return, 3 credit or debit note without goods.</summary>
        public int Kind { get; set; }
        public string? PartyName { get; set; }
        public string? ProjectName { get; set; }
        public string? SalesmanName { get; set; }
        /// <summary>Goods on it have no cost yet: listed, but in no total.</summary>
        public bool CostUnknown { get; set; }
        /// <summary>The names of its items, for the find box.</summary>
        public string? Items { get; set; }
    }

    public class ProfitItemRowDto : ProfitFiguresDto
    {
        /// <summary>Null = credit and debit notes without goods.</summary>
        public int? ItemId { get; set; }
        public string? Name { get; set; }
        public string? Code { get; set; }
        public int? ItemGroupId { get; set; }
        public string? UnitSymbol { get; set; }
        public int? Decimals { get; set; }
        /// <summary>Sold less returned, base unit.</summary>
        public decimal Qty { get; set; }
    }

    public class ProfitProjectRowDto : ProfitFiguresDto
    {
        /// <summary>Null = no project.</summary>
        public int? FinProjectId { get; set; }
        public string? Name { get; set; }
        public string? CostCentre { get; set; }
        public int Vouchers { get; set; }
        /// <summary>Goods issued to the project less what came back, at cost (page 49, ProjectDB 117). Not part of Cost.</summary>
        public decimal Material { get; set; }
        public decimal AfterMaterial => Profit - Material;
        public decimal? AfterMargin => Sales > 0 ? Math.Round(AfterMaterial / Sales * 100, 1, MidpointRounding.AwayFromZero) : null;
    }

    /// <summary>A line of one voucher (Space opens it).</summary>
    public class ProfitLineDto : ProfitFiguresDto
    {
        public int LineNum { get; set; }
        public int? ItemId { get; set; }
        public string? Name { get; set; }
        public string? UnitSymbol { get; set; }
        public decimal Qty { get; set; }
        /// <summary>0 cost known, 1 no cost (service), 2 not known.</summary>
        public int State { get; set; }
        public bool CostUnknown => State == 2;
    }

    public class ProfitLeftOutDto
    {
        public string? VoucherNo { get; set; }
        public decimal Sales { get; set; }
        public string? Items { get; set; }
        /// <summary>How many vouchers are left out in all (the list has at most five).</summary>
        public int Vouchers { get; set; }
    }

    public class GrossProfitDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public ProfitTotalsDto Totals { get; set; } = new();
        /// <summary>One of the three, by the view asked for.</summary>
        public List<ProfitInvoiceRowDto>? Invoices { get; set; }
        public List<ProfitItemRowDto>? Items { get; set; }
        public List<ProfitProjectRowDto>? Projects { get; set; }
        public List<ProfitLeftOutDto> LeftOut { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
        /// <summary>Items whose cost is still being worked out.</summary>
        public List<string> Updating { get; set; } = new();
    }

    public class GrossProfitQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>invoice (the default), item or project.</summary>
        public string? View { get; set; }
        /// <summary>By invoice: only this item (0 = notes without goods) or project (0 = no project).</summary>
        public int? ItemId { get; set; }
        public int? ProjectId { get; set; }
    }

    /// <summary>A project the Sales Invoice may choose.</summary>
    public class SalesProjectPickDto
    {
        public int FinProjectId { get; set; }
        public string Name { get; set; } = "";
        public string? CostCentre { get; set; }
        public int? CustomerLedgerId { get; set; }
    }
}
