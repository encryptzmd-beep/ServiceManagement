namespace EncryptzBL.DTO_s
{
    /// <summary>One stock line written by a source (a voucher line, or an opening row): quantities and rate in the base unit.</summary>
    public class StockMoveInput
    {
        /// <summary>The source's own line number.</summary>
        public int LineNo { get; set; }
        public int LocationId { get; set; }
        public int GodownId { get; set; }
        public int ItemId { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public DateTime Date { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
        /// <summary>Per base unit, for a line coming in; an out takes its cost from the costing.</summary>
        public decimal? Rate { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    /// <summary>Stock of an item in one godown and batch (fin.sp_Stock_OnHand).</summary>
    public class StockOnHandDto
    {
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int GodownId { get; set; }
        public string GodownName { get; set; } = "";
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
    }

    /// <summary>A serial number in stock.</summary>
    public class StockSerialDto
    {
        public string SerialNo { get; set; } = "";
        public int GodownId { get; set; }
        public string GodownName { get; set; } = "";
        public int LocationId { get; set; }
    }

    /// <summary>The stock of an item: by godown and batch, its serial numbers in stock, the total.</summary>
    public class StockItemDto
    {
        public int ItemId { get; set; }
        public decimal Total { get; set; }
        public List<StockOnHandDto> Rows { get; set; } = new();
        public List<StockSerialDto> Serials { get; set; } = new();
        /// <summary>The reorder level of the caller's branch (page 47); null = the level on the item.</summary>
        public decimal? BranchLevel { get; set; }
    }
}
