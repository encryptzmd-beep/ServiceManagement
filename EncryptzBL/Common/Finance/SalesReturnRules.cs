using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Sales Return (Credit Note with items, voucher type 7, ProjectDB 100): what is checked before the save, the invoice's rate kept
    /// on the lines that come back on an invoice, and the ledger lines (the sale's, the other way round).
    ///
    /// Posting: Cr the customer (the return amount; bill-wise: taken off the invoices, the rest On account), Dr the sales ledger
    /// (the items' taxable value), Dr CGST / SGST / IGST / Cess (the output tax taken back), Dr / Cr Round Off. The stock comes back in
    /// at the cost it went out at.
    /// </summary>
    public static class SalesReturnRules
    {
        public const int CreditNote = SalesReturnTypes.CreditNote;
        public const int MaxLines = 200, MaxSerials = 1000;

        private static decimal Paise(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);
        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(SalesReturnDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Enter the date.";
            if (dto.VoucherDate.Value.Date > today.Date) return "A sales return cannot be on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the customer: an active customer or supplier ledger.";
            if (dto.NoteReason is not { } reason || !PurchaseReturnRules.Reasons.Contains(reason)) return "Choose the reason for the return.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            dto.PlaceOfSupply = Clean(dto.PlaceOfSupply);
            if (dto.PartyRefNo?.Length > 40) return "The customer's debit note number is at most 40 characters.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefNo == null) return "Type the customer's debit note number with its date.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The customer's debit note date cannot be after the return date.";
            if (dto.Reference?.Length > 50) return "The reference is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PlaceOfSupply != null && !GstEngine.IsStateCode(dto.PlaceOfSupply)) return $"Place of supply {dto.PlaceOfSupply} is not a state code.";
            if (dto.GodownId is <= 0) dto.GodownId = null;
            if (dto.ItemLedgerId is <= 0) dto.ItemLedgerId = null;
            dto.Charges = new();
            dto.DueDate = null;
            dto.SalesmanId = null;
            dto.ShipToAddressId = null;
            dto.ReceivedAmount = 0; dto.ReceivedLedgerId = null; dto.ReceivedInstrument = null; dto.ReceivedRef = null;

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"A sales return has at most {MaxLines} lines.";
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
                i.ChargeShare = 0;
                if (i.GodownId is <= 0) i.GodownId = null;
                i.LineNote = Clean(i.LineNote);
                if (i.LineNote?.Length > 200) return $"Line {n + 1}: the note is at most 200 characters.";
                i.BatchNo = Clean(i.BatchNo);
                if (i.BatchNo?.Length > 40) return $"Line {n + 1}: the batch number is at most 40 characters.";
                i.Serials = (i.Serials ?? new()).Select(s => s?.Trim() ?? "").Where(s => s.Length > 0).ToList();
                if (i.Serials.Count > MaxSerials) return $"Line {n + 1}: at most {MaxSerials} serial numbers.";
                var twice = i.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} is ticked twice.";
            }
            var all = dto.Items.SelectMany(i => i.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (all != null) return $"Serial number {all.Key} is ticked twice.";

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

        /// <summary>A line from an invoice keeps the invoice's unit, rate (with or without GST), discount and batch (whatever was sent).</summary>
        public static string? TakeFromInvoice(SalesItemDto line, int lineNo, SalesReturnSourceLine? source)
        {
            if (line.SourceItemId == null) return null;
            if (source == null) return $"Line {lineNo}: the invoice line was not found.";
            if (source.ItemId != line.ItemId) return $"Line {lineNo}: the item is not the one on the invoice.";
            line.UnitId = source.UnitId;
            line.Factor = source.Factor;
            line.Rate = source.Rate;
            line.RateIncludesGst = source.RateIncludesGst ?? false;
            line.DiscountPct = source.DiscountPct;
            line.BatchNo = source.BatchNo;
            return null;
        }

        /// <summary>The sale's ledger lines the other way round (the return takes back what the invoice posted).</summary>
        public static List<PurchaseLedgerLine> Reverse(IEnumerable<PurchaseLedgerLine> ledger) => PurchaseReturnRules.Reverse(ledger);

        /// <summary>Dr − Cr of the ledger lines with the customer's credit: 0 when balanced.</summary>
        public static decimal Difference(IEnumerable<PurchaseLedgerLine> ledger, decimal amount)
            => ledger.Sum(l => l.DrCr == "D" ? l.Amount : -l.Amount) - amount;

        /// <summary>What the customer owes after the return.</summary>
        public static decimal BalanceAfter(decimal balance, decimal total) => balance - total;

        public static string ItemsJson(IEnumerable<SalesItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                sourceItemId = i.SourceItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor,
                rate = i.Rate, rateIncludesGst = i.RateIncludesGst, discountPct = i.DiscountPct, taxable = i.Taxable, gstRate = i.GstRate,
                cgst = i.Cgst, sgst = i.Sgst, igst = i.Igst, cess = i.Cess, amount = i.Amount, batchNo = i.BatchNo,
                lineNote = i.LineNote, serials = i.Serials,
            }));

        /// <summary>An invoice with returns is not changed or cancelled (the returns come back on its lines); null = none.</summary>
        public static string? HasReturns(string? invoiceNo, IReadOnlyCollection<GrvBillDto>? returns)
            => returns is not { Count: > 0 } ? null
            : $"{invoiceNo} has returns ({string.Join(", ", returns.Select(r => r.VoucherNo))}): cancel the return first.";

        public static string ReasonName(byte? r) => PurchaseReturnRules.ReasonName(r);

        /// <summary>The GST rate of each line that comes back on an invoice (line key → the invoice line's rate).</summary>
        public static Dictionary<string, decimal> InvoiceRates(IReadOnlyList<SalesItemDto> items, IReadOnlyDictionary<int, SalesReturnSourceLine> sources)
        {
            var rates = new Dictionary<string, decimal>();
            for (var n = 0; n < items.Count; n++)
                if (items[n].SourceItemId is { } s && sources.TryGetValue(s, out var src) && src.GstRate is { } rate)
                    rates[n.ToString(CultureInfo.InvariantCulture)] = rate;
            return rates;
        }
    }
}
