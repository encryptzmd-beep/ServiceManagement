namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Units (page 4): ProjectDB/67_Finance_Units.sql
    // =========================================================================

    /// <summary>A unit of measure. 1 unit = <see cref="UqcFactor"/> × the GST UQC.</summary>
    public class UnitDto
    {
        public int UnitId { get; set; }
        public string Symbol { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        /// <summary>The GST Unique Quantity Code (KGS, NOS, PAC …).</summary>
        public string UqcCode { get; set; } = string.Empty;
        public string? UqcName { get; set; }
        public decimal UqcFactor { get; set; } = 1;
        /// <summary>Decimal places of a quantity in this unit: 0 to 4.</summary>
        public int Decimals { get; set; }
        /// <summary>One of the 18 seeded units: symbol, UQC and conversion locked.</summary>
        public bool IsSystem { get; set; }
        public bool IsActive { get; set; } = true;
        /// <summary>The copy the user edited (RowVer); a save on an older copy is refused.</summary>
        public long? Version { get; set; }
    }

    public class UqcDto
    {
        public string Code { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        /// <summary>1 Measure, 2 Quantity.</summary>
        public int Kind { get; set; }
    }
}
