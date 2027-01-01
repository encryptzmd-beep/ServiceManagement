using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>A ledger line the bill posts: by id, or by system key (PURCHASE is the purchase ledger chosen).</summary>
    public sealed class PurchaseLedgerLine
    {
        public int? LedgerId { get; set; }
        public string? LedgerKey { get; set; }
        public string DrCr { get; set; } = "D";
        public decimal Amount { get; set; }
    }

    /// <summary>
    /// Purchase Invoice (voucher type 2, ProjectDB 96): what is checked before the save, the charges shared over the lines, the GST
    /// applied to the lines and the ledger lines. The procedure checks again what needs the database (GRV and order lines, items,
    /// units, godowns, the supplier's bill); the stock engine checks batch, serial numbers and negative stock.
    ///
    /// Posting: Dr the purchase ledger (the items' value, plus GST that cannot be taken as credit), Dr each charge ledger,
    /// Dr CGST / SGST / IGST / Cess (input credit, also of reverse-charge tax), Cr GST RCM Payable (reverse-charge tax),
    /// Dr / Cr Round Off, Cr the supplier (the bill amount, a New ref on a bill-wise supplier).
    /// </summary>
    public static class PurchaseRules
    {
        public const int Purchase = 2;
        public const int GoodsReceived = 12, PurchaseOrder = 10;
        public const int MaxLines = 200, MaxCharges = 20, MaxSerials = 1000;
        public const string ItemsKey = "ITEMS", Cgst = "CGST", Sgst = "SGST", Igst = "IGST", Cess = "CESS", RoundOff = "ROUND_OFF", RcmPayable = "RCM_PAYABLE";

        private static decimal Paise(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

        /// <summary>Qty × rate less the discount, as the GST engine works it out.</summary>
        public static decimal LineValue(decimal qty, decimal rate, decimal discountPct)
        {
            var gross = Paise(qty * rate);
            return gross - Paise(gross * discountPct / 100m);
        }

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(PurchaseDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Enter the date.";
            if (dto.VoucherDate.Value.Date > today.Date) return "A purchase cannot be on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the supplier: an active customer or supplier ledger.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            dto.PlaceOfSupply = Clean(dto.PlaceOfSupply);
            if (dto.PartyRefNo == null || dto.PartyRefDate == null) return "Type the supplier's bill number and date.";
            if (dto.PartyRefNo.Length > 40) return "The supplier's bill number is at most 40 characters.";
            if (dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The bill date cannot be after the voucher date.";
            if (dto.DueDate.HasValue && dto.DueDate.Value.Date < dto.PartyRefDate.Value.Date) return "The due date is before the bill date.";
            if (dto.Reference?.Length > 50) return "The reference is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PlaceOfSupply != null && !GstEngine.IsStateCode(dto.PlaceOfSupply)) return $"Place of supply {dto.PlaceOfSupply} is not a state code.";
            if (dto.GodownId is <= 0) dto.GodownId = null;
            if (dto.ItemLedgerId is <= 0) dto.ItemLedgerId = null;

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"A purchase has at most {MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type the quantity.";
                if (i.FreeQty < 0) return $"Line {n + 1}: the free quantity cannot be below 0.";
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
            }
            var all = dto.Items.SelectMany(i => i.Serials).GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (all != null) return $"Serial number {all.Key} is typed twice.";

            dto.Charges = (dto.Charges ?? new()).Where(c => c != null && (c.LedgerId > 0 || c.Amount != 0)).ToList();
            if (dto.Charges.Count > MaxCharges) return $"A purchase has at most {MaxCharges} charges.";
            for (var n = 0; n < dto.Charges.Count; n++)
            {
                var c = dto.Charges[n];
                if (c.LedgerId <= 0) return $"Charge {n + 1}: choose a ledger.";
                if (c.Amount <= 0) return $"Charge {n + 1}: type an amount above 0.";
                c.Amount = Paise(c.Amount);
            }
            return null;
        }

        /// <summary>
        /// The charges shared over the item lines by value (the last line takes what rounding leaves). Per line: the whole share
        /// and the part of charges added to the cost. Null when there are charges but no line has a value.
        /// </summary>
        public static (decimal[] Share, decimal[] CostShare)? ShareCharges(IReadOnlyList<decimal> values, IReadOnlyList<PurchaseChargeDto> charges)
        {
            var share = new decimal[values.Count];
            var cost = new decimal[values.Count];
            if (charges.Count == 0) return (share, cost);
            var total = values.Sum();
            if (total <= 0) return null;
            var last = -1;
            for (var k = 0; k < values.Count; k++) if (values[k] > 0) last = k;
            foreach (var c in charges)
            {
                var left = c.Amount;
                for (var k = 0; k < values.Count; k++)
                {
                    if (values[k] <= 0) continue;
                    var part = k == last ? left : Paise(c.Amount * values[k] / total);
                    left -= part;
                    share[k] += part;
                    if (c.AddToCost) cost[k] += part;
                }
            }
            return (share, cost);
        }

        /// <summary>The lines for the GST engine (key = the line's index): the value with the charge share, rates without GST.</summary>
        public static List<GstLineInput> GstLines(IReadOnlyList<PurchaseItemDto> items, IReadOnlyList<decimal> values, IReadOnlyList<decimal> share, bool reverseCharge)
            => items.Select((i, n) => new GstLineInput
            {
                Key = n.ToString(CultureInfo.InvariantCulture), ItemId = i.ItemId, Qty = i.Qty,
                Rate = i.Qty == 0 ? 0 : (values[n] + share[n]) / i.Qty, Discount = 0, RatesIncludeGst = false, ReverseCharge = reverseCharge,
                GstRateChoice = i.GstRateChoice,
            }).ToList();

        /// <summary>The GST rate of a line, or the rates it can take, from the engine's result (no rate while one has to be chosen).</summary>
        public static void TakeRate(PurchaseItemDto item, GstLineResult? final, GstLineResult? typed)
        {
            item.GstRate = final is { NeedsRate: false } ? final.GstRate : null;
            item.GstRates = typed?.GstRates ?? new();
            item.GstRateAuto = typed?.GstRateAuto;
            item.GstRateAutoBy = typed?.GstRateAutoBy;
        }

        /// <summary>
        /// Works the bill out from the engine's result: the line taxes and amounts, stock values, totals and the ledger lines.
        /// <paramref name="stockKeeps"/>: per line, the item keeps stock (goods with stock).
        /// </summary>
        public static (PurchaseComputedDto Bill, List<PurchaseLedgerLine> Ledger) Apply(PurchaseDto dto, GstResultDto gst, IReadOnlyList<decimal> values,
            IReadOnlyList<decimal> share, IReadOnlyList<decimal> costShare, IReadOnlyList<bool> stockKeeps)
        {
            var bill = new PurchaseComputedDto
            {
                TaxMode = gst.TaxMode, PlaceOfSupply = gst.PlaceOfSupply, InterState = gst.InterState, Hsn = gst.Hsn,
                Warnings = gst.Warnings.ToList(), Problems = gst.Problems.ToList(),
            };
            decimal itemsDebit = 0, cgst = 0, sgst = 0, igst = 0, cess = 0, rcm = 0;
            var byKey = gst.Lines.Where(l => l.Key != null).ToDictionary(l => l.Key!, l => l);
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                var key = n.ToString(CultureInfo.InvariantCulture);
                byKey.TryGetValue(key, out var g);
                var taxable = g?.Taxable ?? values[n] + share[n];
                var tax = g == null ? 0 : g.Cgst + g.Sgst + g.Igst + g.Cess;
                var eligible = g?.ItcEligible ?? false;
                i.ChargeShare = share[n];
                i.Taxable = taxable;
                TakeRate(i, g, g);
                var charged = g?.Charged ?? false;
                i.Cgst = charged ? g!.Cgst : 0;
                i.Sgst = charged ? g!.Sgst : 0;
                i.Igst = charged ? g!.Igst : 0;
                i.Cess = charged ? g!.Cess : 0;
                i.Amount = taxable + (charged ? tax : 0);
                // what cannot be taken as credit is part of the cost
                var lost = eligible ? 0 : tax;
                i.StockValue = stockKeeps[n] ? taxable - share[n] + costShare[n] + lost : null;
                itemsDebit += taxable - share[n] + lost;
                if (g != null && eligible) { cgst += g.Cgst; sgst += g.Sgst; igst += g.Igst; cess += g.Cess; }
                if (g is { ReverseCharge: true }) rcm += tax;
                bill.Gross += Paise(i.Qty * i.Rate);
                bill.Discount += Paise(i.Qty * i.Rate) - values[n];
            }
            bill.Items = dto.Items;
            bill.Charges = dto.Charges.Sum(c => c.Amount);
            bill.Taxable = gst.Taxable;
            bill.Cgst = gst.Cgst; bill.Sgst = gst.Sgst; bill.Igst = gst.Igst; bill.Cess = gst.Cess;
            bill.ReverseChargeTax = gst.ReverseChargeTax;
            bill.RoundOff = gst.RoundOff;
            bill.Total = gst.Total;

            var ledger = new List<PurchaseLedgerLine>();
            void Add(int? id, string? key, string side, decimal amount)
            {
                if (amount == 0) return;
                if (amount < 0) { side = side == "D" ? "C" : "D"; amount = -amount; }
                ledger.Add(new PurchaseLedgerLine { LedgerId = id, LedgerKey = key, DrCr = side, Amount = amount });
            }
            Add(null, ItemsKey, "D", itemsDebit);
            foreach (var c in dto.Charges) Add(c.LedgerId, null, "D", c.Amount);
            Add(null, Cgst, "D", cgst);
            Add(null, Sgst, "D", sgst);
            Add(null, Igst, "D", igst);
            Add(null, Cess, "D", cess);
            Add(null, RcmPayable, "C", rcm);
            Add(null, RoundOff, "D", bill.RoundOff);
            return (bill, ledger);
        }

        /// <summary>Dr − Cr of the ledger lines with the supplier's credit: 0 when balanced.</summary>
        public static decimal Difference(IEnumerable<PurchaseLedgerLine> ledger, decimal billAmount)
            => ledger.Sum(l => l.DrCr == "D" ? l.Amount : -l.Amount) - billAmount;

        public static string ItemsJson(IEnumerable<PurchaseItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                sourceItemId = i.SourceItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, freeQty = i.FreeQty, unitId = i.UnitId,
                factor = i.Factor, rate = i.Rate, discountPct = i.DiscountPct, chargeShare = i.ChargeShare, taxable = i.Taxable, gstRate = i.GstRate,
                cgst = i.Cgst, sgst = i.Sgst, igst = i.Igst, cess = i.Cess, amount = i.Amount, stockValue = i.StockValue, batchNo = i.BatchNo,
                expiryDate = i.ExpiryDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), lineNote = i.LineNote, serials = i.Serials,
            }));

        public static string ChargesJson(IEnumerable<PurchaseChargeDto> charges)
            => System.Text.Json.JsonSerializer.Serialize(charges.Select(c => new { ledgerId = c.LedgerId, amount = c.Amount, addToCost = c.AddToCost }));

        public static string LedgerJson(IEnumerable<PurchaseLedgerLine> ledger)
            => System.Text.Json.JsonSerializer.Serialize(ledger.Select(l => new { ledgerId = l.LedgerId, ledgerKey = l.LedgerKey, drCr = l.DrCr, amount = l.Amount }));

        public static string GstJson(IEnumerable<GstHsnRow> rows)
            => System.Text.Json.JsonSerializer.Serialize(rows.Select(r => new
            {
                hsnCode = r.HsnCode, gstRate = r.GstRate, cessPercent = r.CessPercent, reverseCharge = r.ReverseCharge, qty = r.Qty,
                taxable = r.Taxable, cgst = r.Cgst, sgst = r.Sgst, igst = r.Igst, cess = r.Cess,
            }));

        /// <summary>The warnings text of the procedure (one per line) as a list.</summary>
        public static List<string> Warnings(string? text)
            => string.IsNullOrWhiteSpace(text) ? new() : text.Split('\n').Select(s => s.Trim()).Where(s => s.Length > 0).ToList();

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
