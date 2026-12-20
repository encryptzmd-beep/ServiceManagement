using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>The rules of custom fields (Finance Settings › Custom fields, the ledger form's More details), apart from the database.</summary>
    public static class CustomFieldRules
    {
        public const int MaxActive = 20;
        public const int MaxValue = 200;

        public static readonly IReadOnlyDictionary<int, string> Kinds = new Dictionary<int, string>
            { [1] = "Text", [2] = "Number", [3] = "Date", [4] = "List", [5] = "Yes / No" };

        /// <summary>The options of a list, trimmed, without empty lines or repeats, in their order.</summary>
        public static List<string> OptionsOf(string? options) => (options ?? "")
            .Replace("\r", "").Split('\n').Select(o => o.Trim()).Where(o => o.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();

        /// <summary>Trims the field and checks it. Returns the problem, or null.</summary>
        public static string? Prepare(CustomFieldDto f)
        {
            f.Entity = "Ledger";
            f.Label = (f.Label ?? "").Trim();
            if (f.Label.Length == 0) return "Enter the label.";
            if (f.Label.Length > 40) return "The label is at most 40 characters.";
            if (!Kinds.ContainsKey(f.Kind)) return "Choose the type.";
            if (f.Kind == 4)
            {
                var options = OptionsOf(f.Options);
                if (options.Count == 0) return "Type the options of the list, one per line.";
                if (options.Any(o => o.Length > MaxValue)) return $"An option is at most {MaxValue} characters.";
                f.Options = string.Join("\n", options);
                if (f.Options.Length > 1000) return "The options are at most 1,000 characters in all.";
            }
            else f.Options = null;
            if (f.GroupId <= 0) f.GroupId = null;
            return null;
        }

        /// <summary>The group and every group under it.</summary>
        public static HashSet<int> GroupAndBelow(int groupId, IEnumerable<AccountGroupDto> groups)
        {
            var list = groups.ToList();
            var set = new HashSet<int> { groupId };
            bool added;
            do
            {
                added = false;
                foreach (var g in list)
                    if (g.ParentGroupId is int p && set.Contains(p) && set.Add(g.GroupId)) added = true;
            } while (added);
            return set;
        }

        /// <summary>The active fields a ledger of this group has, in their order.</summary>
        public static List<CustomFieldDto> FieldsFor(int groupId, IEnumerable<CustomFieldDto> fields, IEnumerable<AccountGroupDto> groups)
        {
            var g = groups.ToList();
            return fields.Where(f => f.IsActive && (f.GroupId == null || GroupAndBelow(f.GroupId.Value, g).Contains(groupId)))
                .OrderBy(f => f.SortOrder).ThenBy(f => f.CustomFieldId).ToList();
        }

        /// <summary>A value as it is kept: number with a dot, date yyyy-MM-dd, Yes/No 1/0, null when empty. Returns the problem, or null.</summary>
        public static string? Normalize(CustomFieldDto f, string? value, out string? kept)
        {
            kept = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
            if (kept == null) return f.IsRequired ? $"Enter {f.Label}." : null;
            if (kept.Length > MaxValue) return $"{f.Label} is at most {MaxValue} characters.";
            switch (f.Kind)
            {
                case 2:
                    if (!decimal.TryParse(kept.Replace(",", ""), NumberStyles.Number, CultureInfo.InvariantCulture, out var n))
                        return $"{f.Label} must be a number.";
                    kept = n.ToString("0.############", CultureInfo.InvariantCulture);
                    break;
                case 3:
                    if (!DateTime.TryParseExact(kept.Length > 10 ? kept[..10] : kept, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                        return $"{f.Label} must be a date.";
                    kept = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    break;
                case 4:
                    var typed = kept;
                    var hit = OptionsOf(f.Options).FirstOrDefault(o => string.Equals(o, typed, StringComparison.OrdinalIgnoreCase));
                    if (hit == null) return $"Choose {f.Label} from its list.";
                    kept = hit;
                    break;
                case 5:
                    kept = kept is "1" or "true" or "True" or "Yes" ? "1" : kept is "0" or "false" or "False" or "No" ? "0" : null;
                    if (kept == null) return $"{f.Label} is Yes or No.";
                    break;
            }
            return null;
        }

        /// <summary>
        /// The values a ledger saves: only its group's active fields, each checked and normalised.
        /// A field the ledger no longer has (another group) is left as it is. Returns the problem, or null.
        /// </summary>
        public static string? PrepareValues(List<CustomValueDto> values, List<CustomFieldDto> forLedger, out List<CustomValueDto> kept)
        {
            kept = new List<CustomValueDto>();
            var byId = values.Where(v => v != null).GroupBy(v => v.CustomFieldId).ToDictionary(g => g.Key, g => g.Last().Value);
            foreach (var f in forLedger)
            {
                byId.TryGetValue(f.CustomFieldId, out var raw);
                if (Normalize(f, raw, out var v) is { } problem) return problem;
                kept.Add(new CustomValueDto { CustomFieldId = f.CustomFieldId, Value = v });
            }
            return null;
        }

        /// <summary>A value as shown in the History: Yes / No for a switch, the date as dd-MM-yyyy.</summary>
        public static string? Shown(CustomFieldDto f, string? v)
        {
            if (string.IsNullOrEmpty(v)) return null;
            if (f.Kind == 5) return v == "1" ? "Yes" : "No";
            if (f.Kind == 3 && DateTime.TryParseExact(v, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                return d.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture);
            return v;
        }

        /// <summary>The ledger's History rows for its custom values: label old → new.</summary>
        public static IEnumerable<(string, object?, object?)> ValueChanges(List<CustomFieldDto> forLedger, IEnumerable<CustomValueDto> old, IEnumerable<CustomValueDto> now)
        {
            var o = old.ToDictionary(v => v.CustomFieldId, v => v.Value);
            var n = now.ToDictionary(v => v.CustomFieldId, v => v.Value);
            foreach (var f in forLedger)
            {
                if (!n.TryGetValue(f.CustomFieldId, out var nv)) continue;
                o.TryGetValue(f.CustomFieldId, out var ov);
                yield return (f.Label, Shown(f, ov), Shown(f, nv));
            }
        }

        /// <summary>The History rows of a field itself.</summary>
        public static string Changes(CustomFieldDto? o, CustomFieldDto n, string? oldGroup, string? newGroup) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Label", o?.Label, n.Label), ("Type", o == null ? null : Kinds.GetValueOrDefault(o.Kind), Kinds.GetValueOrDefault(n.Kind)),
            ("Options", o?.Options?.Replace("\n", ", "), n.Options?.Replace("\n", ", ")),
            ("For", o == null ? null : oldGroup ?? "All ledgers", newGroup ?? "All ledgers"),
            ("Required", o?.IsRequired, n.IsRequired), ("Active", o?.IsActive, n.IsActive),
        });

        /// <summary>Two History lists in one (the ledger's own fields and its custom values).</summary>
        public static string Merge(string a, string b)
        {
            if (a == "[]") return b;
            if (b == "[]") return a;
            return a[..^1] + "," + b[1..];
        }
    }
}
