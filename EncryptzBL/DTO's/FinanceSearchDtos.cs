namespace EncryptzBL.DTO_s
{
    // Finance › Search everything (Ctrl+K, page 61). Total: how many there are in all, the same on every row.

    public class SearchLedgerDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public string? Alias { get; set; }
        public string? GSTIN { get; set; }
        public string? Mobile { get; set; }
        public bool IsActive { get; set; }
        /// <summary>Of the branch, today: + Dr, - Cr. NULL without View on the Ledger report.</summary>
        public decimal? Balance { get; set; }
        public int Total { get; set; }
    }

    public class SearchItemDto
    {
        public int ItemId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public string? Code { get; set; }
        public string? Barcode { get; set; }
        public bool IsActive { get; set; }
        public string? Unit { get; set; }
        /// <summary>In the branch, today. NULL without View on the Stock Summary, and for an item without stock.</summary>
        public decimal? Stock { get; set; }
        public int Total { get; set; }
    }

    public class SearchSerialDto
    {
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? SerialNo { get; set; }
        /// <summary>1 in stock, 2 with the customer, 3 at a job worker, 0 gone.</summary>
        public int State { get; set; }
        public string? WhereName { get; set; }
        public int Total { get; set; }
    }

    public class SearchVoucherDto
    {
        /// <summary>Found by the amount typed; else by number, party, bill, reference or cheque.</summary>
        public bool ByAmount { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? TypeName { get; set; }
        public bool WithItems { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public int Status { get; set; }
        public string? Name { get; set; }
        public string? PartyRefNo { get; set; }
        public string? Reference { get; set; }
        /// <summary>Only when the cheque number has the words typed.</summary>
        public string? ChequeNo { get; set; }
        public int Total { get; set; }
    }

    public class SearchDto
    {
        /// <summary>The words as an amount; NULL when they are none.</summary>
        public decimal? Amount { get; set; }
        public List<SearchLedgerDto> Ledgers { get; set; } = new();
        public List<SearchItemDto> Items { get; set; } = new();
        public List<SearchSerialDto> Serials { get; set; } = new();
        public List<SearchVoucherDto> Vouchers { get; set; } = new();
    }

    /// <summary>What the person may find, from their rights.</summary>
    public class SearchScope
    {
        public bool Ledgers { get; set; }
        public bool Balance { get; set; }
        public bool Items { get; set; }
        public bool Stock { get; set; }
        public bool Serials { get; set; }
        public List<int> Types { get; set; } = new();
        public List<int> Returns { get; set; } = new();
    }
}
