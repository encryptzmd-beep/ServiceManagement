namespace EncryptzBL.DTO_s
{
    // Finance › Masters › BOM (page 42): ProjectDB/107_Finance_Bom.sql

    /// <summary>A component, or a by-product, for the quantity of the BOM.</summary>
    public class BomLineDto
    {
        /// <summary>1 component, 2 by-product (only when read).</summary>
        public int Side { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public decimal Qty { get; set; }
        /// <summary>A component: what is wasted while making, in %, added to Qty.</summary>
        public decimal LossPct { get; set; }
        /// <summary>A component: today's stock cost of one. A by-product: the cost of one as typed. Null without View on Finance Stock Value.</summary>
        public decimal? UnitCost { get; set; }
        /// <summary>The component is itself made from an active BOM.</summary>
        public bool HasBom { get; set; }
    }

    public class BomExtraDto
    {
        public string? Name { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>What an item is made of.</summary>
    public class BomDto
    {
        public int BomId { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        /// <summary>The item made is active goods kept in stock.</summary>
        public bool ItemUsable { get; set; }
        /// <summary>The quantities are for this many of the item made.</summary>
        public decimal Qty { get; set; }
        public string? Note { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>The copy the person has; a save on an older copy is refused.</summary>
        public long? Version { get; set; }
        public DateTime? ChangedAt { get; set; }
        public string? ChangedBy { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public bool ShowValue { get; set; }
        public List<BomLineDto> Components { get; set; } = new();
        public List<BomLineDto> ByProducts { get; set; } = new();
        public List<BomExtraDto> Extras { get; set; } = new();
    }

    /// <summary>An item to choose. Refuse: 0 fine, 1 not goods kept in stock, 2 inactive.</summary>
    public class BomItemDto
    {
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public int? BomId { get; set; }
        public int Refuse { get; set; }
    }

    public class BomListQueryDto
    {
        public bool ShowInactive { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class BomRowDto
    {
        public int BomId { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public decimal Qty { get; set; }
        public string? Note { get; set; }
        public bool IsActive { get; set; }
        public int Components { get; set; }
        public int ByProducts { get; set; }
        public string? ByProduct { get; set; }
        /// <summary>With today's stock cost of the branch. Null without View on Finance Stock Value.</summary>
        public decimal? CostOfOne { get; set; }
        public DateTime? ChangedAt { get; set; }
        public string? ChangedBy { get; set; }
    }

    public class BomPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        public List<BomRowDto> Rows { get; set; } = new();
    }

    public class BomCostDto
    {
        public int ItemId { get; set; }
        public decimal? UnitCost { get; set; }
    }

    public class BomActiveDto
    {
        public bool IsActive { get; set; }
        public long? Version { get; set; }
    }
}
