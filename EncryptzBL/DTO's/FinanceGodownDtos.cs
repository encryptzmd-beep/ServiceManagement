namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Godowns (page 5): ProjectDB/68_Finance_Godowns.sql
    // =========================================================================

    /// <summary>A godown of a branch. Kind: 1 Main, 2 Store, 3 Shop, 4 Production, 5 Job worker, 9 In transit.</summary>
    public class GodownDto
    {
        public int GodownId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public string Name { get; set; } = string.Empty;
        public int Kind { get; set; } = 2;
        /// <summary>The job worker's party ledger (Kind 5 only).</summary>
        public int? LedgerId { get; set; }
        public string? LedgerName { get; set; }
        /// <summary>Empty = the branch address.</summary>
        public string? Address { get; set; }
        /// <summary>The branch's default godown (exactly one per branch).</summary>
        public bool IsDefault { get; set; }
        /// <summary>Seeded: Main godown or In transit.</summary>
        public bool IsSystem { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>The copy the user edited (RowVer); a save on an older copy is refused.</summary>
        public long? Version { get; set; }
    }

    /// <summary>The Godowns page: every branch of the tenant and its godowns.</summary>
    public class GodownPageDto
    {
        /// <summary>Finance Settings › Inventory › Multiple godowns: new godowns only when on.</summary>
        public bool MultipleGodowns { get; set; }
        public List<GodownBranchDto> Branches { get; set; } = new();
        public List<GodownDto> Godowns { get; set; } = new();
    }

    public class GodownBranchDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        public string? GSTIN { get; set; }
        public string? StateCode { get; set; }
        public bool IsActive { get; set; }
        public bool IsHeadOffice { get; set; }
    }
}
