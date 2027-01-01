using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The vouchers on Finance › Audit › Audit Trail, apart from the database: the filters, and what changed between two versions of a voucher.
    /// A version is the JSON each save procedure writes to fin.VoucherAudit; every voucher type writes its own fields.
    /// </summary>
    public static class VoucherTrailRules
    {
        public const string Kinds = "MCUEXA";
        private static readonly CultureInfo India = CultureInfo.GetCultureInfo("en-IN");

        /// <summary>Fills the defaults (the last 30 days, changed and cancelled, 100 rows) and checks the filters. Returns the problem, or null.</summary>
        public static string? Prepare(VoucherTrailQueryDto q, DateTime today)
        {
            q.To = (q.To ?? today).Date;
            q.From = (q.From ?? q.To.Value.AddDays(1 - AuditTrailRules.DefaultDays)).Date;
            if (q.From > q.To) return "The From date is after the To date.";
            q.Kind = string.IsNullOrWhiteSpace(q.Kind) ? "M" : q.Kind.Trim().ToUpperInvariant();
            if (q.Kind.Length != 1 || !Kinds.Contains(q.Kind[0])) return "Choose one of the actions.";
            q.Search = string.IsNullOrWhiteSpace(q.Search) ? null : q.Search.Trim();
            if (q.Search?.Length > 100) q.Search = q.Search[..100];
            if (q.Type is <= 0 or > short.MaxValue) q.Type = null;
            if (q.Branch <= 0) q.Branch = null;
            if (q.UserId <= 0) q.UserId = null;
            if (q.BeforeId <= 0) q.BeforeId = null;
            q.Take = q.Take is null or < 1 ? AuditTrailRules.DefaultTake : Math.Min(q.Take.Value, AuditTrailRules.MaxTake);
            return null;
        }

        public static VoucherTrailPageDto Page(List<VoucherTrailDbRow> rows, int take, bool showValue) =>
            new() { Rows = rows.Take(take).Select(r => Row(r, showValue)).ToList(), HasMore = rows.Count > take };

        /// <summary>The type as the pages name it: a credit note of goods is a Sales Return.</summary>
        public static string TypeText(int type, string name, bool withItems) => (type, withItems) switch
        {
            (7, true) => "Sales Return", (8, true) => "Purchase Return", (12, _) => "Goods Received", _ => name,
        };

        /// <summary>The type as the filter names it: both kinds of a note are in one type.</summary>
        public static string TypeChoice(int type, string name) => type switch { 7 => "Credit Note / Sales Return", 8 => "Debit Note / Purchase Return", _ => TypeText(type, name, false) };

        public static VoucherTrailRowDto Row(VoucherTrailDbRow r, bool showValue)
        {
            JsonObject? now = Parse(r.Snapshot), before = Parse(r.PrevSnapshot);
            if (!showValue && r.VoucherTypeId >= 13) { HideCosts(now); HideCosts(before); }
            var isEvent = r.Action == "U" && now?["event"] != null;
            var full = r.Action == "X" || isEvent ? before : now;
            var row = new VoucherTrailRowDto
            {
                AuditId = r.AuditId, VoucherId = r.VoucherId, Version = r.Version, Action = isEvent ? "E" : r.Action, UserId = r.UserId, UserName = r.UserName, At = r.At, Ip = r.Ip,
                VoucherNo = r.VoucherNo, VoucherDate = r.VoucherDate, VoucherTypeId = r.VoucherTypeId, TypeName = TypeText(r.VoucherTypeId, r.TypeName, r.WithItems), LocationId = r.LocationId,
                BranchName = r.BranchName, Party = r.PartyName ?? PartyOf(full, r.VoucherTypeId), WithItems = r.WithItems, TransferId = r.TransferId,
                DaysLater = Math.Max(0, (r.At.Date - r.EnteredAt.Date).Days), Amount = Number(full?["amount"]),
            };
            var reason = Text(now?["reason"]);
            if (r.Action == "X")
            {
                row.ActionText = "Cancelled";
                if (row.Amount is { } was)
                {
                    if (was != 0) row.OldAmount = was;
                    row.Amount = 0;
                    row.Changes.Add(new() { Field = "Amount", Old = Money(was), New = Money(0) });
                }
                row.Changes.Add(new() { Field = "Reason", New = Or(reason) });
                row.Summary = Or(reason);
            }
            else if (isEvent)
            {
                row.ActionText = Text(now!["event"]);
                row.Changes.Add(new() { Field = "Status", Old = Or(Text(before?["status"])), New = row.ActionText });
                if (reason != "") row.Changes.Add(new() { Field = "Reason", New = reason });
                row.Summary = reason != "" ? reason : row.ActionText;
            }
            else
            {
                row.ActionText = r.Action == "C" ? "Entered" : "Changed";
                row.Changes = Changes(r.Action == "C" ? null : before, now, r.VoucherTypeId, r.WithItems);
                if (r.Action == "C") row.Summary = Text(now?["narration"]);
                else
                {
                    if (Number(before?["amount"]) is { } old && old != row.Amount) row.OldAmount = old;
                    row.Summary = Summary(row.Changes);
                }
            }
            return row;
        }

        /// <summary>"Amount, Item 1 + 2 more".</summary>
        public static string Summary(List<VoucherTrailChangeDto> c) =>
            c.Count == 0 ? "Saved again, nothing changed" : string.Join(", ", c.Take(2).Select(x => x.Field)) + (c.Count > 2 ? $" + {c.Count - 2} more" : "");

        // ── two versions ──

        private static readonly Dictionary<string, string> Labels = new()
        {
            ["voucherNo"] = "Number", ["voucherDate"] = "Date", ["billNo"] = "Bill no.", ["billDate"] = "Bill date", ["dueDate"] = "Due date", ["dueBy"] = "Due by", ["returnBy"] = "Return by",
            ["salesLedger"] = "Sales ledger", ["purchaseLedger"] = "Purchase ledger", ["placeOfSupply"] = "Place of supply", ["reverseCharge"] = "Reverse charge", ["deliverTo"] = "Deliver to",
            ["despatchFrom"] = "Despatch from", ["receivedInto"] = "Received into", ["fromGodown"] = "From godown", ["toGodown"] = "To godown", ["toBranch"] = "To branch", ["movedBy"] = "Moved by",
            ["countedBy"] = "Counted by", ["handledBy"] = "Handled by", ["ewayBill"] = "E-way bill", ["ewayBillNo"] = "E-way bill", ["vehicle"] = "Vehicle", ["vehicleNo"] = "Vehicle", ["makeItem"] = "Item to make",
            ["makeQty"] = "Quantity to make", ["workerDocNo"] = "Job worker's document", ["worker"] = "Job worker", ["received"] = "Received with it", ["counted"] = "Items counted", ["stock"] = "Goods",
        };
        /// <summary>Kept in the version but not a field of its own.</summary>
        private static readonly HashSet<string> Skipped = new() { "amount", "items", "lines", "charges", "extras", "status", "event" };

        /// <summary>What is different. before null: everything that was entered (Old stays empty).</summary>
        public static List<VoucherTrailChangeDto> Changes(JsonObject? before, JsonObject? now, int type, bool withItems)
        {
            var list = new List<VoucherTrailChangeDto>();
            if (now == null) return list;
            var first = before == null;
            void Add(string field, string old, string @new, string? sub = null)
            {
                if (first ? @new == "" : old == @new) return;
                list.Add(new() { Field = field, Sub = sub, Old = first ? "" : Or(old), New = Or(@new) });
            }

            Add("Amount", Amount(before), Amount(now));
            var keys = now.Select(p => p.Key).Concat(before?.Select(p => p.Key).Where(k => !now.ContainsKey(k)) ?? Array.Empty<string>()).Where(k => !Skipped.Contains(k)).ToList();
            foreach (var k in keys.Where(k => k != "narration")) Add(Label(k), Value(k, before?[k]), Value(k, now[k]));

            foreach (var (label, o, n) in Pair(Rows(before, "items"), Rows(now, "items"), i => $"{Text(i["side"])}|{Text(i["item"])}|{Text(i["batch"])}|{Text(i["from"])}{Text(i["order"])}{Text(i["outcome"])}"))
                Add(ItemLabel(type, n ?? o!, label), ItemText(o), ItemText(n), SubOf(o, n));
            foreach (var (_, o, n) in Pair(Rows(before, "charges"), Rows(now, "charges"), i => Text(i["ledger"])))
                Add(Text((n ?? o!)["ledger"]), ChargeText(o), ChargeText(n));
            foreach (var (_, o, n) in Pair(Rows(before, "extras"), Rows(now, "extras"), i => Text(i["name"])))
                Add(Text((n ?? o!)["name"]), Amount(o), Amount(n));

            List<JsonObject> was = Rows(before, "lines"), is_ = Rows(now, "lines");
            if (!withItems && Rows(now, "items").Count == 0)
                foreach (var (at, o, n) in Pair(was, is_, i => $"{Text(i["drCr"])}|{Text(i["ledger"])}"))
                    Add(LineLabel(type, (int)(Number((n ?? o!)["lineNum"]) ?? at)), LineText(o), LineText(n));
            else
            {
                // the postings of an item voucher follow from its items: only what does not (Round Off) is shown, or all of them when nothing else says what changed
                var all = Pair(was, is_, i => Text(i["ledger"])).ToList();
                foreach (var (_, o, n) in all.Where(p => !Follows(p.Old ?? p.New!, before ?? now, now))) Add(Text((n ?? o!)["ledger"]), Posting(o), Posting(n));
                if (list.Count == 0) foreach (var (_, o, n) in all) Add(Text((n ?? o!)["ledger"]), Posting(o), Posting(n));
            }
            Add("Narration", Text(before?["narration"]), Text(now["narration"]));
            return list;
        }

        /// <summary>Old and new rows that belong together: first the same key, then the same place; the rest were added or removed. At: its place, from 1.</summary>
        private static IEnumerable<(int At, JsonObject? Old, JsonObject? New)> Pair(List<JsonObject> old, List<JsonObject> now, Func<JsonObject, string> key)
        {
            var match = new int[now.Count];
            var free = Enumerable.Range(0, old.Count).ToList();
            for (var i = 0; i < now.Count; i++)
            {
                var k = key(now[i]);
                // the same row may be there twice: the one that did not change first
                var at = free.Where(f => key(old[f]) == k).OrderBy(f => old[f].ToJsonString() == now[i].ToJsonString() ? 0 : 1).ThenBy(f => Math.Abs(f - i)).Cast<int?>().FirstOrDefault();
                match[i] = at ?? -1;
                if (at is { } taken) free.Remove(taken);
            }
            for (var i = 0; i < now.Count; i++)
                if (match[i] < 0 && free.Contains(i)) { match[i] = i; free.Remove(i); }
            for (var i = 0; i < now.Count; i++) yield return (i + 1, match[i] < 0 ? null : old[match[i]], now[i]);
            foreach (var f in free) yield return (f + 1, old[f], null);
        }

        private static bool Follows(JsonObject line, JsonObject before, JsonObject now)
        {
            var name = Text(line["ledger"]);
            foreach (var v in new[] { before, now })
            {
                if (new[] { "customer", "supplier", "salesLedger", "purchaseLedger" }.Any(k => Text(v[k]) == name)) return true;
                if (Rows(v, "charges").Any(c => Text(c["ledger"]) == name)) return true;
            }
            return Regex.IsMatch(name, @"\b(CGST|SGST|UTGST|IGST|Cess)\b", RegexOptions.IgnoreCase);
        }

        private static string ItemLabel(int type, JsonObject i, int at) => (type, (int)(Number(i["side"]) ?? 0)) switch
        {
            (13, 1) => $"Used {at}", (13, 2) => $"Made {at}",
            (18, 2) => $"Made {at}", (18, 3) => $"Used {at}", (18, 4) => $"Back unused {at}", (18, 5) => $"Lost {at}",
            _ => $"Item {at}",
        };

        private static string? SubOf(JsonObject? o, JsonObject? n)
        {
            string a = Text(o?["item"]), b = Text(n?["item"]);
            return o == null ? b : n == null || a == b ? a : $"{a} → {b}";
        }

        /// <summary>"8 NOS × 270.00", "GST 18%", "2,548.80", each on its own line.</summary>
        public static string ItemText(JsonObject? i)
        {
            if (i == null) return "";
            var t = new List<string>();
            if (Number(i["book"]) is { } book) t.Add($"Book {Qty(book)}, counted {(Number(i["counted"]) is { } c ? Qty(c) : "—")}");
            if (Number(i["qty"]) is { } qty)
                t.Add($"{Qty(qty)} {Text(i["unit"])}".Trim() + (Number(i["rate"]) is { } rate ? $" × {Money(rate)}" : "") + (Text(i["inclGst"]) == "true" ? " incl. GST" : ""));
            if (Number(i["free"]) is { } free && free != 0) t.Add($"{Qty(free)} free");
            if (Number(i["discountPct"]) is { } disc && disc != 0) t.Add($"Discount {Qty(disc)}%");
            if (Number(i["gstRate"]) is { } gst) t.Add($"GST {Qty(gst)}%");
            if (Number(i["amount"]) is { } amount) t.Add(Money(amount));
            foreach (var (k, name) in new[] { ("batch", "Batch"), ("serials", "Serial"), ("serialsOut", "Not found"), ("serialsIn", "Found"), ("godown", ""), ("from", "From"), ("order", "Order"), ("issue", "Issue"), ("outcome", ""), ("reason", "") })
                if (Text(i[k]) is { Length: > 0 } v) t.Add($"{name} {v}".Trim());
            return string.Join("\n", t);
        }

        private static string ChargeText(JsonObject? c) => c == null ? "" : Amount(c) + (Text(c["addToCost"]) == "true" ? "\nadded to the cost" : "");

        private static string Posting(JsonObject? l) => l == null ? "" : $"{Amount(l)} {(Text(l["drCr"]) == "C" ? "Cr" : "Dr")}";

        /// <summary>A line of a Receipt, Payment, Journal, Contra or note, as its page shows it.</summary>
        private static string LineText(JsonObject? l)
        {
            if (l == null) return "";
            var t = new List<string> { Text(l["ledger"]), Posting(l) };
            if (Text(l["project"]) is { Length: > 0 } p) t.Add(p); else if (Text(l["costCentre"]) is { Length: > 0 } c) t.Add(c);
            if (Text(l["lineNarration"]) is { Length: > 0 } n) t.Add(n);
            var ins = string.Join(" ", new[] { Text(l["instrument"]), Text(l["instrumentNo"]), Date(l["instrumentDate"]) }.Where(x => x != ""));
            if (ins != "") t.Add(ins);
            if (Text(l["drawnOn"]) is { Length: > 0 } d) t.Add("Drawn on " + d);
            t.AddRange(Rows(l, "allocations").Select(a => string.Join(" ", new[] { Text(a["type"]), Text(a["refNo"]), Amount(a) }.Where(x => x != ""))));
            return string.Join("\n", t);
        }

        private static string LineLabel(int type, int n) => type switch
        {
            3 => n == 1 ? "Received in" : $"Line {n - 1}", 4 => n == 1 ? "Paid from" : $"Line {n - 1}", 7 or 8 => n == 1 ? "Party" : $"Line {n - 1}", _ => $"Line {n}",
        };

        /// <summary>Of a voucher without a party of its own: whom it is with, from its version.</summary>
        private static string? PartyOf(JsonObject? v, int type)
        {
            if (v == null) return null;
            foreach (var k in new[] { "customer", "supplier", "worker", "toBranch", "project" }) if (Text(v[k]) is { Length: > 0 } t) return t;
            var lines = Rows(v, "lines");
            if (lines.Count == 0) return null;
            var of = type is 3 or 4 ? lines.Skip(1).ToList() : type is 7 or 8 ? lines.Take(1).ToList() : lines;
            return of.Count == 0 ? null : Text(of[0]["ledger"]) + (of.Count > 1 ? $" + {of.Count - 1} more" : "");
        }

        /// <summary>What stock costs (Stock Journal, Job Work), for those without View on Finance Stock Value: as the pages of these vouchers do.</summary>
        private static void HideCosts(JsonObject? v)
        {
            if (v == null) return;
            v.Remove("extras");
            foreach (var i in Rows(v, "items")) i.Remove("rate");
        }

        // ── values ──

        private static JsonObject? Parse(string? json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            try { return JsonNode.Parse(json) as JsonObject; } catch (JsonException) { return null; }
        }

        private static List<JsonObject> Rows(JsonObject? v, string key) => (v?[key] as JsonArray)?.OfType<JsonObject>().ToList() ?? new();

        private static string Text(JsonNode? n) => n is not JsonValue v ? "" : v.TryGetValue<string>(out var s) ? s.Trim() : v.ToJsonString();

        private static decimal? Number(JsonNode? n) => decimal.TryParse(Text(n), NumberStyles.Number | NumberStyles.AllowExponent, CultureInfo.InvariantCulture, out var d) ? d : null;

        private static string Money(decimal d) => d.ToString("N2", India);
        private static string Qty(decimal d) => d.ToString("#,##0.####", India);
        private static string Amount(JsonObject? v) => Number(v?["amount"]) is { } d ? Money(d) : "";
        private static string Or(string s) => s == "" ? "—" : s;

        private static string Date(JsonNode? n)
        {
            var s = Text(n);
            return DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture) : s;
        }

        private static string Label(string key)
        {
            if (Labels.TryGetValue(key, out var l)) return l;
            var words = Regex.Replace(key, "([a-z0-9])([A-Z])", "$1 $2").ToLowerInvariant();
            return words.Length == 0 ? key : char.ToUpperInvariant(words[0]) + words[1..];
        }

        private static string Value(string key, JsonNode? n)
        {
            if (n == null) return "";
            if (key == "placeOfSupply") return Gstr1Rules.StateName(Text(n));
            if (key == "received")
            {
                var r = n as JsonObject ?? Parse(Text(n));
                return r == null ? Text(n) : string.Join("\n", new[] { Text(r["receipt"]), Amount(r), Text(r["ledger"]) }.Where(x => x != ""));
            }
            if (n is not JsonValue) return n.ToJsonString();
            var t = Text(n);
            if (t is "true" or "false") return t == "true" ? "Yes" : "No";
            return Number(n) is { } d && !(n.AsValue().TryGetValue<string>(out _)) ? Qty(d) : Date(n);
        }
    }
}
