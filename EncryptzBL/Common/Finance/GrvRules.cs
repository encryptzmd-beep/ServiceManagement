using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Goods Received (voucher type 12, ProjectDB 95): what is checked before the save and the line value. The procedure checks
    /// again what needs the database (order lines and pending, items, units, godowns); the stock engine checks batch, serial numbers
    /// and negative stock.
    /// </summary>
    public static class GrvRules
    {
        public const int GoodsReceived = 12;
        public const int MaxLines = 200;
        public const int MaxSerials = 1000;

        public const byte StateNotBilled = 1, StateCancelled = 3, StateBilled = 5, StatePartly = 6;

        public static string StateName(byte state) => state switch
        {
            StateCancelled => "Cancelled",
            StateBilled => "Billed",
            StatePartly => "Partly billed",
            _ => "Not billed",
        };

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(GrvDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Choose the date the goods came.";
            if (dto.VoucherDate.Value.Date > today.Date) return "Goods cannot be received on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the supplier: an active customer or supplier ledger.";
            if (dto.GodownId is null or <= 0) return "Choose the godown the goods go into.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.Reference?.Length > 50) return "The vehicle / LR number is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PartyRefNo?.Length > 40) return "The challan number is at most 40 characters.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The challan date is after the date the goods came.";

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"A GRV has at most {MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type the quantity received.";
                if (i.Rate < 0 || i.DiscountPct < 0 || i.DiscountPct > 100) return $"Line {n + 1}: the rate is 0 or more, the discount 0 to 100%.";
                if (i.UnitId <= 0) return $"Line {n + 1}: choose a unit.";
                if (i.Factor <= 0) i.Factor = 1;
                if (i.GodownId is <= 0) i.GodownId = null;
                if (i.SourceItemId is <= 0) i.SourceItemId = null;
                i.LineNote = Clean(i.LineNote);
                if (i.LineNote?.Length > 200) return $"Line {n + 1}: the note is at most 200 characters.";
                i.BatchNo = Clean(i.BatchNo);
                if (i.BatchNo?.Length > 40) return $"Line {n + 1}: the batch number is at most 40 characters.";
                i.Serials = (i.Serials ?? new()).Select(s => s?.Trim() ?? "").Where(s => s.Length > 0).ToList();
                if (i.Serials.Count > MaxSerials) return $"Line {n + 1}: at most {MaxSerials} serial numbers.";
                if (i.Serials.Any(s => s.Length > 60)) return $"Line {n + 1}: a serial number is at most 60 characters.";
                var twice = i.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} is typed twice.";
                i.Taxable = OrderRules.LineTaxable(i.Qty, i.Rate, i.DiscountPct);
                i.Amount = i.Taxable;
            }
            var all = dto.Items.SelectMany(i => i.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (all != null) return $"Serial number {all.Key} is typed twice.";
            dto.Amount = dto.Items.Sum(i => i.Amount);
            return null;
        }

        public static string ItemsJson(IEnumerable<GrvItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                sourceItemId = i.SourceItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor,
                rate = i.Rate, discountPct = i.DiscountPct, taxable = i.Taxable, batchNo = i.BatchNo,
                expiryDate = i.ExpiryDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), lineNote = i.LineNote, serials = i.Serials,
            }));

        /// <summary>The warnings text of the procedure (one per line) as a list.</summary>
        public static List<string> Warnings(string? text)
            => string.IsNullOrWhiteSpace(text) ? new() : text.Split('\n').Select(s => s.Trim()).Where(s => s.Length > 0).ToList();

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
