namespace EncryptzBL.DTO_s
{
    /// <summary>
    /// Finance › Reports › Project Statement (page 50, ProjectDB 118): income − goods sold − material − expenses = profit,
    /// of each project and cost centre of the branch. FinProjectId 0 = not for a project (also the General project).
    /// </summary>
    public class ProjectFiguresDto
    {
        public decimal Income { get; set; }
        /// <summary>The cost of the goods on the invoices, as in Gross Profit.</summary>
        public decimal Goods { get; set; }
        /// <summary>Issued less taken back, as in Project Material.</summary>
        public decimal Material { get; set; }
        public decimal Expenses { get; set; }
        public decimal Profit => Income - Goods - Material - Expenses;
        /// <summary>Profit in percent of the income; null without income.</summary>
        public decimal? Margin => Income > 0 ? Math.Round(Profit / Income * 100, 1, MidpointRounding.AwayFromZero) : null;
    }

    /// <summary>One project within one cost centre: the Projects tab and the Cost centres tab both add these up.</summary>
    public class ProjectStatementRowDto : ProjectFiguresDto
    {
        public int FinProjectId { get; set; }
        public int CostCentreId { get; set; }
    }

    public class ProjectStatementProjectDto
    {
        public int FinProjectId { get; set; }
        public string Name { get; set; } = "";
        public int CostCentreId { get; set; }
        public string? CustomerName { get; set; }
        public DateTime? StartDate { get; set; }
        public DateTime? EndDate { get; set; }
        public bool IsOpen { get; set; }
    }

    public class ProjectStatementCentreDto
    {
        public int CostCentreId { get; set; }
        public string Name { get; set; } = "";
        public bool IsDefault { get; set; }
    }

    /// <summary>What every view has: the names, the vouchers left out, the items whose cost is being worked out.</summary>
    public class ProjectStatementBaseDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public List<ProjectStatementProjectDto> Projects { get; set; } = new();
        public List<ProjectStatementCentreDto> CostCentres { get; set; } = new();
        public List<ProfitLeftOutDto> LeftOut { get; set; } = new();
        public List<string> Updating { get; set; } = new();
    }

    public class ProjectStatementListDto : ProjectStatementBaseDto
    {
        public ProjectFiguresDto Total { get; set; } = new();
        public List<ProjectStatementRowDto> Rows { get; set; } = new();
    }

    /// <summary>A line of the statement: a ledger ('L'), a service or material item ('I'), or the goods sold ('G').</summary>
    public class ProjectStatementLineDto
    {
        public int FinProjectId { get; set; }
        /// <summary>1 income, 2 goods sold, 3 material, 4 expenses.</summary>
        public int Section { get; set; }
        public string Kind { get; set; } = "L";
        public int RefId { get; set; }
        public string? Name { get; set; }
        public decimal Qty { get; set; }
        public string? UnitSymbol { get; set; }
        public int? Decimals { get; set; }
        public decimal Amount { get; set; }
        /// <summary>How many vouchers; 0 = only an opening balance.</summary>
        public int Vouchers { get; set; }
        /// <summary>Its number, when there is only one.</summary>
        public string? VoucherNo { get; set; }
        /// <summary>Material whose cost is not known yet.</summary>
        public bool NoCost { get; set; }
    }

    public class ProjectStatementMonthDto
    {
        /// <summary>202612</summary>
        public int Ym { get; set; }
        public decimal Income { get; set; }
        public decimal Cost { get; set; }
        public decimal Profit => Income - Cost;
    }

    public class ProjectStatementBillsDto
    {
        public int FinProjectId { get; set; }
        public int Invoices { get; set; }
        /// <summary>What is still to be received on them today; null when a customer is not kept bill by bill.</summary>
        public decimal? Due { get; set; }
    }

    public class ProjectStatementDto : ProjectStatementBaseDto
    {
        public ProjectFiguresDto Total { get; set; } = new();
        public List<ProjectStatementLineDto> Lines { get; set; } = new();
        public List<ProjectStatementMonthDto> Months { get; set; } = new();
        public List<ProjectStatementBillsDto> Bills { get; set; } = new();
    }

    public class ProjectStatementVoucherDto
    {
        /// <summary>Null = the opening balance.</summary>
        public int? VoucherId { get; set; }
        public short? VoucherTypeId { get; set; }
        public string? TypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? PartyName { get; set; }
        public string? Narration { get; set; }
        /// <summary>Goods or services on it: a return, not a credit or debit note.</summary>
        public bool WithItems { get; set; }
        public decimal Qty { get; set; }
        public decimal Amount { get; set; }
    }

    public class ProjectStatementQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        /// <summary>From the day the books start up to today.</summary>
        public bool Whole { get; set; }
        /// <summary>"3,7,0": the projects; 0 = not for a project. Empty = all.</summary>
        public string? Projects { get; set; }
        public int? CostCentreId { get; set; }
        /// <summary>The vouchers of one line.</summary>
        public int? Section { get; set; }
        public string? Kind { get; set; }
        public int? RefId { get; set; }
    }
}
