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
