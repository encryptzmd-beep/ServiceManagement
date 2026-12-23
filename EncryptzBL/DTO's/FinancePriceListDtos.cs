namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Item Groups and Price Lists (page 24): ProjectDB/87_Finance_Item_Groups_Price_Lists.sql
    // =========================================================================

    /// <summary>A row of the group tree. CategoryLevel: 0 Finance only, 1 a product category, 2 a sub-category.</summary>
    public class ItemGroupTreeRowDto
    {
        public int ItemGroupId { get; set; }
        public int? ParentId { get; set; }
        public string? ParentName { get; set; }
        public string Name { get; set; } = "";
        public bool IsActive { get; set; }
        public int ItemCount { get; set; }
        public int TotalCount { get; set; }
        public int CategoryLevel { get; set; }
        public long? Version { get; set; }
    }

    public class ItemGroupTreeDto
    {
        public List<ItemGroupTreeRowDto> Groups { get; set; } = new();
        /// <summary>Active items with no group.</summary>
        public int PrimaryCount { get; set; }
    }

    public class PriceListDto
    {
        public int PriceListId { get; set; }
        public string Name { get; set; } = "";
        /// <summary>Null = all branches.</summary>
        public int? LocationId { get; set; }
        public string? LocationName { get; set; }
        public bool RatesIncludeGst { get; set; }
        public bool IsDefault { get; set; }
        public bool IsActive { get; set; } = true;
        public int RateCount { get; set; }
        public int PartyCount { get; set; }
        public long? Version { get; set; }
    }

    public class PriceListBranchDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = "";
    }

    /// <summary>What the Price Lists page needs once.</summary>
    public class PriceListPageDto
    {
        public List<PriceListDto> Lists { get; set; } = new();
        public List<PriceListBranchDto> Branches { get; set; } = new();
        public List<ItemGroupDto> Groups { get; set; } = new();
    }

    /// <summary>GroupId: null all, 0 Primary, else the group with its sub-groups.</summary>
    public class PriceRateQuery
    {
        public DateTime? AsOn { get; set; }
        public int? GroupId { get; set; }
        public string? Find { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 200;
        /// <summary>Only items with a list rate or a slab on the date.</summary>
        public bool WithRate { get; set; }
    }

    public class PriceSlabDto
    {
        public decimal FromQty { get; set; }
        public decimal? Rate { get; set; }
        public decimal? DiscountPct { get; set; }
    }

    /// <summary>A grid row: the item and its list rate as on the date (FromQty 0), with its slabs.</summary>
    public class PriceRateRowDto
    {
        public int ItemId { get; set; }
        public string? Code { get; set; }
        public string Name { get; set; } = "";
        public int Kind { get; set; }
        public string? GroupName { get; set; }
        public string? UnitSymbol { get; set; }
        public decimal? SalesRate { get; set; }
        public decimal? Rate { get; set; }
        public decimal? DiscountPct { get; set; }
        public DateTime? FromDate { get; set; }
        public string? Slabs { get; set; }
        public List<PriceSlabDto> SlabList { get; set; } = new();
        public int Total { get; set; }
    }

    public class PriceRateGridDto
    {
        public List<PriceRateRowDto> Rows { get; set; } = new();
        public int Total { get; set; }
    }

    /// <summary>A rate to save: Rate null = back to the item's rate from the date. FromQty 0 = any quantity.</summary>
    public class PriceRateSaveRowDto
    {
        public int ItemId { get; set; }
        public decimal FromQty { get; set; }
        public decimal? Rate { get; set; }
        public decimal? DiscountPct { get; set; }
    }

    public class PriceRateSaveDto
    {
        public DateTime? FromDate { get; set; }
        public List<PriceRateSaveRowDto> Rows { get; set; } = new();
    }

    /// <summary>Fill rates: from the item's sales rate (SourceListId null) or another list, ± Percent, rounded to Round (0 none, 1, 5, 10).</summary>
    public class PriceFillDto
    {
        public DateTime? AsOn { get; set; }
        public int? SourceListId { get; set; }
        public decimal Percent { get; set; }
        public int Round { get; set; }
        public int? GroupId { get; set; }
        public string? Find { get; set; }
        /// <summary>Only items without a list rate yet.</summary>
        public bool OnlyEmpty { get; set; }
    }

    /// <summary>A suggested rate (Fill rates); nothing is saved until the grid is saved.</summary>
    public class PriceFillRowDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public decimal? OldRate { get; set; }
        public decimal NewRate { get; set; }
    }

    public class PriceImportRowDto
    {
        public int Line { get; set; }
        public string? Code { get; set; }
        public decimal? Rate { get; set; }
        public decimal? DiscountPct { get; set; }
        public decimal? FromQty { get; set; }
        // filled by the check
        public int? ItemId { get; set; }
        public string? Name { get; set; }
        public decimal? OldRate { get; set; }
        public bool Ready { get; set; }
        public string? Problem { get; set; }
    }

    public class PriceImportDto
    {
        public DateTime? AsOn { get; set; }
        public List<PriceImportRowDto> Rows { get; set; } = new();
    }

    /// <summary>The rate a voucher takes: Source Party, Default or Item.</summary>
    public class PriceForDto
    {
        public int? PriceListId { get; set; }
        public string Source { get; set; } = "Item";
        public decimal? Rate { get; set; }
        public decimal? DiscountPct { get; set; }
        public decimal FromQty { get; set; }
        public DateTime? FromDate { get; set; }
        public decimal? NetRate { get; set; }
    }
}
