using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Purchase Order (voucher type 10, ProjectDB 94): what is checked before the save, the line arithmetic and the
    /// GST estimate put on the lines. The procedure checks again what needs the database (items, units, godowns, approval).
    /// </summary>
    public static class OrderRules
    {
        public const int PurchaseOrder = 10;
        public const int MaxLines = 200;

        public const byte StateOpen = 1, StateWaiting = 2, StateCancelled = 3, StateClosed = 4, StateReceived = 5, StatePartly = 6;

        public static string StateName(byte state) => state switch
        {
            StateWaiting => "Waiting for approval",
            StateCancelled => "Cancelled",
            StateClosed => "Closed",
            StateReceived => "Received",
            StatePartly => "Partly received",
            _ => "Open",
        };

        /// <summary>Qty × rate less the discount, to the paisa.</summary>
        public static decimal LineTaxable(decimal qty, decimal rate, decimal discountPct)
            => Math.Round(qty * rate * (1 - discountPct / 100m), 2, MidpointRounding.AwayFromZero);

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(OrderDto dto)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Choose the order date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the supplier: an active customer or supplier ledger.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.Reference?.Length > 50) return "The quotation reference is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PartyRefNo?.Length > 40) return "The supplier's reference is at most 40 characters.";
            if (dto.DueDate == null) return "Enter the date the goods are due.";
            if (dto.DueDate.Value.Date < dto.VoucherDate.Value.Date) return "The due date is before the order date.";
            if (dto.CreditDays is < 0 or > 999) return "Payment terms are 0 to 999 days.";

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0 || i.Rate != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"An order has at most {MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type a quantity above 0.";
                if (i.Rate <= 0) return $"Line {n + 1}: type the rate (above 0).";   // an order of value 0 is refused
                if (i.DiscountPct < 0 || i.DiscountPct > 100) return $"Line {n + 1}: the discount is 0 to 100%.";
                if (i.UnitId <= 0) return $"Line {n + 1}: choose a unit.";
                if (i.Factor <= 0) i.Factor = 1;
                if (i.GodownId is <= 0) i.GodownId = null;
                i.LineNote = Clean(i.LineNote);
                if (i.LineNote?.Length > 200) return $"Line {n + 1}: the note is at most 200 characters.";
                if (i.DueDate.HasValue && i.DueDate.Value.Date < dto.VoucherDate.Value.Date) return $"Line {n + 1}: the due date is before the order date.";
                i.Taxable = LineTaxable(i.Qty, i.Rate, i.DiscountPct);
                i.GstRate = i.Cgst = i.Sgst = i.Igst = i.Cess = 0;
                i.Amount = i.Taxable;
            }
            return null;
        }

        /// <summary>The GST estimate of the engine (inward side) onto the lines, by line key (its index); the order's amount is the sum.</summary>
        public static void ApplyGst(OrderDto dto, GstResultDto? gst)
        {
            if (gst != null)
                foreach (var g in gst.Lines)
                {
                    if (!int.TryParse(g.Key, NumberStyles.Integer, CultureInfo.InvariantCulture, out var k) || k < 0 || k >= dto.Items.Count) continue;
                    var i = dto.Items[k];
                    i.Taxable = g.Taxable;
                    i.GstRate = g.GstRate;
                    // tax under reverse charge is not part of what the supplier is paid
                    var charged = g.Charged;
                    i.Cgst = charged ? g.Cgst : 0;
                    i.Sgst = charged ? g.Sgst : 0;
                    i.Igst = charged ? g.Igst : 0;
                    i.Cess = charged ? g.Cess : 0;
                    i.Amount = i.Taxable + i.Cgst + i.Sgst + i.Igst + i.Cess;
                }
            dto.Amount = dto.Items.Sum(i => i.Amount);
        }

        /// <summary>The lines for the GST engine (key = the line's index).</summary>
        public static List<GstLineInput> GstLines(OrderDto dto) => dto.Items.Select((i, n) => new GstLineInput
        {
            Key = n.ToString(CultureInfo.InvariantCulture), ItemId = i.ItemId, Qty = i.Qty, Rate = i.Rate, DiscountPercent = i.DiscountPct,
            GstRateChoice = i.GstRateChoice,
        }).ToList();

        public static string ItemsJson(IEnumerable<OrderItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                voucherItemId = i.VoucherItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor,
                rate = i.Rate, discountPct = i.DiscountPct, taxable = i.Taxable, gstRate = i.GstRate, cgst = i.Cgst, sgst = i.Sgst, igst = i.Igst,
                cess = i.Cess, amount = i.Amount, dueDate = i.DueDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), lineNote = i.LineNote,
            }));

        /// <summary>The reason of a send back, short-close or cancel: required, at most 200 characters; null = fine.</summary>
        public static string? Reason(string? reason, string missing)
        {
            var r = reason?.Trim();
            if (string.IsNullOrEmpty(r)) return missing;
            return r.Length > 200 ? "The reason is at most 200 characters." : null;
        }

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
