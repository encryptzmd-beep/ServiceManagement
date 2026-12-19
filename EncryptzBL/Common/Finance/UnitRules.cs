using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of a unit that need no database: the shape of the symbol, the conversion to the GST UQC,
    /// the decimal places, what a standard unit keeps, and the audit text. Shared by the API and the tests.
    /// </summary>
    public static class UnitRules
    {
        public const int SymbolMax = 15, NameMax = 60, DecimalsMax = 4, FactorDecimals = 6;
        public const decimal FactorMax = 999_999_999_999m;

        private static readonly Regex SymbolShape = new(@"^[A-Z0-9][A-Z0-9./\-]*$", RegexOptions.CultureInvariant);
        private static readonly Regex UqcShape = new(@"^[A-Z]{3}$", RegexOptions.CultureInvariant);

        /// <summary>Trims and upper-cases; null when the unit may be saved, else the reason.</summary>
        public static string? Prepare(UnitDto dto)
        {
            dto.Symbol = (dto.Symbol ?? "").Trim().ToUpperInvariant();
            dto.Name = (dto.Name ?? "").Trim();
            dto.UqcCode = (dto.UqcCode ?? "").Trim().ToUpperInvariant();

            if (dto.Symbol.Length == 0) return "Enter the symbol.";
            if (dto.Symbol.Length > SymbolMax) return $"The symbol is at most {SymbolMax} characters.";
            if (!SymbolShape.IsMatch(dto.Symbol)) return "The symbol has letters and digits, with . / or - (no spaces).";
            if (dto.Name.Length == 0) return "Enter the formal name.";
            if (dto.Name.Length > NameMax) return $"The formal name is at most {NameMax} characters.";
            if (!UqcShape.IsMatch(dto.UqcCode)) return "Choose the GST UQC.";
            if (dto.UqcFactor <= 0 || dto.UqcFactor > FactorMax) return "Type what one unit is in the UQC (more than 0).";
            if (decimal.Round(dto.UqcFactor, FactorDecimals) != dto.UqcFactor) return $"The conversion has at most {FactorDecimals} decimals.";
            if (dto.Decimals < 0 || dto.Decimals > DecimalsMax) return $"Decimal places are 0 to {DecimalsMax}.";
            return null;
        }

        /// <summary>A standard unit keeps its symbol, UQC and conversion; its name, decimals and status may change.</summary>
        public static string? SystemProblem(UnitDto old, UnitDto dto)
            => old.IsSystem && (!string.Equals(old.Symbol, dto.Symbol, StringComparison.OrdinalIgnoreCase)
                                || !string.Equals(old.UqcCode, dto.UqcCode, StringComparison.OrdinalIgnoreCase)
                                || old.UqcFactor != dto.UqcFactor)
                ? "A standard unit keeps its symbol, UQC and conversion. Add your own unit instead."
                : null;

        /// <summary>The quantity in the UQC that GST returns show for a quantity in this unit.</summary>
        public static decimal ToUqc(decimal quantity, decimal factor) => quantity * factor;

        /// <summary>A conversion as people read it: 50, 0.001, 12.5 (no trailing zeros).</summary>
        public static string Factor(decimal factor) => factor.ToString("0.######", CultureInfo.InvariantCulture);

        public static string Changes(UnitDto? old, UnitDto dto) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Symbol", old?.Symbol, dto.Symbol),
            ("Name", old?.Name, dto.Name),
            ("UQC", old?.UqcCode, dto.UqcCode),
            ("Conversion", old == null ? null : Factor(old.UqcFactor), Factor(dto.UqcFactor)),
            ("Decimals", old?.Decimals, dto.Decimals),
            ("Active", old?.IsActive, dto.IsActive),
        });
    }
}
