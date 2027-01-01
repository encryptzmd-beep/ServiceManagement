using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of Finance › Masters › Price Lists (page 24) that need no database: checks before a save,
    /// Fill rates (± % and rounding), the import check and the audit text.
    /// </summary>
    public static class PriceListRules
    {
        public const int NameMax = 60;
        public const int MaxRows = 5000;
        public const decimal RateMax = 9_999_999_999m;

        /// <summary>Trims the list and says what is wrong, or null when it can be saved.</summary>
        public static string? Prepare(PriceListDto p)
        {
            p.Name = (p.Name ?? "").Trim();
            if (p.Name.Length == 0) return "Enter the price list name.";
            if (p.Name.Length > NameMax) return $"The name is at most {NameMax} characters.";
            if (InputSanitizer.Validate(("Name", p.Name)) is { } markup) return markup;
            if (p.LocationId is <= 0) p.LocationId = null;
            if (p.IsDefault && !p.IsActive) return "The default list cannot be inactive. Make another list the default first.";
            if (p.IsDefault && p.LocationId != null) return "The default list is for all branches.";
            return null;
        }

        /// <summary>Checks the rates to save; one row per item and slab (the last one wins).</summary>
        public static string? PrepareRows(PriceRateSaveDto dto)
        {
            if (dto.FromDate == null) return "Choose the date the rates count from.";
            if (dto.Rows == null || dto.Rows.Count == 0) return "Nothing to save.";
            if (dto.Rows.Count > MaxRows) return $"At most {MaxRows} rates at a time.";
            foreach (var r in dto.Rows)
            {
                if (r.ItemId <= 0) return "An item was not found. Open the list again.";
                if (r.Rate is < 0 || r.FromQty < 0 || r.DiscountPct is < 0) return "Rates and quantities cannot be less than 0.";
                if (r.Rate > RateMax) return "A rate is too large.";
                if (r.DiscountPct > 100) return "The discount is 0 to 100 %.";
                r.Rate = r.Rate is { } x ? Math.Round(x, 2) : null;
                r.DiscountPct = r.DiscountPct is { } d ? Math.Round(d, 2) : null;
                r.FromQty = Math.Round(r.FromQty, 4);
            }
            dto.Rows = dto.Rows.GroupBy(r => (r.ItemId, r.FromQty)).Select(g => g.Last()).ToList();
            return null;
        }

        /// <summary>Rounds a rate to the nearest 1, 5 or 10 (0 = two decimals).</summary>
        public static decimal RoundRate(decimal rate, int to) => to switch
        {
            1 or 5 or 10 => Math.Round(rate / to, MidpointRounding.AwayFromZero) * to,
            _ => Math.Round(rate, 2, MidpointRounding.AwayFromZero),
        };

        /// <summary>The new rate of Fill rates: the source ± percent, rounded; null when there is no source rate.</summary>
        public static decimal? FillRate(decimal? source, decimal percent, int round)
        {
            if (source is not { } s) return null;
            var v = RoundRate(s * (100 + percent) / 100, round);
            return v < 0 ? 0 : v;
        }

        /// <summary>Net rate after the discount.</summary>
        public static decimal? Net(decimal? rate, decimal? discountPct)
            => rate is { } r ? Math.Round(r * (100 - (discountPct ?? 0)) / 100, 2, MidpointRounding.AwayFromZero) : null;

        /// <summary>
        /// Checks the sheet rows against the items (code → item, case ignored): sets ItemId, Name, Ready and Problem.
        /// A row needs a known code and a rate (or a discount); a quantity slab needs a quantity above 0.
        /// </summary>
        public static void CheckImport(List<PriceImportRowDto> rows, IReadOnlyDictionary<string, (int ItemId, string Name, decimal? Rate)> byCode)
        {
            var seen = new HashSet<(int, decimal)>();
            foreach (var r in rows)
            {
                r.Code = r.Code?.Trim();
                r.Ready = false; r.Problem = null; r.ItemId = null; r.Name = null; r.OldRate = null;
                if (string.IsNullOrEmpty(r.Code)) { r.Problem = "No item code."; continue; }
                if (!byCode.TryGetValue(r.Code, out var item)) { r.Problem = "No active item has this code."; continue; }
                r.ItemId = item.ItemId; r.Name = item.Name; r.OldRate = item.Rate;
                if (r.Rate == null && r.DiscountPct == null) { r.Problem = "No rate."; continue; }
                if (r.Rate is < 0 || r.FromQty is < 0 || r.DiscountPct is < 0) { r.Problem = "Cannot be less than 0."; continue; }
                if (r.Rate > RateMax) { r.Problem = "The rate is too large."; continue; }
                if (r.DiscountPct > 100) { r.Problem = "The discount is 0 to 100 %."; continue; }
                if (!seen.Add((item.ItemId, r.FromQty ?? 0))) { r.Problem = "The same item and quantity is in the sheet twice."; continue; }
                r.Ready = true;
            }
        }

        /// <summary>The audit text of a list; old is null for a new one.</summary>
        public static string Changes(PriceListDto? o, PriceListDto n) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Name", o?.Name, n.Name),
            ("Branches", o == null ? null : o.LocationName ?? "All branches", n.LocationName ?? "All branches"),
            ("Rates include GST", o?.RatesIncludeGst, n.RatesIncludeGst),
            ("Default", o?.IsDefault, n.IsDefault),
            ("Active", o?.IsActive, n.IsActive),
        });
    }
}
