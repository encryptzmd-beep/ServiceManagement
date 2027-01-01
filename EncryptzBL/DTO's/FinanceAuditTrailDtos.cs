namespace EncryptzBL.DTO_s
{
    /// <summary>One change of a Finance master on Finance › Audit › Audit Trail (fin.sp_MasterAudit_Search).</summary>
    public class AuditTrailRowDto
    {
        public long AuditId { get; set; }
        public string EntityName { get; set; } = string.Empty;
        public int EntityId { get; set; }
        /// <summary>C created, U changed, D deactivated.</summary>
        public string Action { get; set; } = string.Empty;
        /// <summary>JSON [{ "field", "old", "new" }].</summary>
        public string Changes { get; set; } = "[]";
        public int? UserId { get; set; }
        public string? UserName { get; set; }
        public DateTime At { get; set; }
        public string? Ip { get; set; }
        /// <summary>The record's name now (ledger name, unit symbol, setting key …), or "#id" when it cannot be found.</summary>
        public string RecordName { get; set; } = string.Empty;
    }

    public class AuditTrailPageDto
    {
        public List<AuditTrailRowDto> Rows { get; set; } = new();
        /// <summary>More rows are older than the last one: Load more asks with beforeId = the last AuditId.</summary>
        public bool HasMore { get; set; }
    }

    /// <summary>The filters of the list. To is the last day included.</summary>
    public class AuditTrailQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Entity { get; set; }
        public int? UserId { get; set; }
        public string? Action { get; set; }
        public string? Search { get; set; }
        public long? BeforeId { get; set; }
        public int? Take { get; set; }
    }

    public class AuditTrailUserDto
    {
        public int UserId { get; set; }
        public string UserName { get; set; } = string.Empty;
    }
}

namespace EncryptzBL.DTO_s
{
    /// <summary>The filters of the vouchers on Finance › Audit › Audit Trail. Kind: M changed and cancelled (default), C, U, E approved, X, A all.</summary>
    public class VoucherTrailQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? Type { get; set; }
        public int? Branch { get; set; }
        public int? UserId { get; set; }
        public string? Kind { get; set; }
        public string? Search { get; set; }
        public long? BeforeId { get; set; }
        public int? Take { get; set; }
    }

    /// <summary>A row of fin.sp_VoucherAudit_Search: a version of a voucher and the version before it.</summary>
    public class VoucherTrailDbRow
    {
        public long AuditId { get; set; }
        public int VoucherId { get; set; }
        public int Version { get; set; }
        public string Action { get; set; } = "C";
        public string? Snapshot { get; set; }
        public string? PrevSnapshot { get; set; }
        public int? UserId { get; set; }
        public string? UserName { get; set; }
        public DateTime At { get; set; }
        public string? Ip { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public int VoucherTypeId { get; set; }
        public string TypeName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public string? PartyName { get; set; }
        public DateTime EnteredAt { get; set; }
        public bool WithItems { get; set; }
        public int? TransferId { get; set; }
    }

    /// <summary>One field of a change. Sub: the item of an item line. A value may have more than one line.</summary>
    public class VoucherTrailChangeDto
    {
        public string Field { get; set; } = string.Empty;
        public string? Sub { get; set; }
        public string Old { get; set; } = string.Empty;
        public string New { get; set; } = string.Empty;
    }

    public class VoucherTrailRowDto
    {
        public long AuditId { get; set; }
        public int VoucherId { get; set; }
        public int Version { get; set; }
        /// <summary>C entered, U changed, E approved / sent back / closed, X cancelled.</summary>
        public string Action { get; set; } = "C";
        public string ActionText { get; set; } = string.Empty;
        public int? UserId { get; set; }
        public string? UserName { get; set; }
        public DateTime At { get; set; }
        public string? Ip { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public int VoucherTypeId { get; set; }
        public string TypeName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public string? Party { get; set; }
        /// <summary>The amount before, only when it is another one.</summary>
        public decimal? OldAmount { get; set; }
        /// <summary>Null: a voucher without an amount (stock).</summary>
        public decimal? Amount { get; set; }
        public string Summary { get; set; } = string.Empty;
        /// <summary>Days after the voucher was entered.</summary>
        public int DaysLater { get; set; }
        public bool WithItems { get; set; }
        public int? TransferId { get; set; }
        public List<VoucherTrailChangeDto> Changes { get; set; } = new();
    }

    public class VoucherTrailPageDto
    {
        public List<VoucherTrailRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    public class VoucherTrailSummaryDto
    {
        public int Changed { get; set; }
        public int ChangedVouchers { get; set; }
        public int AmountChanged { get; set; }
        public int AmountVouchers { get; set; }
        public int Cancelled { get; set; }
        public int LaterDay { get; set; }
    }

    public class VoucherTrailChoiceDto
    {
        public int Id { get; set; }
        public string Name { get; set; } = string.Empty;
    }

    public class VoucherTrailFiltersDto
    {
        /// <summary>The branch the person is working in: a voucher opens only in its own branch.</summary>
        public int LocationId { get; set; }
        public List<VoucherTrailChoiceDto> Branches { get; set; } = new();
        public List<VoucherTrailChoiceDto> Types { get; set; } = new();
        public List<VoucherTrailChoiceDto> Users { get; set; } = new();
    }
}
