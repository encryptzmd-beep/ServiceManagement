namespace EncryptzBL.DTO_s
{
    /// <summary>What the Serial Tracking page asks for (page 46): a card, the filters, and which part of the list.</summary>
    public class SerialQueryDto
    {
        /// <summary>0 all, 1 in stock, 2 with customers, 3 warranty ends in 30 days, 4 warranty over, 5 other.</summary>
        public int Card { get; set; }
        public int? ItemId { get; set; }
        public int? GodownId { get; set; }
        public string? Find { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    /// <summary>How many pieces are on each card, within the filters.</summary>
    public class SerialCountsDto
    {
        public int Pieces { get; set; }
        public int InStock { get; set; }
        public int WithCustomers { get; set; }
        public int Ending { get; set; }
        public int Ended { get; set; }
        public int Other { get; set; }
    }

    /// <summary>One piece of the branch and where it is now (ProjectDB 114).</summary>
    public class SerialRowDto
    {
        public int ItemId { get; set; }
        public string ItemName { get; set; } = "";
        public string? Code { get; set; }
        public string SerialNo { get; set; } = "";
        /// <summary>1 In stock, 2 With customer, 3 At job worker, 4 Back to supplier, 5 To another branch, 6 Used, 7 Not found, 8 Lost.</summary>
        public int State { get; set; }
        public string? WhereName { get; set; }
        public DateTime? OutDate { get; set; }
        public int? OutVoucherId { get; set; }
        public int? OutTypeId { get; set; }
        public string? OutVoucherNo { get; set; }
        /// <summary>Only while a customer has it; null = no warranty.</summary>
        public int? WarrantyMonths { get; set; }
        /// <summary>The last day of the warranty.</summary>
        public DateTime? WarrantyTill { get; set; }
        public int? DaysLeft { get; set; }
        public DateTime? InDate { get; set; }
        /// <summary>0 = opening stock.</summary>
        public int? InVoucherId { get; set; }
        public int? InTypeId { get; set; }
        public string? InVoucherNo { get; set; }
        public string? InFrom { get; set; }
    }

    public class SerialItemDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
    }

    public class SerialListDto
    {
        public DateTime On { get; set; }
        public SerialCountsDto Counts { get; set; } = new();
        public List<SerialRowDto> Rows { get; set; } = new();
        public List<SerialItemDto> Items { get; set; } = new();
        public List<StockSummaryGodownDto> Godowns { get; set; } = new();
    }

    public class SerialMoveDto
    {
        public long MoveId { get; set; }
        public DateTime MoveDate { get; set; }
        /// <summary>0 = opening stock.</summary>
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public string? PartyName { get; set; }
        public string? GodownName { get; set; }
        /// <summary>1 in, −1 out, 0 moved within the branch.</summary>
        public int Direction { get; set; }
    }

    /// <summary>The customer's phone, the invoice of a delivery note and the bill of a goods received.</summary>
    public class SerialPapersDto
    {
        public string? Phone { get; set; }
        public int? InvoiceId { get; set; }
        public string? InvoiceNo { get; set; }
        public int? BillId { get; set; }
        public string? BillNo { get; set; }
    }

    public class SerialDetailDto
    {
        public DateTime On { get; set; }
        public SerialRowDto Piece { get; set; } = new();
        public SerialPapersDto Papers { get; set; } = new();
        public List<SerialMoveDto> Lines { get; set; } = new();
    }

    /// <summary>The months of warranty of an item, and of its linked product.</summary>
    public class ItemWarrantyRow
    {
        public int? WarrantyMonths { get; set; }
        public int? LinkWarrantyMonths { get; set; }
    }
}
