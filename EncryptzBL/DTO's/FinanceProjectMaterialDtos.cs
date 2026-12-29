namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Project Material (page 49): ProjectDB/117_Finance_Project_Material.sql

    /// <summary>One item (and batch) of an issue or a return, in the item's base unit.</summary>
    public class ProjectMaterialLineDto
    {
        public int? LineNum { get; set; }
        public int LineId { get; set; }
        /// <summary>A return: the issue line it comes back from.</summary>
        public int? IssueLineId { get; set; }
        public string? IssueNo { get; set; }
        public int? IssueId { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        /// <summary>An issue: what came back from this line.</summary>
        public decimal Back { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? UnitCost { get; set; }
        public decimal? Value { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    /// <summary>Goods issued to a project (Kind 1) or taken back from it (2). Status: 1 saved, 3 cancelled.</summary>
    public class ProjectMaterialDto
    {
        public int VoucherId { get; set; }
        public int Kind { get; set; } = 1;
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The number typed for a series numbered by hand, on the first save.</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public int FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public string? CostCentre { get; set; }
        public string? CustomerName { get; set; }
        public bool ProjectOpen { get; set; }
        /// <summary>The godown the goods leave, or come back into.</summary>
        public int GodownId { get; set; }
        public string? Godown { get; set; }
        /// <summary>Who took the goods, or brought them back.</summary>
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        /// <summary>The copy the person has; a save on an older copy is refused.</summary>
        public int? Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Items of the branch still waiting for their cost.</summary>
        public int Updating { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public bool ShowValue { get; set; }
        public List<ProjectMaterialLineDto> Lines { get; set; } = new();
        /// <summary>An issue: the returns from it.</summary>
        public List<ProjectMaterialRefDto> Returns { get; set; } = new();
    }

    public class ProjectMaterialRefDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
    }

    public class ProjectMaterialListQueryDto
    {
        /// <summary>1 issued, 2 taken back, anything else both.</summary>
        public int Kind { get; set; } = 1;
        public int? ProjectId { get; set; }
        public int? ItemId { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class ProjectMaterialRowDto
    {
        public int VoucherId { get; set; }
        public int Kind { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public string? Godown { get; set; }
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; }
        public string? UserName { get; set; }
        public int Lines { get; set; }
        public string? Items { get; set; }
        public decimal Qty { get; set; }
        /// <summary>Only when the quantity is of one item.</summary>
        public string? Unit { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
        public bool PartBack { get; set; }
    }

    public class ProjectMaterialPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        /// <summary>All that match, without the cancelled ones; the cost is null without View on Finance Stock Value.</summary>
        public int Vouchers { get; set; }
        public decimal? Value { get; set; }
        public List<ProjectMaterialRowDto> Rows { get; set; } = new();
    }

    /// <summary>A project of the branch, with its material so far.</summary>
    public class ProjectMaterialProjectDto
    {
        public int FinProjectId { get; set; }
        public string Name { get; set; } = "";
        public string? CostCentre { get; set; }
        public string? CustomerName { get; set; }
        /// <summary>A closed project takes goods back, but is given none.</summary>
        public bool IsOpen { get; set; }
        public decimal? Value { get; set; }
        public bool HasMaterial { get; set; }
    }

    /// <summary>An issue line of which something can still come back.</summary>
    public class ProjectMaterialOpenDto
    {
        public int IssueLineId { get; set; }
        public int IssueId { get; set; }
        public string? IssueNo { get; set; }
        public DateTime IssueDate { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Issued { get; set; }
        public decimal Back { get; set; }
        public decimal Pending { get; set; }
        public decimal? UnitCost { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    public class ProjectMaterialReportRowDto
    {
        public int FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public string? CostCentre { get; set; }
        public string? CustomerName { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public decimal Issued { get; set; }
        public decimal Back { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? IssuedValue { get; set; }
        public decimal? BackValue { get; set; }
        /// <summary>Goods of this item have no cost yet: the purchase is not entered.</summary>
        public bool NoCost { get; set; }
    }

    public class ProjectMaterialReportDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public bool ShowValue { get; set; }
        public int Issues { get; set; }
        public int Returns { get; set; }
        /// <summary>By project, then item.</summary>
        public List<ProjectMaterialReportRowDto> Rows { get; set; } = new();
        /// <summary>Items whose cost is still being worked out.</summary>
        public List<string> Updating { get; set; } = new();
    }

    /// <summary>The material of one project in a period, for Gross Profit by project.</summary>
    public class ProjectMaterialCostRow
    {
        public int FinProjectId { get; set; }
        public string? Name { get; set; }
        public string? CostCentre { get; set; }
        public decimal Material { get; set; }
    }
}
