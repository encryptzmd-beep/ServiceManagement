namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Items (page 23): ProjectDB/86_Finance_Items.sql
    // =========================================================================

    /// <summary>The list asked for. Kind 1 goods, 2 services; Source P products, S spare parts, F Finance only; GroupId 0 = Primary.</summary>
    public class ItemListQuery
    {
        public int? Kind { get; set; }
        public string? Source { get; set; }
        public int? GroupId { get; set; }
        public string? Find { get; set; }
        public bool ShowInactive { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class ItemListRowDto
    {
        public int ItemId { get; set; }
        public int Kind { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public string? Barcode { get; set; }
        public int? ItemGroupId { get; set; }
        public string? GroupName { get; set; }
        public int BaseUnitId { get; set; }
        public string UnitSymbol { get; set; } = "";
        public string? HsnCode { get; set; }
        public int Taxability { get; set; } = 1;
        public decimal? SalesRate { get; set; }
        public decimal? Mrp { get; set; }
        public int? ProductMasterId { get; set; }
        public int? SparePartId { get; set; }
        public bool IsActive { get; set; }
        public int Total { get; set; }
        /// <summary>Opening stock of all branches (null = none; stock moves come with the vouchers).</summary>
        public decimal? StockQty { get; set; }
        /// <summary>GST today from the tenant's HSN list ("18%", "5% / 18%", "Exempt", "" when no rate).</summary>
        public string GstText { get; set; } = "";
        /// <summary>The rate chosen on the item (codes with more than one rate).</summary>
        public decimal? GstRateChoice { get; set; }
        /// <summary>The HSN has more than one rate today.</summary>
        public bool GstMulti { get; set; }
    }

    public class ItemCountsDto
    {
        public int AllCount { get; set; }
        public int Goods { get; set; }
        public int Services { get; set; }
        public int FromProducts { get; set; }
        public int FromSpareParts { get; set; }
        public int FinanceOnly { get; set; }
    }

    public class ItemListDto
    {
        public ItemCountsDto Counts { get; set; } = new();
        public List<ItemListRowDto> Rows { get; set; } = new();
        public int Total { get; set; }
    }

    /// <summary>Another unit of an item: 1 of it = Factor x the base unit.</summary>
    public class ItemUnitDto
    {
        public int ItemUnitId { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public decimal Factor { get; set; }
        public bool IsPurchaseDefault { get; set; }
        public bool IsSalesDefault { get; set; }
    }

    /// <summary>One item, as saved and as shown in the side panel.</summary>
    public class ItemDto
    {
        public int ItemId { get; set; }
        /// <summary>1 Goods, 2 Service.</summary>
        public int Kind { get; set; } = 1;
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public string? Barcode { get; set; }
        /// <summary>Null = Primary (no group).</summary>
        public int? ItemGroupId { get; set; }
        public string? GroupName { get; set; }
        public string? Description { get; set; }
        public int BaseUnitId { get; set; }
        public string? UnitSymbol { get; set; }
        /// <summary>Null = the base unit.</summary>
        public int? ReportUnitId { get; set; }
        public string? HsnCode { get; set; }
        /// <summary>1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST.</summary>
        public int Taxability { get; set; } = 1;
        /// <summary>1 Inputs, 2 Capital goods, 3 Ineligible.</summary>
        public int ItcType { get; set; } = 1;
        public bool MaintainStock { get; set; } = true;
        /// <summary>Null = the tenant setting; 1 Average, 2 FIFO.</summary>
        public int? Costing { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackExpiry { get; set; }
        public bool TrackSerial { get; set; }
        /// <summary>Months of warranty from the day of the sale (ProjectDB 114), for items with serial numbers; null = the linked product's, 0 = none.</summary>
        public int? WarrantyMonths { get; set; }
        /// <summary>The months on the linked product (read only).</summary>
        public int? LinkWarrantyMonths { get; set; }
        /// <summary>Null = the tenant setting; 1 Allow, 2 Warn, 3 Block.</summary>
        public int? NegativeStock { get; set; }
        public decimal? ReorderLevel { get; set; }
        public decimal? MinOrderQty { get; set; }
        public decimal? PurchaseRate { get; set; }
        public decimal? SalesRate { get; set; }
        public decimal? Mrp { get; set; }
        public bool RatesIncludeGst { get; set; }
        /// <summary>The GST rate chosen for this item when its HSN has more than one rate (ProjectDB 89); null = none.</summary>
        public decimal? GstRateChoice { get; set; }
        public int? ProductMasterId { get; set; }
        public int? SparePartId { get; set; }
        /// <summary>The product / spare part's name and code (side card "Linked to").</summary>
        public string? LinkName { get; set; }
        public string? LinkCode { get; set; }
        public bool IsActive { get; set; } = true;
        public long? Version { get; set; }
        public List<ItemUnitDto> Units { get; set; } = new();
    }

    /// <summary>The side panel: the item, today's GST from the HSN list, and the tenant's stock settings.</summary>
    /// <summary>One rate of an HSN today, to choose on the item.</summary>
    public class ItemGstOptionDto
    {
        public decimal Rate { get; set; }
        /// <summary>"as described in 9/2025-CT(R) Sch II S.No 387" (or the note).</summary>
        public string Text { get; set; } = "";
        public bool IsVerified { get; set; }
    }

    public class ItemDetailDto
    {
        public ItemDto Item { get; set; } = new();
        public string GstText { get; set; } = "";
        public string? HsnDescription { get; set; }
        /// <summary>A rate change coming on a later date ("12% from 01-04-2027"), or null.</summary>
        public string? GstComing { get; set; }
        /// <summary>The opening stock per branch (page 25); empty when none.</summary>
        public List<ItemStockUseDto> Stock { get; set; } = new();
        /// <summary>The rates of the HSN today when it has more than one (the item chooses one); empty otherwise.</summary>
        public List<ItemGstOptionDto> GstOptions { get; set; } = new();
    }

    public class ItemGroupDto
    {
        public int ItemGroupId { get; set; }
        public int? ParentId { get; set; }
        public string? ParentName { get; set; }
        public string Name { get; set; } = "";
        public bool IsActive { get; set; } = true;
        public int ItemCount { get; set; }
        public long? Version { get; set; }
    }

    /// <summary>What the page needs once: groups, units and the stock settings.</summary>
    public class ItemPageDto
    {
        public List<ItemGroupDto> Groups { get; set; } = new();
        public List<ItemUnitOptionDto> Units { get; set; } = new();
        /// <summary>Stock.Costing: Average / FIFO.</summary>
        public string Costing { get; set; } = "Average";
        /// <summary>Stock.Negative: Allow / Warn / Block.</summary>
        public string Negative { get; set; } = "Warn";
        /// <summary>Stock.TrackingAllowed: batch, expiry and serial shown.</summary>
        public bool TrackingAllowed { get; set; } = true;
        /// <summary>The HSN list in use: Standard / Own.</summary>
        public string HsnMode { get; set; } = "Standard";
    }

    public class ItemUnitOptionDto
    {
        public int UnitId { get; set; }
        public string Symbol { get; set; } = "";
        public string Name { get; set; } = "";
        public string? UqcCode { get; set; }
        public int Decimals { get; set; }
        public bool IsActive { get; set; } = true;
    }

    /// <summary>Finance Settings › Inventory › Items from products and spare parts.</summary>
    public class ItemErpSummaryDto
    {
        public int Products { get; set; }
        public int SpareParts { get; set; }
        public int Linked { get; set; }
        public int Waiting { get; set; }
        public bool FromErpDone { get; set; }
    }

    public class ItemFromErpResultDto
    {
        public int Made { get; set; }
        public ItemErpSummaryDto Summary { get; set; } = new();
    }

    /// <summary>The Finance tab of a product / spare part.</summary>
    public class ItemLinkDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public string? GroupName { get; set; }
        public string UnitSymbol { get; set; } = "";
        public string? HsnCode { get; set; }
        public int Taxability { get; set; } = 1;
        public bool IsActive { get; set; }
        public string GstText { get; set; } = "";
    }
}
