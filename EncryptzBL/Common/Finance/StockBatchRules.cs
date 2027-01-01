using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Batch / Expiry (page 45): a batch is worth its quantity at the item's cost in the branch, split first over the
    /// godowns and then over the batches, so the rows add up to the Stock Summary. Without the Stock Value right no
    /// value leaves the API.
    /// </summary>
    public static class StockBatchRules
    {
        public static StockBatchListDto Build(StockBatchListDto s, IReadOnlyList<BatchItemRow> items, IReadOnlyList<StockBatchLineDto> rows)
        {
            var order = s.Godowns.Select((g, i) => (g.GodownId, i)).ToDictionary(x => x.GodownId, x => x.i);
            var byItem = rows.ToLookup(r => r.ItemId);
            foreach (var item in items)
            {
                var godowns = byItem[item.ItemId].GroupBy(r => r.GodownId).OrderBy(g => order.GetValueOrDefault(g.Key, int.MaxValue))
                    .Select(g => g.OrderBy(r => r.ExpiryDate ?? DateTime.MaxValue).ThenBy(r => r.BatchNo, StringComparer.OrdinalIgnoreCase).ToList()).ToList();
                if (s.ShowValue)
                {
                    var qtys = godowns.Select(g => g.Sum(r => r.Qty)).ToList();
                    var worth = StockSummaryRules.Split(qtys, item.Qty, item.Value);
                    for (var g = 0; g < godowns.Count; g++)
                    {
                        var parts = StockSummaryRules.Split(godowns[g].Select(r => r.Qty).ToList(), qtys[g], worth[g]);
                        for (var i = 0; i < parts.Count; i++) godowns[g][i].Value = parts[i];
                    }
                }
                s.Items.Add(new BatchItemDto
                {
                    ItemId = item.ItemId, Name = item.Name, Code = item.Code, ItemGroupId = item.ItemGroupId, UnitSymbol = item.UnitSymbol, Decimals = item.Decimals,
                    Rate = s.ShowValue ? StockSummaryRules.UnitCost(item.Qty, item.Value) : null,
                });
                s.Rows.AddRange(godowns.SelectMany(g => g));
            }
            return s;
        }

        /// <summary>One batch out of the list of its item; null when the branch never had it.</summary>
        public static StockBatchDetailDto? Detail(StockBatchListDto list, int itemId, string batchNo)
        {
            var item = list.Items.FirstOrDefault(i => i.ItemId == itemId);
            var rows = list.Rows.Where(r => r.ItemId == itemId && string.Equals(r.BatchNo, batchNo, StringComparison.OrdinalIgnoreCase)).ToList();
            if (item == null || rows.Count == 0) return null;
            return new StockBatchDetailDto
            {
                On = list.On, ShowValue = list.ShowValue, Item = item, BatchNo = rows[0].BatchNo, ExpiryDate = rows[0].ExpiryDate, OtherExpiry = rows[0].OtherExpiry,
                InDate = rows[0].InDate, InFrom = rows[0].InFrom, Rows = rows.Where(r => r.Qty != 0).ToList(), Godowns = list.Godowns, Updating = list.Updating.Count > 0,
            };
        }
    }
}
