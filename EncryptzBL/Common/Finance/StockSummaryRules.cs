using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Stock Summary (page 37): puts the figures of fin.sp_StockSummary together. The cost is per item and branch, so a
    /// godown's or a batch's stock is worth its quantity at that cost; the parts always add up to the item's value.
    /// Without the Stock Value right no value leaves the API.
    /// </summary>
    public static class StockSummaryRules
    {
        public const int MaxTake = 2000;

        public static decimal? UnitCost(decimal qty, decimal value) => qty == 0 ? null : value / qty;

        private static decimal Money(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

        /// <summary>The value of each part of an item's stock; the last part takes the rounding.</summary>
        public static List<decimal> Split(IReadOnlyList<decimal> parts, decimal qty, decimal value)
        {
            var unit = UnitCost(qty, value) ?? 0;
            var values = parts.Select(p => Money(p * unit)).ToList();
            if (values.Count > 0 && qty != 0 && parts.Sum() == qty) values[^1] += value - values.Sum();
            return values;
        }

        public static StockSummaryDto Build(StockSummaryDto s, IReadOnlyList<StockFigureRow> figures, IReadOnlyList<StockSummaryItemDto> items, IReadOnlyList<StockBatchRow> batches)
        {
            var byItem = figures.ToLookup(f => f.ItemId);
            var batchesOf = batches.ToLookup(b => b.ItemId);
            var order = s.Godowns.Select((g, i) => (g.GodownId, i)).ToDictionary(x => x.GodownId, x => x.i);
            foreach (var item in items)
            {
                var rows = byItem[item.ItemId].OrderBy(r => order.GetValueOrDefault(r.GodownId, int.MaxValue)).ToList();
                decimal qty = rows.Sum(r => r.CloseQty), value = rows.Sum(r => r.CloseValue);
                var unit = UnitCost(qty, value);
                var worth = Split(rows.Select(r => r.CloseQty).ToList(), qty, value);
                var chosen = s.GodownId is { } g ? rows.Where(r => r.GodownId == g).ToList() : rows;
                if (s.GodownId != null && chosen.Count == 0 && rows.Count > 0) continue;       // nothing of it in that godown

                item.OpenQty = chosen.Sum(r => r.OpenQty);
                var all = s.GodownId == null;                                                  // the branch: a godown transfer is neither in nor out
                item.InQty = chosen.Sum(r => r.InQty - (all ? r.MovedInQty : 0));
                item.OutQty = chosen.Sum(r => r.OutQty - (all ? r.MovedOutQty : 0));
                item.CloseQty = chosen.Sum(r => r.CloseQty);
                if (s.ShowValue)
                {
                    item.Rate = unit;
                    item.CloseValue = s.GodownId == null ? value : rows.Select((r, i) => r.GodownId == s.GodownId ? worth[i] : 0).Sum();
                    if (s.GodownId == null)
                    {
                        item.OpenValue = rows.Sum(r => r.OpenValue);
                        item.InValue = rows.Sum(r => r.InValue - r.MovedInValue);
                        item.OutValue = rows.Sum(r => r.OutValue - r.MovedOutValue);
                    }
                }
                s.Items.Add(item);

                for (var i = 0; i < rows.Count; i++)
                    if (rows[i].CloseQty != 0 && (s.GodownId == null || rows[i].GodownId == s.GodownId))
                        s.ByGodown.Add(new StockGodownItemDto { GodownId = rows[i].GodownId, ItemId = item.ItemId, Qty = rows[i].CloseQty, Value = s.ShowValue ? worth[i] : null });

                var lots = batchesOf[item.ItemId].Where(b => s.GodownId == null || b.GodownId == s.GodownId)
                    .GroupBy(b => b.BatchNo).Select(b => new StockBatchDto { ItemId = item.ItemId, BatchNo = b.Key, ExpiryDate = b.Max(x => x.ExpiryDate), Qty = b.Sum(x => x.Qty) })
                    .Where(b => b.Qty != 0).OrderBy(b => b.ExpiryDate ?? DateTime.MaxValue).ThenBy(b => b.BatchNo).ToList();
                if (s.ShowValue && lots.Count > 0)
                {
                    var v = Split(lots.Select(b => b.Qty).ToList(), item.CloseQty, item.CloseValue ?? 0);
                    for (var i = 0; i < lots.Count; i++) lots[i].Value = v[i];
                }
                s.Batches.AddRange(lots);
            }
            return s;
        }

        /// <summary>The ledger's head and rows as the caller may see them.</summary>
        public static StockLedgerDto Shape(StockLedgerDto l)
        {
            var h = l.Item;
            h.CloseQty = h.OpenQty + h.InQty - h.OutQty;
            h.CloseValue = (h.OpenValue ?? 0) + (h.InValue ?? 0) - (h.OutValue ?? 0);
            h.Rate = UnitCost(h.CloseQty, h.CloseValue.Value);
            if (l.GodownId != null)
            {
                h.OpenValue = h.InValue = h.OutValue = h.CloseValue = h.Rate = null;       // the cost is the branch's
                foreach (var r in l.Rows) r.BalValue = null;
            }
            if (l.ShowValue) return l;
            h.OpenValue = h.InValue = h.OutValue = h.CloseValue = h.Rate = null;
            foreach (var r in l.Rows) { r.Value = null; r.BalValue = null; }
            return l;
        }
    }
}
