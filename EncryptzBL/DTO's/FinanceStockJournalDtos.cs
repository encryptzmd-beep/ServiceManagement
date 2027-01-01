namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Stock Journal (page 41): ProjectDB/106_Finance_Stock_Journal.sql

    /// <summary>One item (and batch) that is used or made, in the item's base unit.</summary>
    public class StockJournalLineDto
    {
        /// <summary>1 used, 2 made (only when read).</summary>
        public int Side { get; set; }
        public int? LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        /// <summary>A made item: the cost of one as typed; null = worked out from what was used.</summary>
        public decimal? TypedRate { get; set; }
        /// <summary>Null without View on Finance Stock Value, as TypedRate is.</summary>
        public decimal? UnitCost { get; set; }
        public decimal? Value { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    /// <summary>A cost added to the made goods: labour, freight, power. It is not posted.</summary>
    public class StockJournalExtraDto
    {
        public string? Name { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>Goods used and goods made from them. Status: 1 Saved, 3 Cancelled.</summary>
    public class StockJournalDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The number typed for a series numbered by hand, on the first save.</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        /// <summary>The used goods leave it; 0 = nothing used.</summary>
        public int FromGodownId { get; set; }
        public string? FromGodown { get; set; }
        /// <summary>The made goods go into it; 0 = nothing made.</summary>
        public int ToGodownId { get; set; }
        public string? ToGodown { get; set; }
        /// <summary>When nothing is made: 1 Own use, 2 Wastage, 3 Free sample, 4 Other.</summary>
        public int? Purpose { get; set; }
        public string? DoneBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        /// <summary>The copy the person has; a save on an older copy is refused.</summary>
        public int? Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Items of the branch still waiting for their cost.</summary>
        public int Updating { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public bool ShowValue { get; set; }
        /// <summary>Filled from the BOM of this item by someone who may not see costs: its by-product and extra costs are taken from the BOM on the save.</summary>
        public int? BomItemId { get; set; }
        public List<StockJournalLineDto> Used { get; set; } = new();
        public List<StockJournalLineDto> Made { get; set; } = new();
        public List<StockJournalExtraDto> Extras { get; set; } = new();
    }

    /// <summary>An item that can be made.</summary>
    public class StockJournalItemDto
    {
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
    }

    public class StockJournalListQueryDto
    {
        /// <summary>1 made, 2 used only, 3 made only (nothing used); null = all.</summary>
        public int? Kind { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class StockJournalRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int Kind { get; set; }
        public int? Purpose { get; set; }
        public string? DoneBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; }
        public string? UserName { get; set; }
        public int UsedLines { get; set; }
        public string? UsedItem { get; set; }
        public int MadeLines { get; set; }
        public string? MadeItem { get; set; }
        /// <summary>What was made is worth, or what was used when nothing was made. Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
    }

    public class StockJournalPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        public List<StockJournalRowDto> Rows { get; set; } = new();
    }
}
