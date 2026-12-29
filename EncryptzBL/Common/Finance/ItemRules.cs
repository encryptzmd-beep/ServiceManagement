using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of an item that need no database: lengths, goods or service, the stock flags,
    /// the other units, the HSN, the rates, the GST text and the audit text. Shared by the API and the tests.
    /// </summary>
    public static class ItemRules
    {
        public const int NameMax = 200, CodeMax = 100, BarcodeMax = 40, DescriptionMax = 500, GroupNameMax = 100;
        public const int Goods = 1, Service = 2;
        public const decimal RateMax = 9_999_999_999.99m, QtyMax = 99_999_999_999m;
        public const int WarrantyMax = 600;

        public static string KindName(int kind) => kind == Service ? "Service" : "Goods";
        public static string TaxabilityName(int t) => t switch { 2 => "Exempt", 3 => "Nil rated", 4 => "Non-GST", _ => "Taxable" };
        public static string ItcName(int t) => t switch { 2 => "Capital goods", 3 => "Ineligible", _ => "Inputs" };
        public static string CostingName(int? c) => c switch { 1 => "Average", 2 => "FIFO", _ => "Tenant setting" };
        public static string NegativeName(int? n) => n switch { 1 => "Allow", 2 => "Warn", 3 => "Block", _ => "Tenant setting" };

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        /// <summary>Trims and tidies; null when the item may be saved, else the reason.</summary>
        public static string? Prepare(ItemDto dto)
        {
            dto.Name = (dto.Name ?? "").Trim();
            dto.Code = Clean(dto.Code);
            dto.Barcode = Clean(dto.Barcode);
            dto.Description = Clean(dto.Description);
            dto.HsnCode = Clean(dto.HsnCode) is { } h ? HsnRules.CleanCode(h) : null;
            dto.Units ??= new List<ItemUnitDto>();

            if (dto.Kind is not (Goods or Service)) return "Choose Goods or Service.";
            if (dto.Name.Length == 0) return "Enter the item name.";
            if (dto.Name.Length > NameMax) return $"The name is at most {NameMax} characters.";
            if ((dto.Code ?? "").Length > CodeMax) return $"The code is at most {CodeMax} characters.";
            if ((dto.Barcode ?? "").Length > BarcodeMax) return $"The barcode is at most {BarcodeMax} characters.";
            if ((dto.Description ?? "").Length > DescriptionMax) return $"The description is at most {DescriptionMax} characters.";
            if (InputSanitizer.Validate(("Name", dto.Name), ("Code", dto.Code), ("Barcode", dto.Barcode), ("Description", dto.Description)) is { } markup)
                return markup;
            if (dto.BaseUnitId <= 0) return "Choose the base unit.";

            if (dto.HsnCode != null)
            {
                if (dto.HsnCode.Length is < 2 or > 8 || !dto.HsnCode.All(char.IsAsciiDigit)) return "HSN/SAC is 2 to 8 digits.";
                if (dto.Kind == Service && HsnRules.KindOf(dto.HsnCode) != 'S') return "A service needs a SAC (99…).";
                if (dto.Kind == Goods && HsnRules.KindOf(dto.HsnCode) == 'S') return "Goods need an HSN code; 99… is a SAC for services.";
            }
            if (dto.Taxability is < 1 or > 4) return "Choose the taxability.";
            if (dto.ItcType is < 1 or > 3) return "Choose the input credit type.";
            if (dto.Costing is not (null or 1 or 2)) return "Choose Average or FIFO.";
            if (dto.NegativeStock is not (null or 1 or 2 or 3)) return "Choose how negative stock is handled.";

            if (dto.Kind == Service)
            {
                dto.MaintainStock = false;
                dto.TrackBatch = dto.TrackExpiry = dto.TrackSerial = false;
                dto.Costing = null;
                dto.NegativeStock = null;
                dto.ReorderLevel = dto.MinOrderQty = null;
            }
            if (!dto.MaintainStock && (dto.TrackBatch || dto.TrackSerial)) return "Batch and serial numbers need Maintain stock.";
            if (dto.TrackExpiry && !dto.TrackBatch) return "Track expiry needs Track batch.";
            if (!dto.TrackSerial) dto.WarrantyMonths = null;
            if (dto.WarrantyMonths is < 0 or > WarrantyMax) return $"Warranty is 0 to {WarrantyMax} months.";

            foreach (var (label, v) in new[] { ("Purchase rate", dto.PurchaseRate), ("Sales rate", dto.SalesRate), ("MRP", dto.Mrp) })
                if (v is < 0 or > RateMax) return $"{label} must be between 0 and {RateMax:N2}.";
            foreach (var (label, v) in new[] { ("Reorder level", dto.ReorderLevel), ("Minimum order qty", dto.MinOrderQty) })
                if (v is < 0 or > QtyMax) return $"{label} cannot be less than 0.";

            return UnitsProblem(dto);
        }

        /// <summary>Other units: not the base unit, each once, factor above 0 (6 decimals), one purchase and one sales default.</summary>
        public static string? UnitsProblem(ItemDto dto)
        {
            var seen = new HashSet<int>();
            foreach (var u in dto.Units)
            {
                if (u.UnitId <= 0) return "Choose the unit in Other units.";
                if (u.UnitId == dto.BaseUnitId) return "The base unit cannot be added again.";
                if (!seen.Add(u.UnitId)) return $"{u.UnitSymbol ?? "That unit"} is already in the list.";
                if (u.Factor <= 0) return "The factor must be more than 0.";
                if (decimal.Round(u.Factor, 6) != u.Factor) return "The factor has at most 6 decimals.";
            }
            if (dto.Units.Count(u => u.IsPurchaseDefault) > 1) return "Only one unit can be the purchase default.";
            if (dto.Units.Count(u => u.IsSalesDefault) > 1) return "Only one unit can be the sales default.";
            if (dto.ReportUnitId is > 0 && dto.ReportUnitId != dto.BaseUnitId && !dto.Units.Any(u => u.UnitId == dto.ReportUnitId))
                return "The GST report unit must be the base unit or one of the other units.";
            if (dto.ReportUnitId == dto.BaseUnitId) dto.ReportUnitId = null;
            return null;
        }

        /// <summary>The rate today from the HSN row: "18%", "5% / 18%" (by condition), "Exempt" / "Nil rated" / "Non-GST", "" (no HSN or no rate).</summary>
        public static string GstText(int taxability, string? hsnCode, HsnListRowDto? row)
        {
            if (taxability != 1) return TaxabilityName(taxability);
            if (hsnCode == null || row?.MinRate == null) return "";
            return HsnRules.RateText(row.MinRate, row.MaxRate);
        }

        /// <summary>A single rate today (for the GST % of the product / spare part); null when the code has none or several by condition.</summary>
        public static decimal? SingleRate(HsnListRowDto? row) => row?.MinRate != null && row.MinRate == row.MaxRate ? row.MinRate : null;

        public static string Changes(ItemDto? old, ItemDto dto, Func<int?, string?> unitName) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Name", old?.Name, dto.Name),
            ("Type", old == null ? null : KindName(old.Kind), KindName(dto.Kind)),
            ("Code", old?.Code, dto.Code),
            ("Barcode", old?.Barcode, dto.Barcode),
            ("Group", old == null ? null : old.GroupName ?? "Primary", dto.GroupName ?? "Primary"),
            ("Description", old?.Description, dto.Description),
            ("Base unit", old == null ? null : unitName(old.BaseUnitId), unitName(dto.BaseUnitId)),
            ("GST report unit", old == null ? null : unitName(old.ReportUnitId ?? old.BaseUnitId), unitName(dto.ReportUnitId ?? dto.BaseUnitId)),
            ("Other units", old == null ? null : UnitsText(old.Units, unitName), UnitsText(dto.Units, unitName)),
            ("HSN/SAC", old?.HsnCode, dto.HsnCode),
            ("GST rate", old == null ? null : RateChoiceText(old.GstRateChoice), RateChoiceText(dto.GstRateChoice)),
            ("Taxability", old == null ? null : TaxabilityName(old.Taxability), TaxabilityName(dto.Taxability)),
            ("Input credit", old == null ? null : ItcName(old.ItcType), ItcName(dto.ItcType)),
            ("Maintain stock", old?.MaintainStock, dto.MaintainStock),
            ("Costing", old == null ? null : CostingName(old.Costing), CostingName(dto.Costing)),
            ("Track batch", old?.TrackBatch, dto.TrackBatch),
            ("Track expiry", old?.TrackExpiry, dto.TrackExpiry),
            ("Track serial", old?.TrackSerial, dto.TrackSerial),
            ("Warranty (months)", old?.WarrantyMonths, dto.WarrantyMonths),
            ("Negative stock", old == null ? null : NegativeName(old.NegativeStock), NegativeName(dto.NegativeStock)),
            ("Reorder level", old?.ReorderLevel, dto.ReorderLevel),
            ("Minimum order qty", old?.MinOrderQty, dto.MinOrderQty),
            ("Purchase rate", old?.PurchaseRate, dto.PurchaseRate),
            ("Sales rate", old?.SalesRate, dto.SalesRate),
            ("MRP", old?.Mrp, dto.Mrp),
            ("Rates include GST", old?.RatesIncludeGst, dto.RatesIncludeGst),
            ("Active", old?.IsActive, dto.IsActive),
        });

        /// <summary>"18%" for a chosen rate; null when none is chosen.</summary>
        public static string? RateChoiceText(decimal? rate) => rate is { } r ? GstEngine.Pct(r) : null;

        /// <summary>
        /// The rates of an HSN today to choose from, one per rate with what the notification says; empty when the code
        /// has one rate (nothing to choose).
        /// </summary>
        public static List<ItemGstOptionDto> GstOptions(IEnumerable<HsnRateDto> rows)
        {
            var list = rows.GroupBy(r => r.GstRate).OrderBy(g => g.Key).Select(g => new ItemGstOptionDto
            {
                Rate = g.Key,
                Text = string.Join("; ", g.Select(CondPhrase).Where(t => t.Length > 0).Distinct()),
                IsVerified = g.All(x => x.IsVerified),
            }).ToList();
            return list.Count > 1 ? list : new List<ItemGstOptionDto>();
        }

        private static string CondPhrase(HsnRateDto r) => r.CondType switch
        {
            1 when r.CondValue is { } v => "value up to " + v.ToString("0.##", CultureInfo.InvariantCulture) + " per unit",
            2 when r.CondValue is { } v => "value above " + v.ToString("0.##", CultureInfo.InvariantCulture) + " per unit",
            _ => (r.CondText ?? r.Note ?? "").Trim(),
        };

        /// <summary>The chosen rate must be one of the rates today; with one rate (or none) nothing is kept.</summary>
        public static string? RateChoiceProblem(ItemDto dto, List<ItemGstOptionDto> options)
        {
            if (dto.Taxability != 1 || options.Count == 0) { dto.GstRateChoice = null; return null; }
            if (dto.GstRateChoice is { } c && !options.Any(o => o.Rate == c))
                return $"{GstEngine.Pct(c)} is not a GST rate of HSN {dto.HsnCode} today. Choose one of {string.Join(", ", options.Select(o => GstEngine.Pct(o.Rate)))}.";
            return null;
        }

        /// <summary>"BOX = 12 NOS (purchase), PKT = 6 NOS".</summary>
        public static string UnitsText(IEnumerable<ItemUnitDto> units, Func<int?, string?> unitName)
            => string.Join(", ", units.OrderBy(u => unitName(u.UnitId)).Select(u =>
                $"{unitName(u.UnitId)} = {u.Factor.ToString("0.######", CultureInfo.InvariantCulture)}"
                + (u.IsPurchaseDefault || u.IsSalesDefault
                    ? " (" + string.Join(", ", new[] { u.IsPurchaseDefault ? "purchase" : null, u.IsSalesDefault ? "sales" : null }.Where(x => x != null)) + ")"
                    : "")));
    }
}
