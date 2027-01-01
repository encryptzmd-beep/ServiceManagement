using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// GSTR-3B (page 52): the lines of the return, how the credit pays the tax, and what to look at. No database here.
    /// The sales are the placed lines of GSTR-1, so the two returns cannot differ.
    /// </summary>
    public static class Gstr3bRules
    {
        public const string Taxed = "out", Zero = "zero", Nil = "nil", Rcm = "rcm", NonGst = "nongst", Pos = "pos-";
        public const string ImportGoods = "impg", ImportServices = "imps", RcmCredit = "isrc", Isd = "isd", Other = "oth", BackForGood = "rev1", BackForNow = "rev2", Net = "net", Again = "again";
        public const string ExemptInter = "ex-inter", ExemptIntra = "ex-intra", NonGstInter = "ng-inter", NonGstIntra = "ng-intra";

        public const int KImport = 1, KIsd = 2, KForGood = 3, KForNow = 4, KAgain = 5, KBefore = 6, KInterest = 7, KLateFee = 8;
        private static readonly string[] AmountNames =
        { "", "Input tax paid on import of goods", "Credit from an input service distributor", "Taken back for good", "Taken back for now", "Taken again", "Credit from the month before", "Interest", "Late fee" };

        private const string G31 = "3.1 Outward supplies, and inward supplies under reverse charge", G32 = "3.2 Of 3.1 (a): sales to other states without a GSTIN",
            G4 = "4 Input tax credit", G5 = "5 Exempt, nil rated and non-GST purchases";

        // ── where a sale goes ──

        /// <summary>The line of 3.1 a sales line belongs to.</summary>
        public static string SaleLine(Gstr1Rules.Placed r)
            => Gstr1Rules.ZeroRated(r.Doc) ? Zero : r.Line.Taxability == GstEngine.NonGst ? NonGst : r.Line.Taxability != GstEngine.Taxable ? Nil : Taxed;

        /// <summary>3.2: taxed sales to another state, to unregistered persons, composition dealers and UIN holders; null when it is not one.</summary>
        public static string? StateLine(Gstr1Rules.Placed r, string state)
        {
            if (SaleLine(r) != Taxed || r.Pos == state) return null;
            var reg = Gstr1Rules.Reg(r.Doc);
            var who = reg == GstEngine.RegComposition ? "c" : reg == GstEngine.RegUin ? "n" : Gstr1Rules.Registered(r.Doc) ? null : "u";
            return who == null ? null : $"{Pos}{who}-{r.Pos}";
        }

        // ── where a purchase goes ──

        private static byte Reg(Gstr3bInwardRow r) => GstEngine.RegOf((byte?)r.RegType, r.Gstin);
        private static decimal Tax(Gstr1FiguresDto f) => f.Igst + f.Cgst + f.Sgst + f.Cess;
        private static bool HasTax(Gstr3bInwardRow r) => r.Igst != 0 || r.Cgst != 0 || r.Sgst != 0 || r.Cess != 0;

        /// <summary>The lines of the return a purchase row is in; none for a purchase without tax from a supplier without a GSTIN.</summary>
        public static List<string> PurchaseLines(Gstr3bInwardRow r, string state)
        {
            var to = new List<string>();
            var reg = Reg(r);
            if (r.IsReverseCharge)
            {
                to.Add(Rcm);
                to.Add(reg == GstEngine.RegOverseas && r.ItemKind == 2 ? ImportServices : RcmCredit);
            }
            else if (HasTax(r)) to.Add(Other);
            else
            {
                var from = r.Gstin is { Length: >= 2 } g ? g[..2] : r.StateCode;
                var inter = reg == GstEngine.RegOverseas || (GstEngine.IsStateCode(from) && from != state);
                if (r.Taxability == GstEngine.NonGst) to.Add(inter ? NonGstInter : NonGstIntra);
                else if (r.Taxability != GstEngine.Taxable || reg == GstEngine.RegComposition || (r.Gstin != null && reg != GstEngine.RegOverseas)) to.Add(inter ? ExemptInter : ExemptIntra);
                return to;
            }
            if (r.ItcType == GstEngine.ItcIneligible) to.Add(BackForGood);
            return to;
        }
        private static int Sign(Gstr3bInwardRow r) => r.Kind == 2 ? -1 : 1;

        private static void Add(Gstr1FiguresDto f, Gstr1FiguresDto r, int s, bool value = true)
        { if (value) f.Taxable += s * r.Taxable; f.Igst += s * r.Igst; f.Cgst += s * r.Cgst; f.Sgst += s * r.Sgst; f.Cess += s * r.Cess; }
        private static void Add(Gstr1FiguresDto f, Gstr3bTaxDto? r, int s = 1)
        { if (r == null) return; f.Igst += s * r.Igst; f.Cgst += s * r.Cgst; f.Sgst += s * r.Sgst; f.Cess += s * r.Cess; }
        private static Gstr1FiguresDto Figures(Gstr1LineRow l) => new() { Taxable = l.Taxable, Igst = l.Igst, Cgst = l.Cgst, Sgst = l.Sgst, Cess = l.Cess };

        // ── the return ──

        public static List<Gstr3bLineDto> Lines(string state, IReadOnlyList<Gstr1Rules.Placed> sales, IReadOnlyList<Gstr3bInwardRow> purchases, IReadOnlyList<Gstr3bAmountDto> amounts)
        {
            var all = new List<Gstr3bLineDto>();
            Gstr3bLineDto Line(string id, string group, string table, string name, bool value, bool tax, int typed = 0)
            {
                var l = new Gstr3bLineDto { Id = id, Group = group, Table = table, Name = name, HasValue = value, HasTax = tax };
                var docs = new HashSet<int>();
                foreach (var r in sales.Where(r => SaleLine(r) == id || StateLine(r, state) == id)) { Add(l, Figures(r.Line), r.Sign); docs.Add(r.Doc.VoucherId); }
                var s = id == BackForGood ? -1 : 1;
                foreach (var r in purchases.Where(r => PurchaseLines(r, state).Contains(id))) { Add(l, r, s * Sign(r), value); docs.Add(r.VoucherId); }
                l.Documents = docs.Count;
                if (amounts.FirstOrDefault(a => a.Kind == typed) is { } a) { Add(l, a, typed is KForGood or KForNow ? -1 : 1); l.Typed = true; }
                all.Add(l);
                return l;
            }

            Line(Taxed, G31, "3.1 (a)", "Taxable sales (not zero rated, nil or exempt)", true, true);
            Line(Zero, G31, "3.1 (b)", "Zero rated: exports and SEZ", true, true);
            Line(Nil, G31, "3.1 (c)", "Nil rated and exempt sales", true, false);
            Line(Rcm, G31, "3.1 (d)", "Purchases under reverse charge", true, true);
            Line(NonGst, G31, "3.1 (e)", "Non-GST sales", true, false);
            foreach (var id in sales.Select(r => StateLine(r, state)).Where(x => x != null).Distinct().OrderBy(x => "ucn".IndexOf(x![Pos.Length])).ThenBy(x => x, StringComparer.Ordinal))
                Line(id!, G32, "3.2", (id![Pos.Length] switch { 'u' => "Unregistered persons", 'c' => "Composition dealers", _ => "UIN holders" }) + ": " + Gstr1Rules.StateName(id[(Pos.Length + 2)..]), true, true);

            var credit = new[]
            {
                Line(ImportGoods, G4, "4 (A)(1)", "Import of goods", false, true, KImport),
                Line(ImportServices, G4, "4 (A)(2)", "Import of services", false, true),
                Line(RcmCredit, G4, "4 (A)(3)", "Reverse charge (other than import of services)", false, true),
                Line(Isd, G4, "4 (A)(4)", "From an input service distributor", false, true, KIsd),
                Line(Other, G4, "4 (A)(5)", "All other: purchases from registered suppliers", false, true, KAgain),
                Line(BackForGood, G4, "4 (B)(1)", "Taken back for good: section 17 (5), rules 38, 42, 43", false, true, KForGood),
                Line(BackForNow, G4, "4 (B)(2)", "Taken back for now", false, true, KForNow),
            };
            var net = Line(Net, G4, "4 (C)", "Net credit", false, true);
            net.IsTotal = true;
            foreach (var c in credit) Add(net, c, 1, false);
            if (amounts.Any(a => a.Kind == KAgain)) Line(Again, G4, "4 (D)(1)", "Of 4 (A)(5): taken again, was in 4 (B)(2) before", false, true, KAgain);

            Line(ExemptInter, G5, "5", "Composition suppliers, exempt and nil rated: other states", true, false);
            Line(ExemptIntra, G5, "5", "Composition suppliers, exempt and nil rated: same state", true, false);
            Line(NonGstInter, G5, "5", "Non-GST: other states", true, false);
            Line(NonGstIntra, G5, "5", "Non-GST: same state", true, false);
            // what is seldom there is shown only when it is
            all.RemoveAll(l => l.Id is ImportServices or Isd or NonGstInter or NonGstIntra or ExemptInter && l.Documents == 0 && !l.Typed);
            return all;
        }

        /// <summary>The documents of a line, one row each; the typed part of the line is not among them.</summary>
        public static List<Gstr3bDocDto> Documents(string id, string state, IReadOnlyList<Gstr1Rules.Placed> sales, IReadOnlyList<Gstr3bInwardRow> purchases, string? search)
        {
            var f = search?.Trim();
            var rows = new List<Gstr3bDocDto>();
            foreach (var g in sales.Where(r => SaleLine(r) == id || StateLine(r, state) == id).GroupBy(r => r.Doc.VoucherId))
            {
                var d = g.First().Doc;
                var x = new Gstr3bDocDto
                {
                    VoucherId = d.VoucherId, VoucherTypeId = d.VoucherTypeId, Kind = d.Kind, TransferId = d.TransferId, LocationId = d.LocationId, BranchName = d.BranchName, VoucherNo = d.VoucherNo,
                    VoucherDate = d.VoucherDate, PartyName = d.PartyName, Gstin = d.Gstin, PlaceOfSupply = g.First().Pos, Amount = g.First().Sign * d.Amount,
                };
                foreach (var r in g) Add(x, Figures(r.Line), r.Sign);
                rows.Add(x);
            }
            var s = id == BackForGood ? -1 : 1;
            foreach (var g in purchases.Where(r => PurchaseLines(r, state).Contains(id)).GroupBy(r => r.VoucherId))
            {
                var d = g.First();
                var x = new Gstr3bDocDto
                {
                    VoucherId = d.VoucherId, VoucherTypeId = d.VoucherTypeId, Kind = d.TransferId == null ? 1 : 3, TransferId = d.TransferId, LocationId = d.LocationId, BranchName = d.BranchName, VoucherNo = d.VoucherNo,
                    VoucherDate = d.VoucherDate, PartyName = d.PartyName, Gstin = d.Gstin, PartyRefNo = d.PartyRefNo,
                };
                foreach (var r in g) Add(x, r, s * Sign(r));
                rows.Add(x);
            }
            return rows.Where(r => string.IsNullOrEmpty(f) || new[] { r.VoucherNo, r.PartyName, r.Gstin, r.BranchName, r.PartyRefNo }.Any(x => x?.Contains(f, StringComparison.OrdinalIgnoreCase) == true)).ToList();
        }

        public static decimal OutsidePurchases(string state, IReadOnlyList<Gstr3bInwardRow> purchases) => purchases.Where(r => PurchaseLines(r, state).Count == 0).Sum(r => Sign(r) * r.Taxable);

        // ── how the credit pays the tax ──

        /// <summary>
        /// Section 49 with rule 88A. The IGST credit goes first: to IGST, then to CGST and SGST where their own credit is not enough, and what is
        /// still left to them too, because it must be used up before theirs. Then CGST pays CGST and IGST, SGST pays SGST and IGST. Cess only cess.
        /// Reverse charge, interest and late fee are paid in cash. A credit below zero is tax to pay.
        /// </summary>
        public static List<Gstr3bPayDto> Pay(IReadOnlyList<Gstr3bLineDto> lines, IReadOnlyList<Gstr3bAmountDto> amounts)
        {
            static decimal[] A(Gstr1FiguresDto? f) => f == null ? new decimal[4] : new[] { f.Igst, f.Cgst, f.Sgst, f.Cess };
            decimal[] T(int kind) => amounts.FirstOrDefault(a => a.Kind == kind) is { } a ? new[] { a.Igst, a.Cgst, a.Sgst, a.Cess } : new decimal[4];
            Gstr3bLineDto? L(string id) => lines.FirstOrDefault(l => l.Id == id);
            decimal[] taxed = A(L(Taxed)), zero = A(L(Zero)), rcm = A(L(Rcm)), net = A(L(Net)), before = T(KBefore), interest = T(KInterest), late = T(KLateFee);
            var names = new[] { "IGST", "CGST", "SGST", "Cess" };
            var pay = names.Select((n, i) => new Gstr3bPayDto { Tax = n, OnSales = taxed[i] + zero[i], ReverseCharge = rcm[i], Interest = interest[i], LateFee = late[i], Before = before[i], OfMonth = net[i] }).ToList();
            var due = pay.Select(p => Math.Max(0, p.OnSales)).ToArray();
            var credit = pay.Select(p => p.Before + p.OfMonth + Math.Max(0, -p.OnSales)).ToArray();   // more returned than sold is credit too
            for (var i = 0; i < 4; i++) if (credit[i] < 0) { due[i] -= credit[i]; credit[i] = 0; }

            void Use(int from, int to, decimal most)
            {
                var n = Math.Min(Math.Min(credit[from], due[to]), Math.Max(0, most));
                credit[from] -= n; due[to] -= n; pay[from].Used += n;
                switch (from) { case 0: pay[to].ByIgst += n; break; case 1: pay[to].ByCgst += n; break; case 2: pay[to].BySgst += n; break; default: pay[to].ByCess += n; break; }
            }
            const int I = 0, C = 1, S = 2, X = 3;
            Use(I, I, decimal.MaxValue);
            Use(I, C, due[C] - credit[C]); Use(I, S, due[S] - credit[S]);
            Use(I, C, decimal.MaxValue); Use(I, S, decimal.MaxValue);
            Use(C, C, decimal.MaxValue); Use(S, S, decimal.MaxValue);
            Use(C, I, decimal.MaxValue); Use(S, I, decimal.MaxValue);
            Use(X, X, decimal.MaxValue);
            for (var i = 0; i < 4; i++) { pay[i].Left = credit[i]; pay[i].Cash = due[i] + Math.Max(0, pay[i].ReverseCharge) + pay[i].Interest + pay[i].LateFee; }
            return pay;
        }

        // ── what to look at ──

        /// <summary><paramref name="posted"/>: what the documents posted on the GST ledgers, credit less debit.</summary>
        public static List<Gstr1CheckDto> Checks(string gstin, int gstr1Musts, IReadOnlyList<Gstr3bInwardRow> purchases, IReadOnlyList<Gstr3bJournalRow> journals, IReadOnlyList<Gstr3bLineDto> lines,
            IReadOnlyList<Gstr3bAmountDto> amounts, Gstr3bTaxDto posted)
        {
            var r = new List<Gstr1CheckDto>();
            if (gstr1Musts > 0) r.Add(new Gstr1CheckDto { MustCorrect = true, Text = $"GSTR-1 of this period has {gstr1Musts} thing{(gstr1Musts == 1 ? "" : "s")} to correct: the sales here may change.", Fix = "gstr1" });
            void Look(Gstr3bInwardRow? d, string text, string? fix) => r.Add(new Gstr1CheckDto
            {
                VoucherId = d?.VoucherId, VoucherTypeId = d?.VoucherTypeId ?? 0, TransferId = d?.TransferId, VoucherNo = d?.VoucherNo, VoucherDate = d?.VoucherDate, PartyName = d?.PartyName,
                PartyLedgerId = d?.PartyLedgerId, LocationId = d?.LocationId ?? 0, BranchName = d?.BranchName, Text = text, Fix = fix,
            });
            var bills = purchases.Where(p => p.TransferId == null && !p.IsReverseCharge && HasTax(p)).GroupBy(p => p.VoucherId).Select(g => g.First()).ToList();
            foreach (var d in bills)
            {
                if (d.Gstin == null) Look(d, "Input tax taken, but the supplier has no GSTIN.", "ledger");
                else if (FinanceRules.GstinProblem(d.Gstin) != null) Look(d, $"Input tax taken, but the GSTIN {d.Gstin} of the supplier is wrong.", "ledger");
                else if (d.Gstin == gstin) Look(d, "The supplier has the GSTIN of this return: GSTR-2B will not have this bill.", "ledger");
            }
            var noRef = bills.Where(d => d.Kind == 1 && string.IsNullOrWhiteSpace(d.PartyRefNo)).ToList();
            if (noRef.Count > 0) Look(noRef[0], $"{(noRef.Count == 1 ? "A bill has" : $"{noRef.Count} bills have")} no supplier bill number: it cannot be found in GSTR-2B.", "voucher");
            foreach (var j in journals)
                r.Add(new Gstr1CheckDto
                {
                    VoucherId = j.VoucherId, VoucherTypeId = j.VoucherTypeId, VoucherNo = j.VoucherNo, VoucherDate = j.VoucherDate, PartyName = j.LedgerName, LocationId = j.LocationId, BranchName = j.BranchName, Fix = "journal",
                    Text = $"{(j.VoucherTypeId == 5 ? "A journal" : "A note without items")} on a GST ledger, {FinanceMoney(Math.Abs(j.Amount))} {(j.Amount < 0 ? "Dr" : "Cr")}: not in the return.",
                });

            // the return against the ledgers: tax on sales less the credit of the books (the typed amounts are in no ledger)
            decimal Diff(Func<Gstr1FiguresDto, decimal> of, Func<Gstr3bTaxDto, decimal> typed, decimal ledger)
            {
                decimal V(string id) => lines.FirstOrDefault(l => l.Id == id) is { } l ? of(l) : 0;
                decimal K(int k) => amounts.FirstOrDefault(a => a.Kind == k) is { } a ? typed(a) : 0;
                return V(Taxed) + V(Zero) - (V(ImportServices) + V(RcmCredit) + V(Other) - K(KAgain) + V(BackForGood) + K(KForGood)) - ledger;
            }
            foreach (var (name, d) in new[] { ("IGST", Diff(f => f.Igst, t => t.Igst, posted.Igst)), ("CGST", Diff(f => f.Cgst, t => t.Cgst, posted.Cgst)), ("SGST", Diff(f => f.Sgst, t => t.Sgst, posted.Sgst)), ("Cess", Diff(f => f.Cess, t => t.Cess, posted.Cess)) })
                if (d != 0) Look(null, $"{name}: the {name} ledger differs from the return by {FinanceMoney(Math.Abs(d))}. The credit type of an item, or the GSTIN of a branch, was changed after a document was saved.", null);
            return r;
        }
        private static string FinanceMoney(decimal v) => v.ToString("#,##0.00", System.Globalization.CultureInfo.InvariantCulture);

        /// <summary>Why typed amounts are refused; null when they are right.</summary>
        public static string? AmountsProblem(IReadOnlyList<Gstr3bAmountDto>? amounts)
        {
            if (amounts == null) return "Nothing to save.";
            foreach (var a in amounts)
            {
                if (a.Kind is < KImport or > KLateFee || amounts.Count(x => x.Kind == a.Kind) > 1) return "The amounts were not understood.";
                var all = new[] { a.Igst, a.Cgst, a.Sgst, a.Cess };
                if (all.Any(v => v < 0)) return $"{AmountNames[a.Kind]}: an amount cannot be below 0.";
                if (all.Any(v => v > 9999999999.99m || decimal.Round(v, 2) != v)) return $"{AmountNames[a.Kind]}: at most two decimals and 10 digits.";
                if (a.Kind == KImport && (a.Cgst != 0 || a.Sgst != 0)) return "Import of goods has IGST and cess only.";
                if (a.Kind == KLateFee && (a.Igst != 0 || a.Cess != 0)) return "A late fee is CGST and SGST only.";
            }
            return null;
        }
    }
}
