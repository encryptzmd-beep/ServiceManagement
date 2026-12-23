using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The stock engine's rules (ProjectDB 93, fin.sp_Stock_Write): the checks that need no database, and the
    /// negative-stock choice. The database checks again what depends on the stock already there.
    /// </summary>
    public static class StockRules
    {
        /// <summary>SQL error number of a stock refusal (THROW 51010 in fin.sp_Stock_Write).</summary>
        public const int RefusalNumber = 51010;

        public const int SourceOpening = 0, SourceVoucher = 1;
        public const int NegativeAllow = 1, NegativeWarn = 2, NegativeBlock = 3;

        /// <summary>How negative stock is handled for an item: its own choice, else the setting Stock.Negative (default Warn).</summary>
        public static int NegativeMode(int? itemChoice, string? setting)
        {
            if (itemChoice is NegativeAllow or NegativeWarn or NegativeBlock) return itemChoice.Value;
            return (setting ?? "").Trim() switch { "Allow" => NegativeAllow, "Block" => NegativeBlock, _ => NegativeWarn };
        }

        /// <summary>The first problem of the lines before they go to the database, or null.</summary>
        public static string? Problem(IReadOnlyList<StockMoveInput>? moves)
        {
            if (moves == null) return "Nothing to write.";
            foreach (var m in moves)
            {
                if (m.ItemId <= 0) return "Item not found.";
                if (m.LocationId <= 0 || m.GodownId <= 0) return "Choose a godown of the branch.";
                if (m.Date == default) return "A stock line has no date.";
                if (m.QtyIn < 0 || m.QtyOut < 0 || (m.QtyIn == 0) == (m.QtyOut == 0) || m.Rate < 0)
                    return "Each stock line moves a quantity above 0 in or out, at a rate of 0 or more.";
                var serials = m.Serials.Select(s => s?.Trim() ?? "").Where(s => s.Length > 0).ToList();
                if (serials.Any(s => s.Length > 60)) return "A serial number has at most 60 letters.";
                if (serials.Count != serials.Distinct(StringComparer.OrdinalIgnoreCase).Count())
                    return "Serial number " + serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).First(g => g.Count() > 1).Key + " is typed twice.";
                if (m.BatchNo is { Length: > 40 }) return "A batch number has at most 40 letters.";
            }
            return null;
        }

        /// <summary>The warnings fin.sp_Stock_Write returns (one per line), as a list.</summary>
        public static List<string> Warnings(string? text)
            => string.IsNullOrWhiteSpace(text) ? new List<string>() : text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    }
}
