using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Sales Invoice (voucher type 1, ProjectDB 98): what is checked before the save, the GST lines (rates may include GST),
    /// the charges shared over the lines by value (they take the GST of the items), and the ledger lines. The procedure checks
    /// again what needs the database (items, units, godowns, batches, the credit limit, the receipt series); the stock engine
    /// checks that each serial number is in stock where it goes out, and negative stock.
    ///
    /// Posting: Dr the customer (the invoice amount, a New ref on a bill-wise customer), Cr the sales ledger (the items' taxable
    /// value), Cr each charge ledger, Cr CGST / SGST / IGST / Cess (output tax), Cr / Dr Round Off. Money received with it:
    /// a linked Receipt, Dr cash or bank, Cr the customer against this bill.
    /// </summary>
    public static class SalesInvoiceRules
    {
        public const int SalesInvoice = 1, Receipt = 3;
        public const int MaxLines = 200, MaxCharges = 20, MaxSerials = 1000;
        public const byte Warn = 1, Block = 2;
        public static readonly byte[] Instruments = { 1, 2, 3, 4, 5, 9 };

        private static decimal Paise(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);
        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        /// <summary>Trims the text, drops empty lines, checks what needs no database; null = fine.</summary>
        public static string? Prepare(SalesInvoiceDto dto, DateTime today)
        {
            if (dto == null) return "Nothing to save.";
            if (dto.VoucherDate == null) return "Enter the date.";
            if (dto.VoucherDate.Value.Date > today.Date) return "An invoice cannot be on a future date.";
            if (dto.PartyLedgerId is null or <= 0) return "Choose the customer: an active customer or supplier ledger.";
            dto.Reference = Clean(dto.Reference);
            dto.Narration = Clean(dto.Narration);
            dto.PartyRefNo = Clean(dto.PartyRefNo);
            dto.ManualNo = Clean(dto.ManualNo);
            dto.PlaceOfSupply = Clean(dto.PlaceOfSupply);
            dto.ReceivedRef = Clean(dto.ReceivedRef);
            if (dto.PartyRefNo?.Length > 40) return "The customer's order number is at most 40 characters.";
            if (dto.PartyRefDate.HasValue && dto.PartyRefDate.Value.Date > dto.VoucherDate.Value.Date) return "The customer's order date cannot be after the invoice date.";
            if (dto.DueDate.HasValue && dto.DueDate.Value.Date < dto.VoucherDate.Value.Date) return "The due date is before the invoice date.";
            if (dto.Reference?.Length > 50) return "The reference is at most 50 characters.";
            if (dto.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (dto.PlaceOfSupply != null && !GstEngine.IsStateCode(dto.PlaceOfSupply)) return $"Place of supply {dto.PlaceOfSupply} is not a state code.";
            if (dto.GodownId is <= 0) dto.GodownId = null;
            if (dto.ItemLedgerId is <= 0) dto.ItemLedgerId = null;
            if (dto.SalesmanId is <= 0) dto.SalesmanId = null;
            if (dto.ShipToAddressId is <= 0) dto.ShipToAddressId = null;

            // money received now
            dto.ReceivedAmount = Paise(dto.ReceivedAmount);
            if (dto.ReceivedAmount < 0) return "Received now cannot be below 0.";
            if (dto.ReceivedAmount == 0) { dto.ReceivedLedgerId = null; dto.ReceivedInstrument = null; dto.ReceivedRef = null; }
            else
            {
                if (dto.ReceivedLedgerId is null or <= 0) return "Received now: choose the cash or bank ledger it went into.";
                if (dto.ReceivedInstrument is { } ins && !Instruments.Contains(ins)) return "Choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.";
                if (dto.ReceivedRef?.Length > 30) return "The reference of the money received is at most 30 characters.";
            }

            dto.Items = (dto.Items ?? new()).Where(i => i != null && (i.ItemId > 0 || i.Qty != 0)).ToList();
            if (dto.Items.Count == 0) return "Add at least one item.";
            if (dto.Items.Count > MaxLines) return $"An invoice has at most {MaxLines} lines.";
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (i.ItemId <= 0) return $"Line {n + 1}: choose an item.";
                if (i.Qty <= 0) return $"Line {n + 1}: type the quantity.";
                if (i.Rate <= 0) return $"Line {n + 1}: type the selling rate (above 0).";
                if (i.DiscountPct < 0 || i.DiscountPct > 100) return $"Line {n + 1}: the discount is 0 to 100%.";
                if (i.UnitId <= 0) return $"Line {n + 1}: choose a unit.";
                if (i.Factor <= 0) i.Factor = 1;
                i.FreeQty = 0;
                if (i.GodownId is <= 0) i.GodownId = null;
                if (i.SourceItemId is <= 0) i.SourceItemId = null;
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

            dto.Charges = (dto.Charges ?? new()).Where(c => c != null && (c.LedgerId > 0 || c.Amount != 0)).ToList();
            if (dto.Charges.Count > MaxCharges) return $"An invoice has at most {MaxCharges} charges.";
            for (var n = 0; n < dto.Charges.Count; n++)
            {
                var c = dto.Charges[n];
                if (c.LedgerId <= 0) return $"Charge {n + 1}: choose a ledger.";
                if (c.Amount <= 0) return $"Charge {n + 1}: type an amount above 0.";
                c.Amount = Paise(c.Amount);
                c.AddToCost = false;
            }
            return null;
        }

        /// <summary>The first pass of the GST engine (key = the line's index): the lines as typed, rates with or without GST.</summary>
        public static List<GstLineInput> GstLines(IReadOnlyList<SalesItemDto> items)
            => items.Select((i, n) => new GstLineInput
            {
                Key = n.ToString(CultureInfo.InvariantCulture), ItemId = i.ItemId, Qty = i.Qty, Rate = i.Rate, DiscountPercent = i.DiscountPct,
                RatesIncludeGst = i.RateIncludesGst, GstRateChoice = i.GstRateChoice,
            }).ToList();

        /// <summary>The taxable value of each line from the first pass (a refused line: 0).</summary>
        public static decimal[] Values(int count, GstResultDto first)
        {
            var v = new decimal[count];
            foreach (var l in first.Lines)
                if (int.TryParse(l.Key, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) && n >= 0 && n < count) v[n] = l.Taxable;
            return v;
        }

        /// <summary>
        /// The second pass when there are charges: each line's taxable value with its share of the charges, without GST, at the
        /// rate the first pass took (so the charges take the GST of the items they are shared over).
        /// </summary>
        public static List<GstLineInput> ChargeLines(IReadOnlyList<SalesItemDto> items, GstResultDto first, IReadOnlyList<decimal> values, IReadOnlyList<decimal> share)
        {
            var rates = first.Lines.Where(l => l.Key != null).ToDictionary(l => l.Key!, l => l.HsnRate);
            return items.Select((i, n) =>
            {
                var key = n.ToString(CultureInfo.InvariantCulture);
                return new GstLineInput
                {
                    Key = key, ItemId = i.ItemId, Qty = i.Qty, Rate = i.Qty == 0 ? 0 : (values[n] + share[n]) / i.Qty, Discount = 0, RatesIncludeGst = false,
                    GstRateChoice = rates.GetValueOrDefault(key) ?? items[n].GstRateChoice,
                };
            }).ToList();
        }

        /// <summary>
        /// Works the invoice out from the engine's result: the line taxes and amounts, totals and the ledger lines.
        /// <paramref name="first"/>: the first pass (the gross and discount as typed); <paramref name="gst"/>: the final one.
        /// </summary>
        public static (SalesInvoiceComputedDto Bill, List<PurchaseLedgerLine> Ledger) Apply(SalesInvoiceDto dto, GstResultDto first, GstResultDto gst, IReadOnlyList<decimal> share)
        {
            var bill = new SalesInvoiceComputedDto
            {
                TaxMode = gst.TaxMode, PlaceOfSupply = gst.PlaceOfSupply, InterState = gst.InterState, Hsn = gst.Hsn, DocKind = gst.DocKind == 0 ? null : gst.DocKind,
                Gstr1Table = gst.Gstr1Table, InvoiceNote = gst.InvoiceNote,
                Warnings = first.Warnings.Concat(gst.Warnings).Distinct().ToList(), Problems = first.Problems.Concat(gst.Problems).Distinct().ToList(),
            };
            var byKey = gst.Lines.Where(l => l.Key != null).ToDictionary(l => l.Key!, l => l);
            var typed = first.Lines.Where(l => l.Key != null).ToDictionary(l => l.Key!, l => l);
            decimal items = 0;
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                var key = n.ToString(CultureInfo.InvariantCulture);
                byKey.TryGetValue(key, out var g);
                typed.TryGetValue(key, out var t);
                var charged = g?.Charged ?? false;
                i.ChargeShare = share[n];
                i.Taxable = g?.Taxable ?? 0;
                PurchaseRules.TakeRate(i, g, t);
                i.Cgst = charged ? g!.Cgst : 0;
                i.Sgst = charged ? g!.Sgst : 0;
                i.Igst = charged ? g!.Igst : 0;
                i.Cess = charged ? g!.Cess : 0;
                i.Amount = i.Taxable + i.Cgst + i.Sgst + i.Igst + i.Cess;
                items += i.Taxable - share[n];
                bill.Gross += t?.Gross ?? Paise(i.Qty * i.Rate);
                bill.Discount += t?.Discount ?? 0;
            }
            bill.Items = dto.Items;
            bill.Charges = dto.Charges.Sum(c => c.Amount);
            bill.Taxable = gst.Taxable;
            bill.Cgst = gst.Cgst; bill.Sgst = gst.Sgst; bill.Igst = gst.Igst; bill.Cess = gst.Cess;
            bill.RoundOff = gst.RoundOff;
            bill.Total = gst.Total;

            var ledger = new List<PurchaseLedgerLine>();
            void Add(int? id, string? key, string side, decimal amount)
            {
                if (amount == 0) return;
                if (amount < 0) { side = side == "D" ? "C" : "D"; amount = -amount; }
                ledger.Add(new PurchaseLedgerLine { LedgerId = id, LedgerKey = key, DrCr = side, Amount = amount });
            }
            Add(null, PurchaseRules.ItemsKey, "C", items);
            foreach (var c in dto.Charges) Add(c.LedgerId, null, "C", c.Amount);
            Add(null, PurchaseRules.Cgst, "C", gst.Cgst);
            Add(null, PurchaseRules.Sgst, "C", gst.Sgst);
            Add(null, PurchaseRules.Igst, "C", gst.Igst);
            Add(null, PurchaseRules.Cess, "C", gst.Cess);
            Add(null, PurchaseRules.RoundOff, "C", gst.RoundOff);
            return (bill, ledger);
        }

        /// <summary>The customer's debit (the invoice amount) + Dr − Cr of the ledger lines: 0 when balanced.</summary>
        public static decimal Difference(IEnumerable<PurchaseLedgerLine> ledger, decimal amount)
            => amount + ledger.Sum(l => l.DrCr == "D" ? l.Amount : -l.Amount);

        /// <summary>The credit limit rule of a customer: its own (1 Warn, 2 Block), else the setting Party.CreditLimitMode.</summary>
        public static byte CreditMode(byte? ledgerMode, string? setting)
            => ledgerMode is Warn or Block ? ledgerMode.Value : string.Equals(setting?.Trim(), "Block", StringComparison.OrdinalIgnoreCase) ? Block : Warn;

        /// <summary>The words shown when the customer goes over the credit limit; null when within it (or no limit).</summary>
        public static string? OverLimit(string? party, decimal? limit, decimal after, byte mode)
        {
            if (limit is not > 0 || after <= limit.Value) return null;
            var over = (after - limit.Value).ToString("N2", CultureInfo.GetCultureInfo("en-IN"));
            var lim = limit.Value.ToString("N2", CultureInfo.GetCultureInfo("en-IN"));
            return mode == Block ? $"{party} is over the credit limit of {lim} by {over} (Block)." : $"{party} goes over the credit limit of {lim} by {over}.";
        }

        /// <summary>The receipt series the money received is numbered in: the person's default, else the branch default, else the first; never one numbered by hand.</summary>
        public static VoucherSeriesRow? ReceiptSeries(IEnumerable<VoucherSeriesRow> series)
        {
            var auto = series.Where(s => s.Method != 3).ToList();
            return auto.FirstOrDefault(s => s.IsUserDefault) ?? auto.FirstOrDefault(s => s.IsDefault) ?? auto.FirstOrDefault();
        }

        public static string ItemsJson(IEnumerable<SalesItemDto> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                sourceItemId = i.SourceItemId, itemId = i.ItemId, godownId = i.GodownId, qty = i.Qty, unitId = i.UnitId, factor = i.Factor, rate = i.Rate, rateIncludesGst = i.RateIncludesGst,
                discountPct = i.DiscountPct, chargeShare = i.ChargeShare, taxable = i.Taxable, gstRate = i.GstRate, cgst = i.Cgst, sgst = i.Sgst, igst = i.Igst,
                cess = i.Cess, amount = i.Amount, batchNo = i.BatchNo, lineNote = i.LineNote, serials = i.Serials,
            }));

        public static string ChargesJson(IEnumerable<PurchaseChargeDto> charges)
            => System.Text.Json.JsonSerializer.Serialize(charges.Select(c => new { ledgerId = c.LedgerId, amount = c.Amount }));

        /// <summary>A receipt saved with an invoice is changed and cancelled there only.</summary>
        public static string ReceiptElsewhere(string? receiptNo, string? invoiceNo)
            => $"{receiptNo} is the money received with invoice {invoiceNo}: change or cancel it on Finance › Vouchers › Sales Invoice.";
    }
}
