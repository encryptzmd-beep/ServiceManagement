using System.Globalization;
using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// BOM (page 42, ProjectDB 107): what is checked before the save, and what its history says. The procedure checks again what
    /// needs the database: the items, their decimals, a second BOM for an item, and a BOM that would be made from itself.
    /// </summary>
    public static class BomRules
    {
        public const string Entity = "Bom";
        public const int MaxLines = 500, MaxExtras = 50;
        private const decimal MaxQty = 9_999_999_999m, MaxAmount = 999_999_999_999m;

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(BomDto dto, bool showValue)
        {
            if (dto.ItemId <= 0) return "Choose the item made.";
            if (dto.Qty <= 0 || dto.Qty > MaxQty) return "Type how many the quantities below are for.";
            dto.Note = Clean(dto.Note);
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            dto.Components = (dto.Components ?? new()).Where(l => l != null).ToList();
            dto.ByProducts = (dto.ByProducts ?? new()).Where(l => l != null).ToList();
            dto.Extras = (dto.Extras ?? new()).Where(e => e != null).ToList();
            if (dto.Components.Count == 0) return "Add at least one component.";
            if (dto.Components.Count + dto.ByProducts.Count > MaxLines) return $"A BOM has at most {MaxLines} lines.";
            foreach (var l in dto.Components.Concat(dto.ByProducts))
            {
                if (l.ItemId <= 0) return "Item not found.";
                if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {Name(l)}.";
            }
            foreach (var l in dto.Components)
            {
                if (l.LossPct is < 0 or > 100) return $"The loss of {Name(l)} is between 0 and 100 %.";
                l.LossPct = Math.Round(l.LossPct, 2, MidpointRounding.AwayFromZero);
                l.UnitCost = null;
            }
            foreach (var l in dto.ByProducts)
            {
                l.LossPct = 0;
                if (l.UnitCost is < 0 or > MaxAmount) return $"The cost of {Name(l)} is 0 or more.";
                if (l.UnitCost == null && showValue) return $"Type the cost of one {Name(l)}, or 0 when it is worth nothing.";
                if (l.UnitCost is { } c) l.UnitCost = Math.Round(c, 4, MidpointRounding.AwayFromZero);
            }
            foreach (var e in dto.Extras)
            {
                e.Name = Clean(e.Name);
                e.Amount = Math.Round(e.Amount, 2, MidpointRounding.AwayFromZero);
                if (e.Name == null || e.Amount <= 0 || e.Amount > MaxAmount) return "Type what each extra cost is for, and an amount above 0.";
                if (e.Name.Length > 100) return "What an extra cost is for is at most 100 characters.";
            }
            return dto.Extras.Count > MaxExtras ? $"At most {MaxExtras} extra costs." : null;
        }

        /// <summary>Someone who may not see costs saves: the typed costs and extra costs stay as they are saved.</summary>
        public static void KeepCosts(BomDto dto, BomDto? saved)
        {
            foreach (var l in dto.ByProducts ?? new()) if (l != null) l.UnitCost = saved?.ByProducts.FirstOrDefault(o => o.ItemId == l.ItemId)?.UnitCost;
            dto.Extras = saved?.Extras.ToList() ?? new();
        }

        public static void HideCosts(BomDto b)
        {
            foreach (var l in b.Components.Concat(b.ByProducts)) l.UnitCost = null;
            b.Extras.Clear();
        }

        /// <summary>The lines as fin.sp_Bom_Save reads them.</summary>
        public static string LinesJson(BomDto b) => JsonSerializer.Serialize(
            b.Components.Select(l => new { side = 1, itemId = l.ItemId, qty = l.Qty, lossPct = l.LossPct, unitCost = (decimal?)null })
            .Concat(b.ByProducts.Select(l => new { side = 2, itemId = l.ItemId, qty = l.Qty, lossPct = 0m, unitCost = l.UnitCost })));
        public static string ExtrasJson(BomDto b) => JsonSerializer.Serialize(b.Extras.Select(e => new { name = e.Name, amount = e.Amount }));

        /// <summary>
        /// What the history says (old = null: a new one). No amount is in it: the history and the Audit Trail are also
        /// read by people who may not see costs, so a changed cost only says that it changed.
        /// </summary>
        public static string Changes(BomDto? old, BomDto now)
        {
            var list = new List<(string, object?, object?)>
            {
                ("Item made", old?.ItemName, now.ItemName),
                ("For", old == null ? null : Qty(old.Qty, old.UnitSymbol), Qty(now.Qty, now.UnitSymbol)),
                ("Note", old?.Note, now.Note),
            };
            Side("", old?.Components, now.Components, l => Qty(l.Qty, l.UnitSymbol) + (l.LossPct > 0 ? $", loss {Num(l.LossPct)} %" : ""));
            Side("By-product: ", old?.ByProducts, now.ByProducts, l => Qty(l.Qty, l.UnitSymbol));
            if (old != null)
                foreach (var l in now.ByProducts)
                    if (old.ByProducts.FirstOrDefault(o => o.ItemId == l.ItemId) is { } was && was.UnitCost != l.UnitCost) list.Add(($"Cost of {l.ItemName}", "", "changed"));
            var a = old?.Extras.Select(e => (e.Name, e.Amount)).ToList() ?? new();
            if (!a.SequenceEqual(now.Extras.Select(e => (e.Name, e.Amount)))) list.Add(("Extra costs", "", old == null || a.Count == 0 ? "added" : now.Extras.Count == 0 ? "removed" : "changed"));
            return FinanceRules.Changes(list);

            void Side(string prefix, List<BomLineDto>? before, List<BomLineDto> after, Func<BomLineDto, string> text)
            {
                foreach (var l in after) list.Add((prefix + l.ItemName, before?.FirstOrDefault(o => o.ItemId == l.ItemId) is { } o ? text(o) : null, text(l)));
                foreach (var o in before ?? new()) if (after.All(l => l.ItemId != o.ItemId)) list.Add((prefix + o.ItemName, text(o), "removed"));
            }
        }

        /// <summary>The change of an item that a BOM's quantities do not survive.</summary>
        public static bool ItemChanges(ItemDto old, ItemDto dto) => dto.BaseUnitId != old.BaseUnitId || dto.Kind != old.Kind || dto.MaintainStock != old.MaintainStock;
        public static string? ItemLockProblem(IReadOnlyList<string> boms)
            => boms.Count == 0 ? null : $"The base unit and Maintain stock cannot be changed: this item is on the BOM of {string.Join(", ", boms)}.";

        private static string Name(BomLineDto l) => string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;
        private static string Num(decimal n) => n.ToString("0.####", CultureInfo.InvariantCulture);
        private static string Qty(decimal n, string? unit) => $"{Num(n)} {unit}".Trim();
        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }
}
