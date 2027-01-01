using System.Text.Json;
using System.Text.Json.Nodes;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Stock Journal (voucher type 13, ProjectDB 106): what is checked before the save. The procedure checks again what needs the
    /// database (godowns, items, decimals, the books lock); the stock engine checks the serial numbers and negative stock.
    /// </summary>
    public static class StockJournalRules
    {
        public const int StockJournal = StockCosting.StockJournalType;
        public const int MaxLines = 1000, MaxExtras = 50, MaxSerials = 5000;
        private const decimal MaxQty = 9_999_999_999m, MaxAmount = 999_999_999_999m;

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(StockJournalDto dto, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return "Goods cannot be used or made on a future date.";
            dto.DoneBy = Clean(dto.DoneBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.DoneBy?.Length > 100) return "Done by is at most 100 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";

            dto.Used = (dto.Used ?? new()).Where(l => l != null).ToList();
            dto.Made = (dto.Made ?? new()).Where(l => l != null).ToList();
            dto.Extras = (dto.Extras ?? new()).Where(e => e != null).ToList();
            if (dto.Used.Count + dto.Made.Count == 0) return "Add at least one item that is used or made.";
            if (dto.Used.Count + dto.Made.Count > MaxLines) return $"A stock journal has at most {MaxLines} lines.";
            if (dto.Used.Count > 0 && dto.FromGodownId <= 0) return "Choose the godown the goods are used from.";
            if (dto.Made.Count > 0 && dto.ToGodownId <= 0) return "Choose the godown the made goods go into.";
            foreach (var l in dto.Used) l.TypedRate = null;
            foreach (var l in dto.Used.Concat(dto.Made))
                if (Line(l) is { } bad) return bad;
            var both = dto.Made.FirstOrDefault(m => dto.Used.Any(u => u.ItemId == m.ItemId));
            if (both != null) return $"{Name(both)} is on both sides. An item is either used or made.";

            foreach (var e in dto.Extras)
            {
                e.Name = Clean(e.Name);
                e.Amount = Math.Round(e.Amount, 2, MidpointRounding.AwayFromZero);
                if (e.Name == null || e.Amount <= 0 || e.Amount > MaxAmount) return "Type what each extra cost is for, and an amount above 0.";
                if (e.Name.Length > 100) return "What an extra cost is for is at most 100 characters.";
            }
            if (dto.Extras.Count > MaxExtras) return $"At most {MaxExtras} extra costs.";
            if (dto.Made.Count > 0) { dto.Purpose = null; return null; }
            if (dto.Purpose is not (>= 1 and <= 4)) return "Nothing is made: choose what the goods are used for.";
            return dto.Extras.Count > 0 ? "Extra costs go into the goods made: add what was made." : null;
        }

        private static string Name(StockJournalLineDto l) => string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;

        private static string? Line(StockJournalLineDto l)
        {
            var name = Name(l);
            if (l.ItemId <= 0) return "Item not found.";
            l.BatchNo = Clean(l.BatchNo);
            if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
            if (l.ExpiryDate is { } e && e.Year is < 2000 or > 2200) return $"The expiry of {name} is not a date.";
            if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {name}.";
            if (l.TypedRate is { } r)
            {
                if (r < 0 || r > MaxAmount) return $"The cost of {name} is 0 or more.";
                l.TypedRate = Math.Round(r, 4, MidpointRounding.AwayFromZero);
            }
            l.Serials = (l.Serials ?? new()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList();
            if (l.Serials.Count > MaxSerials) return $"At most {MaxSerials} serial numbers on a line.";
            if (l.Serials.Any(s => s.Length > 60)) return $"A serial number of {name} is at most 60 characters.";
            var twice = l.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            return twice != null ? $"Serial number {twice.Key} of {name} is there twice." : null;
        }

        /// <summary>
        /// Someone who may not see costs saves: what they sent about costs is not used, and what is saved already stays
        /// (the typed cost of an item and batch, and the extra costs while something is made).
        /// </summary>
        public static void KeepCosts(StockJournalDto dto, StockJournalDto? saved)
        {
            dto.Made ??= new();
            foreach (var l in dto.Made)
                l.TypedRate = saved?.Made.FirstOrDefault(o => GodownTransferRules.Key(o.ItemId, o.BatchNo?.Trim()) == GodownTransferRules.Key(l.ItemId, l.BatchNo?.Trim()))?.TypedRate;
            dto.Extras = dto.Made.Count > 0 ? saved?.Extras.ToList() ?? new() : new();
        }

        /// <summary>
        /// Someone who may not see costs filled the journal from a BOM: the typed costs of its by-products and its extra costs
        /// (for the quantity made) come from the BOM, so that the made item costs the same whoever fills it.
        /// </summary>
        public static void TakeCosts(StockJournalDto dto, BomDto? bom)
        {
            dto.Made ??= new();
            var qty = bom == null ? 0 : dto.Made.Where(l => l.ItemId == bom.ItemId).Sum(l => l.Qty);
            if (bom == null || bom.Qty <= 0 || qty <= 0) return;
            foreach (var l in dto.Made)
                if (bom.ByProducts.FirstOrDefault(b => b.ItemId == l.ItemId) is { } by) l.TypedRate = by.UnitCost;
            dto.Extras = bom.Extras.Select(e => new StockJournalExtraDto { Name = e.Name, Amount = Math.Round(e.Amount * qty / bom.Qty, 2, MidpointRounding.AwayFromZero) })
                .Where(e => e.Amount > 0).ToList();
        }

        public static void HideCosts(StockJournalDto j)
        {
            foreach (var l in j.Used.Concat(j.Made)) l.UnitCost = l.Value = l.TypedRate = null;
            j.Extras.Clear();
        }

        /// <summary>A version of the history without its typed costs and extra costs; one that cannot be read shows nothing.</summary>
        public static void HideCosts(VoucherAuditDto a)
        {
            if (string.IsNullOrEmpty(a.Snapshot)) return;
            try
            {
                if (JsonNode.Parse(a.Snapshot) is not JsonObject o) { a.Snapshot = null; return; }
                o.Remove("extras");
                if (o["items"] is JsonArray items) foreach (var i in items.OfType<JsonObject>()) i.Remove("rate");
                a.Snapshot = o.ToJsonString();
            }
            catch (JsonException) { a.Snapshot = null; }
        }

        /// <summary>The lines as fin.sp_StockJournal_Save reads them.</summary>
        public static string LinesJson(IEnumerable<StockJournalLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new { itemId = l.ItemId, batchNo = l.BatchNo, expiryDate = l.ExpiryDate?.ToString("yyyy-MM-dd"), qty = l.Qty, rate = l.TypedRate, serials = l.Serials }));
        public static string ExtrasJson(IEnumerable<StockJournalExtraDto> extras) => JsonSerializer.Serialize(extras.Select(e => new { name = e.Name, amount = e.Amount }));

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
