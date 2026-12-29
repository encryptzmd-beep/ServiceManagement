using System.Globalization;

namespace EncryptzBL.Common.Finance
{
    /// <summary>A row of fin.sp_Master_InUse: what an item (by branch), a godown (by item) or a ledger (by branch, Dr +) still holds.</summary>
    public sealed class InUseRow
    {
        public string? Name { get; set; }
        public decimal Amount { get; set; }
        public string? Unit { get; set; }
    }

    /// <summary>What a master still holds, in words, asked before it is deactivated.</summary>
    public static class InUseRules
    {
        public const string Item = "item", Godown = "godown", Ledger = "ledger";
        private const int Shown = 3;
        private static readonly CultureInfo India = CultureInfo.GetCultureInfo("en-IN");

        private static string Join(IEnumerable<string> parts, int count)
            => string.Join(", ", parts.Take(Shown)) + (count > Shown ? $" and {count - Shown} more" : "");

        private static string Qty(InUseRow r) => (r.Amount.ToString("0.####", CultureInfo.InvariantCulture) + " " + r.Unit).Trim();

        /// <summary>Empty when nothing is left.</summary>
        public static string Text(string kind, IReadOnlyList<InUseRow> rows)
        {
            if (rows.Count == 0) return "";
            return kind switch
            {
                Item => "It still has stock: " + Join(rows.Select(r => $"{Qty(r)} in {r.Name}"), rows.Count) + ".",
                Ledger => "It still has a balance: " + Join(rows.Select(r => $"{Math.Abs(r.Amount).ToString("N2", India)} {(r.Amount > 0 ? "Dr" : "Cr")} in {r.Name}"), rows.Count) + ".",
                _ => Join(rows.Select(r => $"{Qty(r)} of {r.Name}"), rows.Count),
            };
        }

        /// <summary>A godown with goods in it is not deactivated; null when it is empty.</summary>
        public static string? GodownProblem(string? godown, IReadOnlyList<InUseRow> rows)
            => rows.Count == 0 ? null : $"{godown} still has stock: {Text(Godown, rows)}. Move it with a Godown Transfer first.";
    }
}
