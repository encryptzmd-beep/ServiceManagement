namespace EncryptzBL.DTO_s
{
    /// <summary>A tenant's own field (Finance Settings › Custom fields; ProjectDB 71). Ledgers only for now.</summary>
    public class CustomFieldDto
    {
        public int CustomFieldId { get; set; }
        public string Entity { get; set; } = "Ledger";
        public string Label { get; set; } = string.Empty;
        /// <summary>1 Text, 2 Number, 3 Date, 4 List, 5 Yes/No.</summary>
        public int Kind { get; set; } = 1;
        /// <summary>List: the options, one per line.</summary>
        public string? Options { get; set; }
        /// <summary>The group (and its sub-groups) whose ledgers have it; null = every ledger.</summary>
        public int? GroupId { get; set; }
        public string? GroupName { get; set; }
        public bool IsRequired { get; set; }
        public int SortOrder { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>Records with a value: the type is locked and used options stay.</summary>
        public int UsedBy { get; set; }
        public long? Version { get; set; }
    }

    /// <summary>One value of a record (number with a dot, date yyyy-MM-dd, Yes/No 1/0).</summary>
    public class CustomValueDto
    {
        public int CustomFieldId { get; set; }
        public int RecordId { get; set; }
        public string? Value { get; set; }
    }

    public class CustomFieldMoveDto
    {
        public int CustomFieldId { get; set; }
        /// <summary>-1 up, +1 down.</summary>
        public int Direction { get; set; }
    }
}
