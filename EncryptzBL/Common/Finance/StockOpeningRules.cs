using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of Finance › Masters › Opening Balances › Stock (page 25) that need no database: checks of the rows
    /// before a save, the audit text and the item form's locks once an item has opening stock.
    /// The database checks the rest (godowns of the branch, serials of other branches, versions).
    /// </summary>
    public static class StockOpeningRules
    {
        public const int MaxItems = 2000;
        public const int MaxRowsPerItem = 500;
        public const int BatchMax = 40;
        public const int SerialMax = 60;
        public const decimal QtyMax = 99_999_999_999m;
        public const decimal RateMax = 9_999_999_999m;

        /// <summary>
        /// Trims and checks the rows of each item. A row with no godown goes to the default godown (always when
        /// Multiple godowns is off and the row has none). Rows with qty 0 are dropped. Null = it can be saved.
        /// </summary>
        public static string? Prepare(StockOpeningSaveDto dto, IReadOnlyDictionary<int, StockOpeningItemDto> items, int? defaultGodownId)
        {
            if (dto == null || dto.Items == null || dto.Items.Count == 0) return "Nothing to save.";
            if (dto.LocationId <= 0) return "Choose the branch.";
            if (dto.Items.Count > MaxItems) return $"At most {MaxItems} items at a time.";
            if (dto.Items.GroupBy(i => i.ItemId).Any(g => g.Count() > 1)) return "An item is sent twice. Open the page again.";

            foreach (var it in dto.Items)
            {
                if (!items.TryGetValue(it.ItemId, out var item)) return "An item was not found. Open the page again.";
                it.Rows ??= new();
                if (it.Rows.Count > MaxRowsPerItem) return $"{item.Name}: at most {MaxRowsPerItem} rows.";
                it.Rows = it.Rows.Where(r => r != null && r.Qty != 0).ToList();
                foreach (var r in it.Rows)
                {
                    if (r.GodownId <= 0)
                    {
                        if (defaultGodownId is not > 0) return "This branch has no default godown. Set one in Finance › Masters › Godowns.";
                        r.GodownId = defaultGodownId.Value;
                    }
                    if (r.Qty < 0) return $"{item.Name}: the quantity cannot be less than 0.";
                    if (r.Qty > QtyMax) return $"{item.Name}: the quantity is too large.";
                    if (r.Qty != Math.Round(r.Qty, item.Decimals))
                        return $"{item.Name}: {item.UnitSymbol} takes {item.Decimals} decimal(s).";
                    if (r.Rate < 0) return $"{item.Name}: the rate cannot be less than 0.";
                    if (r.Rate > RateMax) return $"{item.Name}: the rate is too large.";
                    r.Rate = Math.Round(r.Rate, 4);

                    r.BatchNo = string.IsNullOrWhiteSpace(r.BatchNo) ? null : r.BatchNo.Trim();
                    if (item.TrackBatch)
                    {
                        if (r.BatchNo == null) return $"{item.Name}: type the batch number of every row.";
                        if (r.BatchNo.Length > BatchMax) return $"{item.Name}: a batch number is at most {BatchMax} characters.";
                        if (InputSanitizer.Validate(("Batch", r.BatchNo)) is { } markup) return markup;
                        r.MfgDate = r.MfgDate?.Date;
                        r.ExpiryDate = item.TrackExpiry ? r.ExpiryDate?.Date : null;
                        if (item.TrackExpiry && r.ExpiryDate == null) return $"{item.Name}: type the expiry date of batch {r.BatchNo}.";
                        if (r.ExpiryDate < r.MfgDate) return $"{item.Name}: batch {r.BatchNo} expires before it was made.";
                    }
                    else { r.BatchNo = null; r.MfgDate = null; r.ExpiryDate = null; }

                    r.Serials = (r.Serials ?? new()).Select(s => (s ?? "").Trim()).Where(s => s.Length > 0).ToList();
                    if (item.TrackSerial)
                    {
                        if (r.Qty != Math.Round(r.Qty, 0)) return $"{item.Name}: serial items are counted in whole pieces.";
                        if (r.Serials.Count != (int)r.Qty)
                            return $"{item.Name}: {r.Qty:0} piece(s) need {r.Qty:0} serial number(s); {r.Serials.Count} typed.";
                        if (r.Serials.FirstOrDefault(s => s.Length > SerialMax) is { } longOne)
                            return $"{item.Name}: serial number {longOne[..20]}… is longer than {SerialMax} characters.";
                        if (InputSanitizer.Validate(r.Serials.Select(s => ("Serial", s)).ToArray()) is { } bad) return bad;
                    }
                    else r.Serials = new();
                }
                var twice = it.Rows.GroupBy(r => (r.GodownId, (r.BatchNo ?? "").ToUpperInvariant())).FirstOrDefault(g => g.Count() > 1);
                if (twice != null)
                    return item.TrackBatch ? $"{item.Name}: batch {twice.First().BatchNo} is twice in one godown." : $"{item.Name}: a godown is used twice.";
                var serial = it.Rows.SelectMany(r => r.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (serial != null) return $"Serial number {serial.Key} is typed twice.";
            }
            return null;
        }

        public static string Qty(decimal qty, int decimals)
            => qty.ToString(decimals <= 0 ? "#,##0" : "#,##0." + new string('0', decimals), CultureInfo.InvariantCulture);

        /// <summary>The audit text of an item's rows in a branch: "Main godown 10 NOS @ 650.00; …", or null when none.</summary>
        public static string? Text(IEnumerable<StockOpeningRowDto> rows, string unit, int decimals, IReadOnlyDictionary<int, string>? godownNames = null)
        {
            var list = rows.Where(r => r.Qty != 0).Select(r =>
            {
                var godown = r.GodownName ?? (godownNames != null && godownNames.TryGetValue(r.GodownId, out var n) ? n : "#" + r.GodownId);
                var text = godown + (r.BatchNo != null ? " batch " + r.BatchNo : "") + " " + Qty(r.Qty, decimals) + " " + unit
                           + " @ " + r.Rate.ToString("#,##0.00##", CultureInfo.InvariantCulture);
                if (r.ExpiryDate is { } e) text += " exp " + e.ToString("MM-yyyy", CultureInfo.InvariantCulture);
                if (r.Serials.Count > 0) text += " (" + string.Join(", ", r.Serials.Take(10)) + (r.Serials.Count > 10 ? $" +{r.Serials.Count - 10}" : "") + ")";
                return text;
            }).OrderBy(s => s, StringComparer.Ordinal).ToList();
            return list.Count == 0 ? null : string.Join("; ", list);
        }

        /// <summary>
        /// What an item with opening stock may not change: keep stock, goods / service, batch, serial and the base unit;
        /// Track expiry only when every batch has an expiry. Null = fine.
        /// </summary>
        public static string? ItemLockProblem(ItemDto old, ItemDto dto, IReadOnlyList<ItemStockUseDto> uses)
        {
            if (uses.Count == 0) return null;
            var at = " This item has opening stock at " + string.Join(", ", uses.Select(u => u.LocationName)) + ".";
            if (dto.Kind != old.Kind || dto.MaintainStock != old.MaintainStock) return "Maintain stock cannot be changed." + at;
            if (dto.TrackBatch != old.TrackBatch) return "Track batch cannot be changed." + at;
            if (dto.TrackSerial != old.TrackSerial) return "Track serial numbers cannot be changed." + at;
            if (dto.BaseUnitId != old.BaseUnitId) return "The base unit cannot be changed." + at;
            if (dto.TrackExpiry && !old.TrackExpiry && uses.Any(u => u.NoExpiry > 0))
                return "Type the expiry date of every batch in the opening stock first." + at;
            return null;
        }
    }
}
