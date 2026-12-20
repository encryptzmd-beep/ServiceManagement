namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Salesman (page 6): ProjectDB/69_Finance_Salesman.sql
    // =========================================================================

    /// <summary>A salesman of a branch, optionally linked to an ERP staff user.</summary>
    public class SalesmanDto
    {
        public int SalesmanId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public string Name { get; set; } = string.Empty;
        /// <summary>Short name on reports; unique per branch when given.</summary>
        public string? Code { get; set; }
        public string? Mobile { get; set; }
        public string? Email { get; set; }
        /// <summary>The linked staff user (dbo.Users); one salesman per user per branch.</summary>
        public int? UserId { get; set; }
        public string? UserName { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>The copy the user edited (RowVer); a save on an older copy is refused.</summary>
        public long? Version { get; set; }
    }

    /// <summary>A staff user offered for the link.</summary>
    public class SalesmanUserDto
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string? Email { get; set; }
    }

    /// <summary>The Salesman page: every branch of the tenant, its salesmen and the staff users.</summary>
    public class SalesmanPageDto
    {
        public List<GodownBranchDto> Branches { get; set; } = new();
        public List<SalesmanDto> Salesmen { get; set; } = new();
        public List<SalesmanUserDto> Users { get; set; } = new();
    }
}
