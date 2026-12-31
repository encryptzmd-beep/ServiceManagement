using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// GSTR-1 (page 51): which table of the return a document belongs to, what the portal would refuse, and the JSON file.
    /// No database here. The GST portal has no published JSON schema: the file follows the one the offline tool makes.
    /// </summary>
    public static class Gstr1Rules
    {
        public const string B2B = "b2b", Sez = "sez", Deemed = "de", B2CL = "b2cl", Export = "exp", B2CS = "b2cs", Nil = "nil", Cdnr = "cdnr", Cdnur = "cdnur";
        /// <summary>The version of the returns offline tool the file says it was made with.</summary>
        public const string ToolVersion = "GST3.2.2";

        private static readonly (string Id, string Table, string Name, string Hint)[] All =
        {
            (B2B, "4A", "B2B: registered customers", "Invoice by invoice, by GST rate"),
            (Sez, "6B", "SEZ", "Invoice by invoice"),
            (Deemed, "6C", "Deemed exports", "Invoice by invoice"),
            (B2CL, "5", "B2C Large", "Other state, invoice above 1,00,000"),
            (Export, "6A", "Exports", "Invoice by invoice"),
            (B2CS, "7", "B2C Small", "Totals by state and GST rate"),
            (Nil, "8", "Nil rated, exempt, non-GST", "Totals"),
            (Cdnr, "9B", "Credit notes: registered", "Note by note"),
            (Cdnur, "9B", "Credit notes: unregistered", "Of B2C Large and exports only"),
        };
        public static bool IsSection(string? id) => All.Any(s => s.Id == id);

        private static readonly Regex NumberShape = new("^[A-Za-z0-9/-]{1,16}$", RegexOptions.Compiled);
        private static readonly Regex HsnShape = new("^([0-9]{4}|[0-9]{6}|[0-9]{8})$", RegexOptions.Compiled);
        private static readonly Regex PortShape = new("^[A-Z0-9]{6}$", RegexOptions.Compiled);
        private static readonly Regex BillShape = new("^[0-9]{3,7}$", RegexOptions.Compiled);

        /// <summary>An interstate sale to an unregistered customer above this is reported by itself (Notification 12/2024: 1 lakh from August 2024).</summary>
        public static decimal LargeLimit(DateTime date) => date < new DateTime(2024, 8, 1) ? 250000m : 100000m;

        /// <summary>The first and last day of the month, or of the quarter (April to June …) it is in; null when it is no month.</summary>
        public static (DateTime From, DateTime To)? Period(int ym, bool quarter)
        {
            int y = ym / 100, m = ym % 100;
            if (y is < 2017 or > 2100 || m is < 1 or > 12) return null;
            var from = new DateTime(y, quarter ? (m - 1) / 3 * 3 + 1 : m, 1);
            return (from, from.AddMonths(quarter ? 3 : 1).AddDays(-1));
        }

        // ── where a document goes ──

        public static byte Reg(Gstr1DocRow d) => GstEngine.RegOf((byte?)d.RegType, d.Gstin);
        public static byte Supply(Gstr1DocRow d) => d.SupplyType is >= 1 and <= 7 ? (byte)d.SupplyType : Reg(d) switch
        { GstEngine.RegOverseas => GstEngine.SupplyExportLut, GstEngine.RegSez => GstEngine.SupplySezIgst, _ => GstEngine.SupplyNormal };
        public static bool Registered(Gstr1DocRow d) => Reg(d) is GstEngine.RegRegular or GstEngine.RegComposition or GstEngine.RegSez or GstEngine.RegUin;
        private static bool IsNote(Gstr1DocRow d) => d.Kind is 2 or 4;
        private static bool IsExport(Gstr1DocRow d) => Supply(d) is GstEngine.SupplyExportLut or GstEngine.SupplyExportIgst;
        private static bool IsSez(Gstr1DocRow d) => Supply(d) is GstEngine.SupplySezLut or GstEngine.SupplySezIgst;
        /// <summary>An export or a supply to an SEZ, or a credit note of one.</summary>
        public static bool ZeroRated(Gstr1DocRow d) => IsExport(d) || IsSez(d);
        private static bool WithoutTax(Gstr1DocRow d) => Supply(d) is GstEngine.SupplyExportLut or GstEngine.SupplySezLut;
        private static string Pos(Gstr1DocRow d, string state) => GstEngine.IsStateCode(d.PlaceOfSupply) ? d.PlaceOfSupply! : state;

        /// <summary>The section of a line; <paramref name="state"/> is the state of the GSTIN that files.</summary>
        public static string SectionOf(Gstr1DocRow d, Gstr1LineRow l, string state)
        {
            var note = IsNote(d);
            if (IsExport(d)) return note ? Cdnur : Export;
            // exempt goods to an SEZ stay on its invoice (rate 0); on any other document they are table 8
            if (l.Taxability != GstEngine.Taxable && !IsSez(d)) return Nil;
            if (Registered(d)) return note ? Cdnr : IsSez(d) ? Sez : Supply(d) == GstEngine.SupplyDeemedExport ? Deemed : B2B;
            var large = Pos(d, state) != state && (note ? d.OriginalAmount ?? d.Amount : d.Amount) > LargeLimit(d.VoucherDate);
            return large ? note ? Cdnur : B2CL : B2CS;
        }

        /// <summary>A line with its document and section; Sign −1 on a credit note.</summary>
        public sealed record Placed(Gstr1DocRow Doc, Gstr1LineRow Line, string Section, string Pos, int Sign, decimal Rate);

        /// <summary>A bill of supply was made when the branch was not a regular taxpayer: not in this return.</summary>
        private static bool Outside(Gstr1DocRow d) => d.GstDocKind == GstEngine.DocBillOfSupply;

        public static List<Placed> Place(IEnumerable<Gstr1DocRow> docs, IEnumerable<Gstr1LineRow> lines, string state)
        {
            var by = lines.ToLookup(l => l.VoucherId);
            return docs.Where(d => !Outside(d)).SelectMany(d => by[d.VoucherId].Select(l => new Placed(d, l, SectionOf(d, l, state), Pos(d, state), IsNote(d) ? -1 : 1,
                WithoutTax(d) || l.Taxability != GstEngine.Taxable ? 0 : l.GstRate))).ToList();
        }

        private static T Sum<T>(T f, IEnumerable<Placed> rows, bool signed = true) where T : Gstr1FiguresDto
        {
            foreach (var r in rows)
            {
                var s = signed ? r.Sign : 1;
                f.Taxable += s * r.Line.Taxable; f.Igst += s * r.Line.Igst; f.Cgst += s * r.Line.Cgst; f.Sgst += s * r.Line.Sgst; f.Cess += s * r.Line.Cess;
            }
            return f;
        }

        public static Gstr1SectionDto Section(string id, IEnumerable<Placed> rows)
        {
            var (_, table, name, hint) = All.Single(s => s.Id == id);
            var mine = rows.Where(r => r.Section == id).ToList();
            return Sum(new Gstr1SectionDto { Id = id, Table = table, Name = name, Hint = hint, Documents = mine.Select(r => r.Doc.VoucherId).Distinct().Count() }, mine);
        }

        /// <summary>The usual tables always, SEZ and deemed exports only when there are some.</summary>
        public static List<Gstr1SectionDto> Sections(List<Placed> rows)
            => All.Select(s => Section(s.Id, rows)).Where(s => s.Documents > 0 || s.Id is not (Sez or Deemed)).ToList();

        public static Gstr1SectionDto Total(List<Placed> rows)
            => Sum(new Gstr1SectionDto { Name = "Total", Documents = rows.Select(r => r.Doc.VoucherId).Distinct().Count() }, rows);

        /// <summary>The documents of a section, a row for each GST rate (in table 8 for each kind of exemption).</summary>
        public static List<Gstr1DocDto> Documents(List<Placed> rows, string section, string? search)
        {
            var f = search?.Trim();
            return rows.Where(r => r.Section == section)
                .GroupBy(r => (r.Doc.VoucherId, r.Rate, Note: section == Nil ? ItemRules.TaxabilityName(r.Line.Taxability) : null))
                .Select(g =>
                {
                    var d = g.First().Doc;
                    return Sum(new Gstr1DocDto
                    {
                        VoucherId = d.VoucherId, VoucherTypeId = d.VoucherTypeId, Kind = d.Kind, TransferId = d.TransferId, LocationId = d.LocationId, BranchName = d.BranchName, VoucherNo = d.VoucherNo, VoucherDate = d.VoucherDate,
                        PartyName = d.PartyName, Gstin = d.Gstin, PlaceOfSupply = g.First().Pos, Rate = g.Key.Rate, Note = g.Key.Note, Amount = g.First().Sign * d.Amount,
                    }, g);
                })
                .Where(r => string.IsNullOrEmpty(f) || new[] { r.VoucherNo, r.PartyName, r.Gstin, r.BranchName }.Any(x => x?.Contains(f, StringComparison.OrdinalIgnoreCase) == true))
                .ToList();
        }

        // ── table 12 ──

        /// <summary>In the B2B part of table 12; exports are in the other part.</summary>
        public static bool B2bInHsn(Gstr1DocRow d) => Registered(d) && !IsExport(d);

        public static List<Gstr1HsnDto> Hsn(List<Placed> rows, IReadOnlyDictionary<string, string>? names = null)
            => rows.Where(r => !string.IsNullOrWhiteSpace(r.Line.HsnCode))
                .GroupBy(r => (Reg: B2bInHsn(r.Doc), Code: r.Line.HsnCode!.Trim(), r.Rate, Uqc: r.Line.HsnCode!.StartsWith("99") ? "NA" : string.IsNullOrWhiteSpace(r.Line.Uqc) ? "OTH" : r.Line.Uqc!.Trim()))
                .OrderByDescending(g => g.Key.Reg).ThenBy(g => g.Key.Code, StringComparer.Ordinal).ThenBy(g => g.Key.Rate).ThenBy(g => g.Key.Uqc, StringComparer.Ordinal)
                .Select(g => Sum(new Gstr1HsnDto
                {
                    Registered = g.Key.Reg, HsnCode = g.Key.Code, Rate = g.Key.Rate, Uqc = g.Key.Uqc,
                    Description = names?.GetValueOrDefault(g.Key.Code) is { Length: > 0 } n ? n : g.First().Line.ItemName,
                    Qty = g.Key.Uqc == "NA" ? 0 : g.Sum(x => x.Sign * x.Line.Qty),
                }, g)).ToList();

        // ── table 13 ──

        public static string IssuedName(int docNum) => docNum switch
        {
            1 => "Invoices for outward supply", 5 => "Credit notes", 9 => "Delivery challans for job work", _ => "Delivery challans, not a supply",
        };

        // ── what is wrong ──

        public static List<Gstr1CheckDto> Checks(string gstin, List<Gstr1DocRow> docs, List<Placed> rows, List<Gstr1HsnDto> hsn, int notesWithoutItems)
        {
            var must = new List<Gstr1CheckDto>();
            var look = new List<Gstr1CheckDto>();
            void Add(List<Gstr1CheckDto> to, Gstr1DocRow? d, string text, string? fix, int? itemId = null) => to.Add(new Gstr1CheckDto
            {
                MustCorrect = to == must, VoucherId = d?.VoucherId, VoucherTypeId = d?.VoucherTypeId ?? 0, TransferId = d?.TransferId, VoucherNo = d?.VoucherNo, VoucherDate = d?.VoucherDate,
                PartyName = d?.PartyName, PartyLedgerId = d?.PartyLedgerId, ItemId = itemId, LocationId = d?.LocationId ?? 0, BranchName = d?.BranchName, Text = text, Fix = fix,
            });

            if (FinanceRules.GstinProblem(gstin) is { } own) Add(must, null, $"The GSTIN {gstin} of the branch is wrong: {own} Correct it in Finance Settings › Branches & GST.", null);
            foreach (var d in docs.Where(d => !Outside(d)))
            {
                var ledger = d.TransferId == null ? "ledger" : null;
                if (Registered(d))
                {
                    if (string.IsNullOrWhiteSpace(d.Gstin)) Add(must, d, "Registered customer without a GSTIN.", ledger);
                    else if (Reg(d) == GstEngine.RegUin ? d.Gstin.Trim().Length != 15 : FinanceRules.GstinProblem(d.Gstin) != null)
                        Add(must, d, $"The GSTIN {d.Gstin} is wrong. Correct the ledger, then open this document and save it again.", ledger);
                    else if (d.Gstin == gstin) Add(must, d, "The customer has the GSTIN of this return: a sale to oneself is refused.", ledger);
                    else if (Reg(d) == GstEngine.RegRegular && Supply(d) == GstEngine.SupplyNormal && GstEngine.IsStateCode(d.PlaceOfSupply) && d.PlaceOfSupply != d.Gstin[..2])
                        Add(look, d, $"Place of supply is {StateName(d.PlaceOfSupply)}, but the GSTIN is of {StateName(d.Gstin[..2])}.", "voucher");
                }
                if (!NumberShape.IsMatch(d.VoucherNo)) Add(must, d, "The number may have at most 16 letters, digits, / and -.", "voucher");
                if (!GstEngine.IsStateCode(d.PlaceOfSupply)) Add(must, d, "The place of supply is missing: open the document and save it again.", "voucher");
                if (IsExport(d) && !IsNote(d) && string.IsNullOrWhiteSpace(d.BillNo)) Add(look, d, "Export without a shipping bill: the portal takes it, the refund waits for it.", "shipping");
            }
            foreach (var g in rows.Where(r => r.Line.HsnCode == null || !HsnShape.IsMatch(r.Line.HsnCode.Trim())).GroupBy(r => r.Line.ItemName))
                Add(must, g.First().Doc, $"{g.Key}: " + (string.IsNullOrWhiteSpace(g.First().Line.HsnCode) ? "no HSN / SAC code" : $"HSN / SAC {g.First().Line.HsnCode} is not a code of 4, 6 or 8 digits")
                    + (g.Select(x => x.Doc.VoucherId).Distinct().Count() is > 1 and var n ? $" ({n} documents)" : "") + ". Correct the item, then save the document again.", "item", g.First().Line.ItemId);

            var bills = docs.Count(Outside);
            if (bills > 0) Add(look, null, $"{Count(bills, "bill")} of supply left out: made while the branch was not a regular taxpayer.", null);
            var four = hsn.Where(h => h.HsnCode.Length == 4).Select(h => h.HsnCode).Distinct().ToList();
            if (four.Count > 0) Add(look, null, $"HSN of 4 digits ({string.Join(", ", four.Take(5))}{(four.Count > 5 ? " …" : "")}): 6 digits are needed when the turnover of the last year was above 5 crore.", null);
            foreach (var h in hsn.Where(h => h.Qty < 0))
                Add(look, null, $"HSN {h.HsnCode}: more was returned than sold ({h.Qty:0.###} {h.Uqc}). The portal refuses a minus quantity: the file has 0, type it on the portal.", null);
            if (notesWithoutItems > 0) Add(look, null, $"{Count(notesWithoutItems, "credit note")} without items: no GST in them, so not in the return.", null);
            return must.Concat(look).ToList();
        }
        private static string Count(int n, string one) => n == 1 ? $"1 {one}" : $"{n} {one}s";
        public static string StateName(string? code) => code == GstEngine.Abroad ? "outside India" : code != null && FinanceRules.States.TryGetValue(code, out var n) ? n : code ?? "";

        /// <summary>Tidies a shipping bill; null when it is right. All three empty takes it away.</summary>
        public static string? ShippingBillProblem(GstShippingBillDto b, DateTime today)
        {
            b.PortCode = string.IsNullOrWhiteSpace(b.PortCode) ? null : b.PortCode.Trim().ToUpperInvariant();
            b.BillNo = string.IsNullOrWhiteSpace(b.BillNo) ? null : b.BillNo.Trim();
            b.BillDate = b.BillDate?.Date;
            if (b.PortCode == null && b.BillNo == null && b.BillDate == null) return null;
            if (b.PortCode == null || !PortShape.IsMatch(b.PortCode)) return "The port code has 6 letters and digits (e.g. INCOK1).";
            if (b.BillNo == null || !BillShape.IsMatch(b.BillNo)) return "The shipping bill number has 3 to 7 digits.";
            if (b.BillDate == null) return "Enter the date of the shipping bill.";
            return b.BillDate > today ? "The shipping bill date cannot be after today." : null;
        }

        // ── the file for the portal ──

        public static string FileName(string gstin, DateTime to, bool quarter) => $"GSTR1_{gstin}_{to:MMyyyy}{(quarter ? "_Q" : "")}.json";

        public static string Json(string gstin, DateTime to, List<Placed> rows, List<Gstr1HsnDto> hsn, List<Gstr1IssuedDto> issued)
        {
            static string Day(DateTime d) => d.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture);
            static decimal N(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero) + 0.00m;
            var state = gstin[..2];
            var root = new Dictionary<string, object> { ["gstin"] = gstin, ["fp"] = to.ToString("MMyyyy", CultureInfo.InvariantCulture), ["version"] = ToolVersion, ["hash"] = "hash" };
            IEnumerable<Placed> Of(params string[] sections) => rows.Where(r => sections.Contains(r.Section));

            // the amounts of a document by rate; its own sign is not in it (a note says it is a credit note)
            static List<object> Items(IEnumerable<Placed> doc, bool inter) => doc.GroupBy(r => r.Rate).OrderBy(g => g.Key).Select(g =>
            {
                var f = Sum(new Gstr1FiguresDto(), g, signed: false);
                var det = new Dictionary<string, object> { ["rt"] = g.Key, ["txval"] = N(f.Taxable) };
                if (inter) det["iamt"] = N(f.Igst); else { det["camt"] = N(f.Cgst); det["samt"] = N(f.Sgst); }
                det["csamt"] = N(f.Cess);
                return (object)new Dictionary<string, object> { ["num"] = (int)(g.Key * 100) + 1, ["itm_det"] = det };
            }).ToList();
            static string InvoiceType(Gstr1DocRow d) => Supply(d) switch
            { GstEngine.SupplySezLut => "SEWOP", GstEngine.SupplySezIgst => "SEWP", GstEngine.SupplyDeemedExport => "DE", _ => "R" };
            bool Inter(Placed p) => IsSez(p.Doc) || p.Pos != state;

            var b2b = Of(B2B, Sez, Deemed).GroupBy(r => r.Doc.Gstin!).Select(c => new Dictionary<string, object>
            {
                ["ctin"] = c.Key,
                ["inv"] = c.GroupBy(r => r.Doc.VoucherId).Select(i => new Dictionary<string, object>
                {
                    ["inum"] = i.First().Doc.VoucherNo, ["idt"] = Day(i.First().Doc.VoucherDate), ["val"] = N(i.First().Doc.Amount), ["pos"] = i.First().Pos,
                    ["rchrg"] = i.First().Doc.IsReverseCharge ? "Y" : "N", ["inv_typ"] = InvoiceType(i.First().Doc), ["itms"] = Items(i, Inter(i.First())),
                }).ToList(),
            }).ToList();
            if (b2b.Count > 0) root["b2b"] = b2b;

            var b2cl = Of(B2CL).GroupBy(r => r.Pos).Select(s => new Dictionary<string, object>
            {
                ["pos"] = s.Key,
                ["inv"] = s.GroupBy(r => r.Doc.VoucherId).Select(i => new Dictionary<string, object>
                { ["inum"] = i.First().Doc.VoucherNo, ["idt"] = Day(i.First().Doc.VoucherDate), ["val"] = N(i.First().Doc.Amount), ["itms"] = Items(i, true) }).ToList(),
            }).ToList();
            if (b2cl.Count > 0) root["b2cl"] = b2cl;

            var b2cs = Of(B2CS).GroupBy(r => (r.Pos, r.Rate)).OrderBy(g => g.Key.Pos).ThenBy(g => g.Key.Rate).Select(g =>
            {
                var f = Sum(new Gstr1FiguresDto(), g);
                var inter = g.Key.Pos != state;
                var o = new Dictionary<string, object> { ["sply_ty"] = inter ? "INTER" : "INTRA", ["pos"] = g.Key.Pos, ["typ"] = "OE", ["rt"] = g.Key.Rate, ["txval"] = N(f.Taxable) };
                if (inter) o["iamt"] = N(f.Igst); else { o["camt"] = N(f.Cgst); o["samt"] = N(f.Sgst); }
                o["csamt"] = N(f.Cess);
                return o;
            }).ToList();
            if (b2cs.Count > 0) root["b2cs"] = b2cs;

            var exp = Of(Export).GroupBy(r => WithoutTax(r.Doc) ? "WOPAY" : "WPAY").Select(t => new Dictionary<string, object>
            {
                ["exp_typ"] = t.Key,
                ["inv"] = t.GroupBy(r => r.Doc.VoucherId).Select(i =>
                {
                    var d = i.First().Doc;
                    var o = new Dictionary<string, object> { ["inum"] = d.VoucherNo, ["idt"] = Day(d.VoucherDate), ["val"] = N(d.Amount) };
                    if (!string.IsNullOrWhiteSpace(d.BillNo) && d.BillDate != null)
                    { o["sbpcode"] = d.PortCode ?? ""; o["sbnum"] = long.Parse(d.BillNo, CultureInfo.InvariantCulture); o["sbdt"] = Day(d.BillDate.Value); }
                    o["itms"] = i.GroupBy(r => r.Rate).OrderBy(g => g.Key).Select(g =>
                    {
                        var f = Sum(new Gstr1FiguresDto(), g);
                        return new Dictionary<string, object> { ["rt"] = g.Key, ["txval"] = N(f.Taxable), ["iamt"] = N(f.Igst), ["csamt"] = N(f.Cess) };
                    }).ToList();
                    return o;
                }).ToList(),
            }).ToList();
            if (exp.Count > 0) root["exp"] = exp;

            Dictionary<string, object> Note(IGrouping<int, Placed> n) => new()
            {
                ["ntty"] = "C", ["nt_num"] = n.First().Doc.VoucherNo, ["nt_dt"] = Day(n.First().Doc.VoucherDate), ["val"] = N(n.First().Doc.Amount), ["pos"] = n.First().Pos,
            };
            var cdnr = Of(Cdnr).GroupBy(r => r.Doc.Gstin!).Select(c => new Dictionary<string, object>
            {
                ["ctin"] = c.Key,
                ["nt"] = c.GroupBy(r => r.Doc.VoucherId).Select(n =>
                {
                    var o = Note(n);
                    o["rchrg"] = n.First().Doc.IsReverseCharge ? "Y" : "N"; o["inv_typ"] = InvoiceType(n.First().Doc); o["itms"] = Items(n, Inter(n.First()));
                    return o;
                }).ToList(),
            }).ToList();
            if (cdnr.Count > 0) root["cdnr"] = cdnr;

            var cdnur = Of(Cdnur).GroupBy(r => r.Doc.VoucherId).Select(n =>
            {
                var o = Note(n);
                var d = n.First().Doc;
                o["typ"] = !IsExport(d) ? "B2CL" : WithoutTax(d) ? "EXPWOP" : "EXPWP";
                if (IsExport(d)) o.Remove("pos");
                o["itms"] = Items(n, true);
                return o;
            }).ToList();
            if (cdnur.Count > 0) root["cdnur"] = cdnur;

            var nil = Of(Nil).GroupBy(r => (Inter: r.Pos != state, Reg: Registered(r.Doc))).Select(g =>
            {
                decimal Part(int taxability) => N(g.Where(r => r.Line.Taxability == taxability).Sum(r => r.Sign * r.Line.Taxable));
                return new Dictionary<string, object>
                {
                    ["sply_ty"] = (g.Key.Inter ? "INTR" : "INTRA") + (g.Key.Reg ? "B2B" : "B2C"),
                    ["expt_amt"] = Part(GstEngine.Exempt), ["nil_amt"] = Part(GstEngine.NilRated), ["ngsup_amt"] = Part(GstEngine.NonGst),
                };
            }).ToList();
            if (nil.Count > 0) root["nil"] = new Dictionary<string, object> { ["inv"] = nil };

            List<Dictionary<string, object>> Codes(bool registered) => hsn.Where(h => h.Registered == registered).Select((h, i) => new Dictionary<string, object>
            {
                ["hsn_sc"] = h.HsnCode, ["num"] = i + 1, ["desc"] = h.Description.Length > 30 ? h.Description[..30].TrimEnd() : h.Description, ["uqc"] = h.Uqc, ["qty"] = N(Math.Max(0, h.Qty)),
                ["rt"] = h.Rate, ["txval"] = N(h.Taxable), ["iamt"] = N(h.Igst), ["camt"] = N(h.Cgst), ["samt"] = N(h.Sgst), ["csamt"] = N(h.Cess),
            }).ToList();
            root["hsn"] = new Dictionary<string, object> { ["hsn_b2b"] = Codes(true), ["hsn_b2c"] = Codes(false) };

            root["doc_issue"] = new Dictionary<string, object>
            {
                ["doc_det"] = issued.GroupBy(d => d.DocNum).OrderBy(g => g.Key).Select(g => new Dictionary<string, object>
                {
                    ["doc_num"] = g.Key,
                    ["docs"] = g.Select((d, i) => new Dictionary<string, object> { ["num"] = i + 1, ["from"] = d.FromNo, ["to"] = d.ToNo, ["totnum"] = d.Total, ["cancel"] = d.Cancelled, ["net_issue"] = d.Issued }).ToList(),
                }).ToList(),
            };
            return JsonSerializer.Serialize(root, new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        }
    }
}
