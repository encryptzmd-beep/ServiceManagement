using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Delivery Note (voucher type 11, ProjectDB 99): what is checked before the save and the line value. The procedure checks again
    /// what needs the database (items, units, godowns, batches, serial numbers in stock); the stock engine checks the stock out when
    /// Stock reduces on is Despatch.
    /// </summary>
    public static class DeliveryNoteRules
    {
        public const int DeliveryNote = 11;
        public const int MaxLines = 200;
        public const int MaxSerials = 1000;

        public const byte StateNotInvoiced = 1, StateCancelled = 3, StateInvoiced = 5, StatePart = 6;

        public static string StateName(byte state) => state switch
        {
            StateCancelled => "Cancelled",
            StateInvoiced => "Invoiced",
            StatePart => "Part invoiced",
            _ => "Not invoiced",
        };

        /// <summary>Stock reduces on = Despatch: a new DC takes the stock out (the setting's default is Invoice).</summary>
        public static bool StockOutOnDespatch(string? reduceOn) => string.Equals(reduceOn?.Trim(), "Despatch", StringComparison.OrdinalIgnoreCase);

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(DeliveryNoteDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Enter the date.";
            if (dto.VoucherDate.Value.Date > today.Date) return "A delivery note cannot be on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the customer: an active customer or supplier ledger.";
            if (dto.GodownId is null or <= 0) return "Choose the godown the goods go from.";
            dto.Reference = Clean(dto.Reference);
            dto.TransportRef = Clean(dto.TransportRef);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.SalesmanId is <= 0) dto.SalesmanId = null;
            if (dto.ShipToAddressId is <= 0) dto.ShipToAddressId = null;
            if (dto.Reference?.Length > 50) return "The vehicle number is at most 50 characters.";
            if (dto.TransportRef?.Length > 60) return "The transporter / LR number is at most 60 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PartyRefNo?.Length > 40) return "The customer's order number is at most 40 characters.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The customer's order date cannot be after the delivery note date.";

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"A delivery note has at most {MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type the quantity.";
                if (i.Rate < 0 || i.DiscountPct < 0 || i.DiscountPct > 100) return $"Line {n + 1}: the rate is 0 or more, the discount 0 to 100%.";
                if (i.UnitId <= 0) return $"Line {n + 1}: choose a unit.";
                if (i.Factor <= 0) i.Factor = 1;
                if (i.GodownId is <= 0) i.GodownId = null;
                i.SourceItemId = null;
                i.LineNote = Clean(i.LineNote);
                if (i.LineNote?.Length > 200) return $"Line {n + 1}: the note is at most 200 characters.";
                i.BatchNo = Clean(i.BatchNo);
                if (i.BatchNo?.Length > 40) return $"Line {n + 1}: the batch number is at most 40 characters.";
                i.Serials = (i.Serials ?? new()).Select(s => s?.Trim() ?? "").Where(s => s.Length > 0).ToList();
                if (i.Serials.Count > MaxSerials) return $"Line {n + 1}: at most {MaxSerials} serial numbers.";
                if (i.Serials.Any(s => s.Length > 60)) return $"Line {n + 1}: a serial number is at most 60 characters.";
                var twice = i.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} is ticked twice.";
                i.Taxable = OrderRules.LineTaxable(i.Qty, i.Rate, i.DiscountPct);
                i.Amount = i.Taxable;
            }
            var all = dto.Items.SelectMany(i => i.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (all != null) return $"Serial number {all.Key} is ticked twice.";
            dto.Amount = dto.Items.Sum(i => i.Amount);
            return null;
        }

        public static string ItemsJson(IEnumerable<DeliveryNoteItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor, rate = i.Rate, rateIncludesGst = i.RateIncludesGst ?? false, discountPct = i.DiscountPct,
                taxable = i.Taxable, batchNo = i.BatchNo, lineNote = i.LineNote, serials = i.Serials,
            }));

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
