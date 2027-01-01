using System.Text.Json;
using System.Text.Json.Nodes;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Approvals (page 59), apart from the database.</summary>
    public static class ApprovalRules
    {
        public const int Waiting = 1, SentBack = 2, Approved = 3, Withdrawn = 4;
        public const string Request = "R", Order = "O";

        /// <summary>The voucher types a rule can be for: Purchase, Payment, Journal, Purchase Order. No other save looks at the rules.</summary>
        public static readonly int[] Types = { 2, 4, 5, 10 };
        /// <summary>Of these, the ones kept outside the books while they wait.</summary>
        public static bool IsHeld(int type) => type is 2 or 4 or 5;

        public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        /// <summary>The rule with the highest amount up to this one; of the branch before every branch. Null: no approval.</summary>
        public static ApprovalRuleRow? RuleFor(IEnumerable<ApprovalRuleRow> rules, decimal amount) =>
            rules.Where(r => r.MinAmount <= amount).OrderByDescending(r => r.MinAmount).ThenByDescending(r => r.LocationId).FirstOrDefault();

        public static string HeldText(int type, string? role, string? changeOf)
        {
            var by = string.IsNullOrEmpty(role) ? "approval" : $"approval by {role}";
            return changeOf == null ? $"{Name(type)} is waiting for {by}. It gets its number when it is approved."
                                    : $"The change of {changeOf} is waiting for {by}. The books keep it as it was until then.";
        }

        public static string Name(int type) => type switch { 2 => "The purchase", 4 => "The payment", 5 => "The journal", 10 => "The order", _ => "The voucher" };

        public static string? Reason(string? text) =>
            string.IsNullOrWhiteSpace(text) ? "Type why the voucher is sent back." : text.Trim().Length > 200 ? "The reason is at most 200 characters." : null;

        /// <summary>A version as the Audit Trail keeps it, without the number it would have got.</summary>
        public static string? WithoutNumber(string? snapshot)
        {
            if (Parse(snapshot) is not { } v) return snapshot;
            v.Remove("voucherNo");
            return v.ToJsonString();
        }

        /// <summary>What the page shows of it: every field of a new one; of a change, what is different.</summary>
        public static List<VoucherTrailChangeDto> Fields(string? oldSnapshot, string? snapshot, int type, bool billsApart)
        {
            JsonObject? before = Parse(oldSnapshot), now = Parse(snapshot);
            if (now == null) return new();
            if (before == null && billsApart)
                foreach (var l in (now["lines"] as JsonArray)?.OfType<JsonObject>() ?? Array.Empty<JsonObject>()) l.Remove("allocations");
            if (before == null) now.Remove("voucherNo");
            var list = VoucherTrailRules.Changes(before, now, type, type is 2 or 10);
            if (type == 4 && list.Count(f => f.Field.StartsWith("Line ")) == 1) list.First(f => f.Field.StartsWith("Line ")).Field = "Paid to";
            return list;
        }

        private static JsonObject? Parse(string? json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            try { return JsonNode.Parse(json) as JsonObject; } catch (JsonException) { return null; }
        }

        /// <summary>The voucher as the page shows it while it waits: what the trial save gave it (number, ids) is taken away again.</summary>
        public static VoucherDto View(VoucherDto saved, VoucherDto typed)
        {
            var advance = "ADV/" + saved.VoucherNo;
            foreach (var a in saved.Lines.SelectMany(l => l.Allocations))
            {
                a.AllocationId = 0;
                if (a.AllocType == 3 && a.RefNo == advance) a.RefNo = null;
            }
            saved.VoucherId = typed.VoucherId;
            saved.Version = typed.Version;
            saved.ManualNo = typed.ManualNo;
            if (typed.VoucherId == 0) saved.VoucherNo = null;
            saved.PreviousId = saved.NextId = null;
            return saved;
        }

        public static PurchaseDto View(PurchaseDto saved, PurchaseDto typed)
        {
            foreach (var i in saved.Items) i.VoucherItemId = 0;
            saved.VoucherId = typed.VoucherId;
            saved.Version = typed.Version;
            saved.ManualNo = typed.ManualNo;
            if (typed.VoucherId == 0) saved.VoucherNo = null;
            saved.PreviousId = saved.NextId = null;
            saved.ConfirmDuplicate = typed.ConfirmDuplicate;
            return saved;
        }
    }
}
