using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Purchase Return (Debit Note with items, voucher type 8, ProjectDB 97): what is checked before the save, the bill's rate
    /// kept on the lines that go back on a bill, and the ledger lines (the purchase's, the other way round).
    ///
    /// Posting: Dr the supplier (the return amount; bill-wise: taken off the bills, the rest On account), Cr the purchase ledger
    /// (the items' value, plus GST that could not be taken as credit), Cr CGST / SGST / IGST / Cess (the input credit taken back),
    /// Dr GST RCM Payable (reverse-charge tax), Cr / Dr Round Off.
    /// </summary>
    public static class PurchaseReturnRules
    {
        public const int DebitNote = PurchaseReturnTypes.DebitNote;
        public const byte GoodsReturned = 1, DamagedShort = 4, Other = 5, WrongItem = 6;
        public static readonly IReadOnlyList<byte> Reasons = new[] { GoodsReturned, DamagedShort, WrongItem, Other };

        public static string ReasonName(byte? r) => r switch
        {
            GoodsReturned => "Goods returned", DamagedShort => "Damaged / short", WrongItem => "Wrong item", Other => "Other", _ => "",
        };

        private static decimal Paise(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(PurchaseReturnDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Enter the date.";
            if (dto.VoucherDate.Value.Date > today.Date) return "A purchase return cannot be on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the supplier: an active customer or supplier ledger.";
            if (dto.NoteReason is not { } reason || !Reasons.Contains(reason)) return "Choose the reason for the return.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            dto.PlaceOfSupply = Clean(dto.PlaceOfSupply);
            if (dto.PartyRefNo?.Length > 40) return "The supplier's credit note number is at most 40 characters.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefNo == null) return "Type the supplier's credit note number with its date.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The supplier's credit note date cannot be after the return date.";
            if (dto.Reference?.Length > 50) return "The reference is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PlaceOfSupply != null && !GstEngine.IsStateCode(dto.PlaceOfSupply)) return $"Place of supply {dto.PlaceOfSupply} is not a state code.";
            if (dto.GodownId is <= 0) dto.GodownId = null;
            if (dto.ItemLedgerId is <= 0) dto.ItemLedgerId = null;
            dto.Charges = new();
            dto.DueDate = null;

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > PurchaseRules.MaxLines) return $"A purchase return has at most {PurchaseRules.MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type the quantity.";
                if (i.SourceItemId is <= 0) i.SourceItemId = null;
                if (i.SourceItemId == null && i.Rate <= 0) return $"Line {n + 1}: type the rate (above 0).";
                if (i.DiscountPct < 0 || i.DiscountPct > 100) return $"Line {n + 1}: the discount is 0 to 100%.";
                if (i.UnitId <= 0) return $"Line {n + 1}: choose a unit.";
                if (i.Factor <= 0) i.Factor = 1;
                i.FreeQty = 0;
                if (i.GodownId is <= 0) i.GodownId = null;
                i.LineNote = Clean(i.LineNote);
                if (i.LineNote?.Length > 200) return $"Line {n + 1}: the note is at most 200 characters.";
                i.BatchNo = Clean(i.BatchNo);
                if (i.BatchNo?.Length > 40) return $"Line {n + 1}: the batch number is at most 40 characters.";
                i.Serials = (i.Serials ?? new()).Select(s => s?.Trim() ?? "").Where(s => s.Length > 0).ToList();
                if (i.Serials.Count > PurchaseRules.MaxSerials) return $"Line {n + 1}: at most {PurchaseRules.MaxSerials} serial numbers.";
                var twice = i.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} is picked twice.";
            }
            var all = dto.Items.SelectMany(i => i.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (all != null) return $"Serial number {all.Key} is picked twice.";

            if (dto.Allocations != null)
            {
                dto.Allocations = dto.Allocations.Where(a => a != null && a.AllocType == 1 && a.Amount != 0).ToList();
                foreach (var a in dto.Allocations)
                {
                    if (a.Amount < 0) return "The amount taken off a bill cannot be below 0.";
                    if ((a.AgainstAllocationId is > 0) == (a.OpeningBillId is > 0)) return "Choose each bill to take it off.";
                    a.Amount = Paise(a.Amount);
                }
            }
            return null;
        }

        /// <summary>A line from a bill keeps the bill's unit, rate and discount (whatever was sent).</summary>
        public static string? TakeFromBill(PurchaseItemDto line, int lineNo, ReturnSourceLine? source)
        {
            if (line.SourceItemId == null) return null;
            if (source == null) return $"Line {lineNo}: the bill line was not found.";
            if (source.ItemId != line.ItemId) return $"Line {lineNo}: the item is not the one on the bill.";
            line.UnitId = source.UnitId;
            line.Factor = source.Factor;
            line.Rate = source.Rate;
            line.DiscountPct = source.DiscountPct;
            return null;
        }

        /// <summary>
        /// The lines that go back on a bill keep the bill's GST rate: where the engine took another rate (the HSN rate changed since),
        /// the line's tax is worked out again at the bill's rate, and the totals, round off and HSN summary follow.
        /// <paramref name="billRates"/>: line key → the bill line's GST rate.
        /// </summary>
        public static void KeepBillRates(GstResultDto gst, IReadOnlyDictionary<string, decimal> billRates)
        {
            var changed = false;
            foreach (var l in gst.Lines)
            {
                if (l.Key == null || !billRates.TryGetValue(l.Key, out var rate) || l.GstRate == rate) continue;
                if (l.Cgst + l.Sgst + l.Igst == 0 && l.GstRate == 0 && !l.Charged && !l.ReverseCharge) continue;   // not taxed here (exempt, no GST)
                l.GstRate = rate;
                if (gst.InterState) { l.Igst = Paise(l.Taxable * rate / 100m); l.Cgst = 0; l.Sgst = 0; }
                else { var half = Paise(l.Taxable * rate / 200m); l.Cgst = half; l.Sgst = half; l.Igst = 0; }
                l.Total = l.Taxable + (l.Charged ? l.Cgst + l.Sgst + l.Igst + l.Cess : 0);
                changed = true;
            }
            if (!changed) return;
            gst.Taxable = 0; gst.Cgst = 0; gst.Sgst = 0; gst.Igst = 0; gst.Cess = 0; gst.ReverseChargeTax = 0;
            foreach (var l in gst.Lines)
            {
                gst.Taxable += l.Taxable;
                if (l.Charged) { gst.Cgst += l.Cgst; gst.Sgst += l.Sgst; gst.Igst += l.Igst; gst.Cess += l.Cess; }
                else if (l.ReverseCharge) gst.ReverseChargeTax += l.Cgst + l.Sgst + l.Igst + l.Cess;
            }
            gst.Tax = gst.Cgst + gst.Sgst + gst.Igst + gst.Cess;
            gst.Gross = gst.Taxable + gst.Tax;
            gst.Total = GstEngine.RoundTotal(gst.Gross, gst.RoundingStep);
            gst.RoundOff = gst.Total - gst.Gross;
            gst.Hsn = gst.Lines.Where(l => !string.IsNullOrEmpty(l.HsnCode))
                .GroupBy(l => (l.HsnCode!, l.GstRate, l.CessPercent, l.ReverseCharge))
                .OrderBy(g => g.Key.Item1, StringComparer.Ordinal).ThenBy(g => g.Key.GstRate)
                .Select(g => new GstHsnRow
                {
                    HsnCode = g.Key.Item1, GstRate = g.Key.GstRate, CessPercent = g.Key.CessPercent, ReverseCharge = g.Key.ReverseCharge,
                    Qty = g.Sum(x => x.Qty), Taxable = g.Sum(x => x.Taxable),
                    Cgst = g.Sum(x => x.Cgst), Sgst = g.Sum(x => x.Sgst), Igst = g.Sum(x => x.Igst), Cess = g.Sum(x => x.Cess),
                }).ToList();
        }

        /// <summary>The purchase's ledger lines the other way round (the return takes back what the bill posted).</summary>
        public static List<PurchaseLedgerLine> Reverse(IEnumerable<PurchaseLedgerLine> ledger)
            => ledger.Select(l => new PurchaseLedgerLine { LedgerId = l.LedgerId, LedgerKey = l.LedgerKey, DrCr = l.DrCr == "D" ? "C" : "D", Amount = l.Amount }).ToList();

        /// <summary>Cr − Dr of the ledger lines with the supplier's debit: 0 when balanced.</summary>
        public static decimal Difference(IEnumerable<PurchaseLedgerLine> ledger, decimal amount)
            => ledger.Sum(l => l.DrCr == "C" ? l.Amount : -l.Amount) - amount;

        public static string ItemsJson(IEnumerable<PurchaseItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                sourceItemId = i.SourceItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor,
                rate = i.Rate, discountPct = i.DiscountPct, taxable = i.Taxable, gstRate = i.GstRate, cgst = i.Cgst, sgst = i.Sgst, igst = i.Igst,
                cess = i.Cess, amount = i.Amount, batchNo = i.BatchNo, expiryDate = i.ExpiryDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                lineNote = i.LineNote, serials = i.Serials,
            }));

        /// <summary>Null = let the procedure take it off the bills the lines came from.</summary>
        public static string? AllocationsJson(IEnumerable<ReturnAllocationDto>? allocations)
            => allocations == null ? null : System.Text.Json.JsonSerializer.Serialize(allocations.Select(a => new
            {
                againstAllocationId = a.AgainstAllocationId, openingBillId = a.OpeningBillId, amount = a.Amount,
            }));

        /// <summary>A bill with returns is not changed or cancelled (the returns go back on its lines); null = none.</summary>
        public static string? HasReturns(string? billNo, IReadOnlyCollection<GrvBillDto>? returns)
            => returns is not { Count: > 0 } ? null
            : $"{billNo} has returns ({string.Join(", ", returns.Select(r => r.VoucherNo))}): cancel the return first.";

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    /// <summary>The bill line a return line goes back on: what the return keeps from it.</summary>
    public sealed class ReturnSourceLine
    {
        public int VoucherItemId { get; set; }
        public int ItemId { get; set; }
        public int UnitId { get; set; }
        public decimal Factor { get; set; }
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        public decimal? GstRate { get; set; }
    }
}
