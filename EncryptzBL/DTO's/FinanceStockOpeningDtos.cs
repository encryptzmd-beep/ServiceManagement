namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Opening Balances › Stock (page 25): ProjectDB/88_Finance_Stock_Openings.sql
    // =========================================================================

    /// <summary>What the grid asks for: the branch (none = all branches, read only), filters and a page.</summary>
    public class StockOpeningQuery
    {
        public int? LocationId { get; set; }
        /// <summary>Null = all groups, 0 = Primary, else the group with its sub-groups.</summary>
        public int? GroupId { get; set; }
        public string? Find { get; set; }
        /// <summary>0 all, 1 with stock, 2 without, 3 batch / serial items.</summary>
        public int Chip { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 200;
    }

    /// <summary>One item of the grid with its opening in the branch. Godown, GodownName and Rate are set only when it has one row.</summary>
    public class StockOpeningItemDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public int? ItemGroupId { get; set; }
        public string? GroupName { get; set; }
        /// <summary>"Air Conditioners › Split units"; null for Primary.</summary>
        public string? GroupPath { get; set; }
        public string UnitSymbol { get; set; } = "";
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackExpiry { get; set; }
        public bool TrackSerial { get; set; }
        public decimal? PurchaseRate { get; set; }
        public bool IsActive { get; set; }
        public decimal Qty { get; set; }
        public decimal Amount { get; set; }
        public int RowsCount { get; set; }
        public int GodownCount { get; set; }
        public int BatchCount { get; set; }
        public int SerialCount { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public decimal? Rate { get; set; }
        /// <summary>Sent back with a save: refused when someone else saved the item in between.</summary>
        public long Version { get; set; }
        public int Total { get; set; }
    }

    public class StockGodownDto
    {
        public int GodownId { get; set; }
        public string Name { get; set; } = "";
        public bool IsDefault { get; set; }
    }

    public class StockOpeningGridDto
    {
        public DateTime? BooksStart { get; set; }
        /// <summary>Finance Settings › Inventory › Multiple godowns; off = everything in the default godown.</summary>
        public bool MultipleGodowns { get; set; }
        public int ItemCount { get; set; }
        public int WithStock { get; set; }
        /// <summary>The value of the items listed (filters applied).</summary>
        public decimal Value { get; set; }
        /// <summary>The value of the whole branch: the Opening Stock ledger.</summary>
        public decimal BranchValue { get; set; }
        /// <summary>The godowns a row can use (active, of the branch, not In transit); empty for all branches.</summary>
        public List<StockGodownDto> Godowns { get; set; } = new();
        public List<StockOpeningItemDto> Rows { get; set; } = new();
    }

    /// <summary>One godown × batch row of an item (the panel), with its serial numbers.</summary>
    public class StockOpeningRowDto
    {
        public int StockOpeningId { get; set; }
        public int GodownId { get; set; }
        public string? GodownName { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? MfgDate { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        public decimal Rate { get; set; }
        public decimal Amount { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    public class StockOpeningSerialDto
    {
        public int StockOpeningId { get; set; }
        public string SerialNo { get; set; } = "";
    }

    /// <summary>The new rows of one item in the branch (none = its opening is removed).</summary>
    public class StockOpeningItemSaveDto
    {
        public int ItemId { get; set; }
        public long Version { get; set; }
        public List<StockOpeningRowDto> Rows { get; set; } = new();
    }

    public class StockOpeningSaveDto
    {
        public int LocationId { get; set; }
        public List<StockOpeningItemSaveDto> Items { get; set; } = new();
    }

    /// <summary>A spare part with stock in the branch and no opening yet (Take from spare parts stock).</summary>
    public class SpareStockDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public decimal Qty { get; set; }
        public decimal? PurchaseRate { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
    }

    /// <summary>An item's openings in one branch (the item form keeps its stock flags and unit fixed).</summary>
    public class ItemStockUseDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = "";
        public decimal Qty { get; set; }
        public decimal Amount { get; set; }
        public int RowsCount { get; set; }
        public int NoExpiry { get; set; }
        public int SerialCount { get; set; }
    }
}
