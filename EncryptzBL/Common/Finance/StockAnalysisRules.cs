using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Stock Analysis (page 47): how an item moves, what to order and how old the stock is.</summary>
    public static class StockAnalysisRules
    {
        public const int Fast = 1, Normal = 2, Slow = 3, NotMoving = 4, OutOfStock = 5;
        /// <summary>Stock that lasts up to so many days is fast, or normal.</summary>
        public const int FastDays = 30, NormalDays = 90;
        /// <summary>The periods of the movement report.</summary>
        public static readonly int[] Periods = { 30, 90, 180, 365 };
        public const int DefaultPeriod = 90;
        /// <summary>The last day of each age but the last.</summary>
        private static readonly int[] AgeEnds = { 30, 60, 90, 180 };

        public static int Period(int? days) => days is { } d && Periods.Contains(d) ? d : DefaultPeriod;

        public static decimal InMonth(decimal wentOut, int days) => wentOut <= 0 ? 0 : Math.Round(wentOut * 30 / Math.Max(1, days), 2, MidpointRounding.AwayFromZero);

        /// <summary>The rows with their class; an item without stock that nothing went out of is left out.</summary>
        public static List<StockMovementRowDto> Movement(IEnumerable<StockMovementRowDto> rows, int days, bool showValue)
        {
            var list = new List<StockMovementRowDto>();
            foreach (var r in rows)
            {
                r.InMonth = InMonth(r.WentOut, days);
                if (r.Qty <= 0)
                {
                    if (r.WentOut <= 0) continue;
                    r.Moves = OutOfStock;
                }
                else if (r.WentOut <= 0) { r.WentOut = 0; r.Moves = NotMoving; }      // more came back than went out
                else
                {
                    var lasts = r.Qty * Math.Max(1, days) / r.WentOut;
                    r.Moves = lasts <= FastDays ? Fast : lasts <= NormalDays ? Normal : Slow;
                    r.Lasts = (int)Math.Min(99999, Math.Floor(lasts));
                }
                if (!showValue) r.Value = null;
                list.Add(r);
            }
            return list;
        }

        public static decimal? Level(StockReorderRowDto r) => r.BranchLevel ?? r.ItemLevel;

        /// <summary>Up to the level, at least the minimum order quantity; nothing while stock, orders and goods on the way reach the level.</summary>
        public static decimal ToOrder(StockReorderRowDto r)
        {
            var level = Level(r) ?? 0;
            var missing = level - r.Qty - r.OnOrder - r.OnTheWay;
            if (level <= 0 || missing <= 0) return 0;
            var step = (decimal)Math.Pow(10, Math.Clamp(r.Decimals, 0, 4));
            return Math.Ceiling(Math.Max(missing, r.MinOrderQty ?? 0) * step) / step;
        }

        public static List<StockReorderRowDto> Reorder(List<StockReorderRowDto> rows, bool showRate)
        {
            foreach (var r in rows)
            {
                r.InMonth = InMonth(r.WentOut, r.Days);
                r.ToOrder = ToOrder(r);
                if (!showRate) r.LastRate = null;
                r.Amount = r.LastRate is { } rate ? Math.Round(r.ToOrder * rate, 2, MidpointRounding.AwayFromZero) : null;
            }
            return rows;
        }

        /// <summary>0: up to 30 days old, 1: 60, 2: 90, 3: 180, 4: older.</summary>
        public static int Age(DateTime on, DateTime inDate)
        {
            var days = (on.Date - inDate.Date).Days;
            var at = Array.FindIndex(AgeEnds, e => days <= e);
            return at < 0 ? AgeEnds.Length : at;
        }

        /// <summary>The rows with their ages, the oldest stock first. The values of the ages add up to the item's.</summary>
        public static List<StockAgeingRowDto> Ageing(List<StockAgeingRowDto> rows, IEnumerable<StockAgeRow> days, DateTime on, bool showValue)
        {
            var of = days.ToLookup(d => d.ItemId);
            foreach (var r in rows)
            {
                foreach (var d in of[r.ItemId])
                {
                    r.Ages[Age(on, d.InDate)] += d.Qty;
                    if (r.Oldest == null || d.InDate < r.Oldest) (r.Oldest, r.Opening) = (d.InDate, d.Opening);
                }
                if (showValue)
                {
                    var used = Enumerable.Range(0, r.Ages.Length).Where(i => r.Ages[i] != 0).ToList();
                    var worth = StockSummaryRules.Split(used.Select(i => r.Ages[i]).ToList(), r.Qty, r.Value ?? 0);
                    r.AgeValues = new decimal[r.Ages.Length];
                    for (var i = 0; i < used.Count; i++) r.AgeValues[used[i]] = worth[i];
                }
                else r.Value = null;
            }
            return rows.OrderBy(r => r.Oldest ?? DateTime.MaxValue).ThenBy(r => r.Name, StringComparer.OrdinalIgnoreCase).ToList();
        }
    }
}
