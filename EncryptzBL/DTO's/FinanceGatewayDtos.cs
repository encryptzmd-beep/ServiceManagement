namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Gateway, the Finance home (page 60): each part is read by itself, with the right of the report it comes from
    // =========================================================================

    /// <summary>Cash in hand and Bank: the closing of the Cash / Bank book today. Dr +, Cr -.</summary>
    public class GatewayMoneyDto
    {
        public DateTime On { get; set; }
        public string? BranchName { get; set; }
        public decimal Cash { get; set; }
        public int CashLedgers { get; set; }
        public decimal Bank { get; set; }
        public int BankLedgers { get; set; }
        public List<GatewayCashDto> BelowZero { get; set; } = new();
    }

    /// <summary>A cash ledger that is, or was in this financial year, below zero at the end of a day.</summary>
    public class GatewayCashDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public decimal Balance { get; set; }
        /// <summary>The lowest balance at the end of a day of the year.</summary>
        public decimal Lowest { get; set; }
        /// <summary>The first day of the year below zero.</summary>
        public DateTime First { get; set; }
    }

    /// <summary>To receive and To pay: the totals of the Outstanding report today.</summary>
    public class GatewayDuesDto
    {
        public DateTime On { get; set; }
        public decimal Receive { get; set; }
        public decimal ReceiveOverdue { get; set; }
        public decimal Pay { get; set; }
        public decimal PayOverdue { get; set; }
        public GatewayBillsDto CustomersLate { get; set; } = new();
        public GatewayBillsDto SuppliersLate { get; set; } = new();
        /// <summary>Supplier bills due from today to 7 days from now.</summary>
        public GatewayBillsDto SuppliersSoon { get; set; } = new();
    }

    public class GatewayBillsDto
    {
        public int Count { get; set; }
        public decimal Amount { get; set; }
        /// <summary>The earliest due date.</summary>
        public DateTime? First { get; set; }
        public int Days { get; set; }
    }

    /// <summary>Opening balances of the branch: Dr +, Cr -; 0 = they agree.</summary>
    public class GatewayOpeningsDto { public decimal Difference { get; set; } }

    public class GatewayRecurringDto
    {
        public int Count { get; set; }
        public string? Name { get; set; }
        public decimal Amount { get; set; }
        public DateTime? First { get; set; }
    }

    public class GatewayReorderDto { public int Count { get; set; } public string? Name { get; set; } }

    public class GatewayBatchesDto { public int Soon { get; set; } public int Expired { get; set; } public int Days { get; set; } }

    /// <summary>Items whose stock cost is still to be worked out.</summary>
    public class GatewayStockCostDto { public int Items { get; set; } }

    public class GatewayVoucherDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? TypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public int Status { get; set; }
        /// <summary>A Credit / Debit Note with items: it opens on the Sales / Purchase Return page.</summary>
        public bool WithItems { get; set; }
        /// <summary>The party, else the biggest ledger of the voucher that is not cash or bank.</summary>
        public string? Name { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime? CreatedAt { get; set; }
    }
}
