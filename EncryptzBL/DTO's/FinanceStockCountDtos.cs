namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Physical Stock (page 39): ProjectDB/104_Finance_Physical_Stock.sql

    /// <summary>A serial number of a counted line. InBook and not Found: it goes out of stock; Found and not InBook: it comes in.</summary>
    public class StockCountSerialDto
    {
        public string? SerialNo { get; set; }
        public bool InBook { get; set; }
        public bool Found { get; set; }
    }

    /// <summary>One item (and batch) of a count, in the item's base unit.</summary>
    public class StockCountLineDto
    {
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
        /// <summary>What the books had: live while counting, fixed once adjusted. A save sends back what the person saw.</summary>
        public decimal BookQty { get; set; }
        /// <summary>Null = not counted: the line is not changed.</summary>
        public decimal? CountedQty { get; set; }
        /// <summary>Of a shortage: 1 Difference, 2 Wastage, 3 Damaged, 4 Used.</summary>
        public int? Reason { get; set; }
        /// <summary>The cost of one unit on the date; null without View on Finance Stock Value.</summary>
        public decimal? UnitCost { get; set; }
        /// <summary>What the correction was worth, once adjusted; null without View on Finance Stock Value.</summary>
        public decimal? InValue { get; set; }
        public decimal? OutValue { get; set; }
        public List<StockCountSerialDto> Serials { get; set; } = new();
    }

    /// <summary>A count of a godown. Status: 1 Counting (the stock is not touched), 2 Adjusted (voucher type 14), 3 Cancelled.</summary>
    public class StockCountDto
    {
        public int StockCountId { get; set; }
        public DateTime? AsOn { get; set; }
        public int GodownId { get; set; }
        public string? GodownName { get; set; }
        public int? ItemGroupId { get; set; }
        public string? ItemGroupName { get; set; }
        /// <summary>False: the items with stock; true: every goods item.</summary>
        public bool AllItems { get; set; }
        public string? CountedBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; } = 1;
        public int? VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The number typed for a series numbered by hand, on the first Adjust.</summary>
        public string? ManualNo { get; set; }
        public string? CancelReason { get; set; }
        /// <summary>The copy the person has (RowVer); a save on an older copy is refused.</summary>
        public long? Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Lines of an adjusted count whose book stock has changed since: Work out again.</summary>
        public int ChangedItems { get; set; }
        /// <summary>Items of the branch still waiting for their cost.</summary>
        public int Updating { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public bool ShowValue { get; set; }
        public List<StockCountLineDto> Lines { get; set; } = new();
    }

    /// <summary>The lines to count, against the books as they are now.</summary>
    public class StockCountSheetDto
    {
        public int Updating { get; set; }
        public bool ShowValue { get; set; }
        public List<StockCountLineDto> Lines { get; set; } = new();
    }

    public class StockCountSheetQueryDto
    {
        public DateTime? AsOn { get; set; }
        public int GodownId { get; set; }
        public int? ItemGroupId { get; set; }
        public bool AllItems { get; set; }
        /// <summary>The count being changed: its counted lines come along and its own correction is left out of the books.</summary>
        public int? Id { get; set; }
    }

    public class StockCountListQueryDto
    {
        /// <summary>0 All, 1 Counting, 2 Adjusted.</summary>
        public byte Chip { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class StockCountRowDto
    {
        public int StockCountId { get; set; }
        public int? VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime AsOn { get; set; }
        public string? GodownName { get; set; }
        public string? CountedBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; }
        public string? UserName { get; set; }
        public int Lines { get; set; }
        public int Counted { get; set; }
        public int Different { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? ShortValue { get; set; }
        public decimal? ExtraValue { get; set; }
    }

    public class StockCountPageDto
    {
        public int AllCount { get; set; }
        public int CountingCount { get; set; }
        public int AdjustedCount { get; set; }
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        public List<StockCountRowDto> Rows { get; set; } = new();
    }

    public class StockCountSavedDto
    {
        public int StockCountId { get; set; }
        public int? VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public List<string> Warnings { get; set; } = new();
        /// <summary>Not adjusted: the books moved since the person opened the count.</summary>
        public bool BookChanged { get; set; }
    }
}
