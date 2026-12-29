namespace EncryptzBL.DTO_s
{
    // Finance › Vouchers › Delivery Note (page 34): ProjectDB/99_Finance_Delivery_Note.sql, MainDB/120_Finance_Delivery_Note_Menu.sql

    /// <summary>One line of a delivery note (fin.VoucherItem): goods only, rate and value without GST.</summary>
    public class DeliveryNoteItemDto : GrvItemDto
    {
        /// <summary>The rate includes GST (null on DCs saved before ProjectDB 109: without GST).</summary>
        public bool? RateIncludesGst { get; set; }
        public byte ItemKind { get; set; } = 1;
        public string? HsnCode { get; set; }
        /// <summary>Taken by invoices made from this line (in the line's unit).</summary>
        public decimal Invoiced { get; set; }
    }

    /// <summary>A new DC: series and next number, and whether it will take the stock out (Stock reduces on = Despatch).</summary>
    public class DeliveryNoteNewDto : VoucherNewDto
    {
        public bool StockOut { get; set; }
    }

    /// <summary>A delivery note (voucher type 11, ProjectDB 99).</summary>
    public class DeliveryNoteDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int VoucherTypeId { get; set; } = 11;
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? VoucherNo { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        /// <summary>The vehicle number.</summary>
        public string? Reference { get; set; }
        /// <summary>The transporter / LR number.</summary>
        public string? TransportRef { get; set; }
        public string? Narration { get; set; }
        /// <summary>The value of the lines (no GST).</summary>
        public decimal Amount { get; set; }
        /// <summary>1 saved, 3 cancelled.</summary>
        public byte Status { get; set; }
        public long? Version { get; set; }
        public string? CancelReason { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        public string? PartyAddress { get; set; }
        public string? PartyPin { get; set; }
        /// <summary>The customer's order number and date.</summary>
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        /// <summary>Despatch from.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public int? SalesmanId { get; set; }
        public string? SalesmanName { get; set; }
        public int? ShipToAddressId { get; set; }
        public string? ShipTo { get; set; }
        /// <summary>Read: the DC took the stock out (Stock reduces on Despatch on the day); false = a challan only.</summary>
        public bool StockOut { get; set; }
        public string? CreatedByName { get; set; }
        /// <summary>1 Not invoiced, 3 Cancelled, 5 Invoiced, 6 Part invoiced.</summary>
        public byte State { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public List<DeliveryNoteItemDto> Items { get; set; } = new();
        /// <summary>The invoices made from it.</summary>
        public List<DeliveryNoteInvoiceDto> Invoices { get; set; } = new();
    }

    public class DeliveryNoteInvoiceDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
    }

    public class DeliveryNoteRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public byte Status { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyRefNo { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public bool StockOut { get; set; }
        public byte State { get; set; }
        public decimal Qty { get; set; }
    }

    public class DeliveryNoteCountsDto
    {
        public int NotInvoicedCount { get; set; }
        public int PartCount { get; set; }
        public int InvoicedCount { get; set; }
        public int AllCount { get; set; }
    }

    public class DeliveryNotePageDto
    {
        public DeliveryNoteCountsDto Counts { get; set; } = new();
        public List<DeliveryNoteRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    /// <summary>The list: Chip 0 Not invoiced, 1 Part invoiced, 2 Invoiced, 3 All.</summary>
    public class DeliveryNoteListQueryDto
    {
        public byte Chip { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class DeliveryNoteSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public bool StockOut { get; set; }
        /// <summary>Not refusals: negative stock, the customer's order already on another DC.</summary>
        public List<string> Warnings { get; set; } = new();
    }

    /// <summary>A DC line an invoice can pick (Sales Invoice Alt+O): what is left on it and its serial numbers not invoiced yet.</summary>
    public class DcOpenLineDto
    {
        public int VoucherItemId { get; set; }
        public int SourceId { get; set; }
        public string? SourceNo { get; set; }
        public DateTime SourceDate { get; set; }
        public bool StockOut { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public byte ItemKind { get; set; } = 1;
        public string? HsnCode { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public bool MaintainStock { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public decimal Qty { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public byte Decimals { get; set; }
        public decimal Factor { get; set; } = 1;
        public decimal Rate { get; set; }
        public bool? RateIncludesGst { get; set; }
        public decimal DiscountPct { get; set; }
        public string? BatchNo { get; set; }
        public decimal OpenQty { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    internal sealed class DcSerialRow
    {
        public int VoucherItemId { get; set; }
        public string? SerialNo { get; set; }
    }

    internal sealed class DcPendingRow
    {
        public int Count { get; set; }
        public decimal Value { get; set; }
    }

    /// <summary>The DCs of a customer not fully invoiced (the customer card).</summary>
    public class DcPendingDto
    {
        public int Count { get; set; }
        public decimal Value { get; set; }
    }
}
