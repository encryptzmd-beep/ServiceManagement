namespace EncryptzBL.Common.Finance
{
    /// <summary>One stock movement of an item at a branch, as fin.sp_StockCost_Load gives it (ProjectDB 102).</summary>
    public class StockCostMove
    {
        public long StockMoveId { get; set; }
        public DateTime MoveDate { get; set; }
        public int SourceKind { get; set; }
        public int SourceId { get; set; }
        public int SourceLine { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
        public decimal? Rate { get; set; }
        public decimal? Value { get; set; }
        public bool IsCosted { get; set; }
        /// <summary>0 = the opening stock.</summary>
        public int VoucherTypeId { get; set; }
        /// <summary>A purchase return from a bill goes out at the cost of the bill line; an item made in a stock journal or by a job worker comes in at what was used for it (ProjectDB 106, 112).</summary>
        public decimal? FixedValue { get; set; }
        /// <summary>A sales return's sale, a purchase return's purchase, or the issue goods come back from a project on (ProjectDB 117).</summary>
        public long? FromMoveId { get; set; }
        /// <summary>One side of a move between two godowns of the branch: a godown transfer, goods sent to a job worker, or back unused (ProjectDB 112).</summary>
        public bool Moved { get; set; }
    }

    /// <summary>The cost of a movement that is not what the database has.</summary>
    public sealed record StockCostChange(long Id, decimal Rate, decimal Value);

    /// <summary>
    /// What each stock movement of one item at one branch costs (Average or FIFO). Purchases keep their own value;
    /// a sale goes out at cost; a sales return comes back at what its sale went out at; a purchase return goes out at
    /// its bill's cost. Stock sold before it came in takes the last known cost, corrected by the purchase that covers it.
    /// A physical stock (page 39) corrects the quantity at the end of its day: a shortage goes out at cost, an extra comes in
    /// at the average cost of what is there, or at the last known cost. A godown transfer (page 40) changes neither the quantity nor
    /// the value of the branch: both its movements are worth the goods at their cost after the day's inward. An item made in a stock journal
    /// (page 41) or by a job worker (page 44) comes in at the cost of the goods used for it, given in FixedValue; goods sent to a job worker and
    /// back unused are moved like a godown transfer. Goods issued to a project (page 49) go out at cost, and come back at what they went out at. When the quantity reaches 0 the value does too, so rounding never leaves money on an empty shelf.
    /// </summary>
    public static class StockCosting
    {
        public const int Average = 1, Fifo = 2;
        public const int SalesReturnType = 7, PhysicalStockType = 14, GodownTransferType = 20, StockJournalType = 13, JobWorkOutType = 17, JobWorkInType = 18, ProjectIssueType = 21, ProjectReturnType = 22;

        /// <summary>The order on one day: inward, stock journals, godown transfers and job work, outward, sales returns and goods back from projects, then the physical stock (as fin.sp_StockItemLedger lists them, ProjectDB 117).</summary>
        public static int DayRank(StockCostMove m) => m.VoucherTypeId switch
        {
            PhysicalStockType => 5,
            StockJournalType => 1,
            GodownTransferType or JobWorkOutType or JobWorkInType => 2,
            _ => m.QtyOut > 0 ? 3 : m.VoucherTypeId is SalesReturnType or ProjectReturnType ? 4 : 0,
        };

        private sealed class Layer { public long MoveId; public decimal Qty; public decimal Value; }
        private sealed class Short { public long MoveId; public decimal Qty; public decimal Value; }

        private static decimal Money(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

        /// <summary>The value of a part of something: all of it when the part is the whole.</summary>
        private static decimal Part(decimal value, decimal part, decimal whole) => part >= whole ? value : Money(value * part / whole);

        /// <summary>The value of every movement, by its id.</summary>
        public static Dictionary<long, decimal> Values(int costing, IEnumerable<StockCostMove> moves)
        {
            var cost = new Dictionary<long, decimal>();
            var outQty = new Dictionary<long, decimal>();
            var layers = new LinkedList<Layer>();            // Average keeps one
            var shorts = new Queue<Short>();
            var moved = new Dictionary<(int, int), decimal>();      // a transfer's line: its two movements are worth the same
            decimal onHand = 0, lastUnit = 0;

            decimal Take(Layer l, decimal qty)
            {
                var v = Part(l.Value, qty, l.Qty);
                l.Qty -= qty; l.Value -= v; onHand -= qty;
                if (l.Qty <= 0) layers.Remove(l);
                return v;
            }

            // what these pieces cost, without taking them
            decimal Peek(decimal qty)
            {
                decimal total = 0;
                foreach (var l in layers)
                {
                    if (qty <= 0) break;
                    var n = Math.Min(qty, l.Qty);
                    total += Part(l.Value, n, l.Qty);
                    qty -= n;
                }
                return total + (qty > 0 ? Money(qty * lastUnit) : 0);
            }

            foreach (var m in moves.OrderBy(x => x.MoveDate).ThenBy(DayRank).ThenBy(x => x.SourceId).ThenBy(x => x.SourceLine).ThenBy(x => x.StockMoveId))
            {
                if (m.VoucherTypeId == GodownTransferType || m.Moved)
                {
                    var line = (m.SourceId, m.SourceLine);
                    if (!moved.TryGetValue(line, out var worth)) moved[line] = worth = Peek(m.QtyIn + m.QtyOut);
                    cost[m.StockMoveId] = worth;
                    continue;
                }
                if (m.QtyIn > 0)
                {
                    var value = m.Value ?? Money(m.QtyIn * (m.Rate ?? 0));
                    if (m.VoucherTypeId is StockJournalType or JobWorkInType && m.FixedValue is { } made) value = made;
                    if (m.VoucherTypeId is SalesReturnType or ProjectReturnType && m.FromMoveId is { } sale && outQty.TryGetValue(sale, out var sold))
                        value = Part(cost[sale], m.QtyIn, sold);
                    if (m.VoucherTypeId == PhysicalStockType)      // found at a count: what the others cost; never costed before: as it was written
                    {
                        var there = layers.Sum(l => l.Value);
                        if (onHand > 0 && there > 0) value = Money(m.QtyIn * there / onHand);
                        else if (lastUnit > 0) value = Money(m.QtyIn * lastUnit);
                    }
                    cost[m.StockMoveId] = value;
                    if (value > 0) lastUnit = value / m.QtyIn;

                    decimal qty = m.QtyIn, left = value;
                    while (qty > 0 && shorts.Count > 0)      // it covers what was sold before it came in
                    {
                        var s = shorts.Peek();
                        var n = Math.Min(s.Qty, qty);
                        var real = Part(left, n, qty);
                        var guess = Part(s.Value, n, s.Qty);
                        cost[s.MoveId] += real - guess;
                        s.Qty -= n; s.Value -= guess; qty -= n; left -= real;
                        if (s.Qty <= 0) shorts.Dequeue();
                    }
                    if (qty <= 0) continue;
                    onHand += qty;
                    if (costing != Fifo && layers.First is { } pool) { pool.Value.Qty += qty; pool.Value.Value += left; }
                    else layers.AddLast(new Layer { MoveId = m.StockMoveId, Qty = qty, Value = left });
                    continue;
                }

                decimal need = m.QtyOut, total = 0;
                if (need <= onHand && costing != Fifo && m.FixedValue is { } bill && layers.First is { } only && need < only.Value.Qty)
                {
                    total = Math.Clamp(bill, 0, only.Value.Value);
                    only.Value.Qty -= need; only.Value.Value -= total; onHand -= need;
                    need = 0;
                }
                if (costing == Fifo && m.FixedValue != null && m.FromMoveId is { } bought && layers.FirstOrDefault(l => l.MoveId == bought) is { } own)
                {
                    var n = Math.Min(need, own.Qty);
                    total += Take(own, n);
                    need -= n;
                }
                while (need > 0 && layers.First is { } first)
                {
                    var n = Math.Min(need, first.Value.Qty);
                    total += Take(first.Value, n);
                    need -= n;
                }
                if (m.QtyOut > need && total > 0) lastUnit = total / (m.QtyOut - need);
                if (need > 0)
                {
                    var guess = Money(need * lastUnit);
                    shorts.Enqueue(new Short { MoveId = m.StockMoveId, Qty = need, Value = guess });
                    total += guess;
                }
                cost[m.StockMoveId] = total;
                outQty[m.StockMoveId] = m.QtyOut;
            }
            return cost;
        }

        /// <summary>Only the movements whose cost must be written: outward and sales returns that changed, and those never costed.</summary>
        public static List<StockCostChange> Changes(int costing, IReadOnlyList<StockCostMove> moves)
        {
            var values = Values(costing, moves);
            var list = new List<StockCostChange>();
            foreach (var m in moves)
            {
                var v = values[m.StockMoveId];
                if (m.IsCosted && m.Value == v) continue;
                list.Add(new StockCostChange(m.StockMoveId, Math.Round(v / (m.QtyIn + m.QtyOut), 4, MidpointRounding.AwayFromZero), v));
            }
            return list;
        }
    }
}
