using System.Globalization;
using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Physical Stock (voucher type 14, ProjectDB 104): what is checked before the save. The procedure checks again what needs the
    /// database (items, decimals, serial numbers in the books, the books lock); the stock engine checks negative stock.
    /// </summary>
    public static class StockCountRules
    {
        public const int PhysicalStock = 14;
        public const int Counting = 1, Adjusted = 2, Cancelled = 3;
        public const int MaxLines = 5000, MaxSerials = 5000;
        private const decimal MaxQty = 9_999_999_999m;

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(StockCountDto dto, bool adjust, DateTime today)
        {
            if (dto.AsOn is not { } on || on.Year is < 2000 or > 2200) return "Enter the date of the count.";
            dto.AsOn = on.Date;
            if (on.Date > ClosingStockRules.YearEnd(today)) return "The date is after this financial year.";
            if (adjust && on.Date > today.Date) return $"The stock on {on:dd-MM-yyyy} can be adjusted from that day on. Save the count until then.";
            if (dto.GodownId <= 0) return "Choose a godown of this branch.";
            if (dto.ItemGroupId is <= 0) dto.ItemGroupId = null;
            dto.CountedBy = Clean(dto.CountedBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.CountedBy?.Length > 100) return "Counted by is at most 100 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";

            dto.Lines = (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (dto.Lines.Count == 0) return "There is nothing to count here. Add an item.";
            if (dto.Lines.Count > MaxLines) return $"A count has at most {MaxLines} lines. Count one item group at a time.";
            foreach (var l in dto.Lines)
            {
                var name = string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;
                if (l.ItemId <= 0) return "Item not found.";
                l.BatchNo = Clean(l.BatchNo);
                if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
                l.Serials = (l.Serials ?? new()).Where(s => !string.IsNullOrWhiteSpace(s?.SerialNo)).ToList();
                foreach (var s in l.Serials) s.SerialNo = s.SerialNo!.Trim();
                if (l.CountedQty == null) continue;
                if (l.CountedQty < 0 || l.CountedQty > MaxQty) return $"The counted quantity of {name} is 0 or more.";
                if (l.Reason is < 1 or > 4) return $"Choose a reason for {name}.";
                if (l.Serials.Count > MaxSerials) return $"At most {MaxSerials} serial numbers on a line.";
                if (l.Serials.Any(s => s.SerialNo!.Length > 60)) return $"A serial number of {name} is at most 60 characters.";
                var twice = l.Serials.GroupBy(s => s.SerialNo!, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} of {name} is ticked twice.";
            }
            if (adjust && dto.Lines.All(l => l.CountedQty == null)) return "Count at least one item first.";
            return null;
        }

        /// <summary>The lines as fin.sp_StockCount_Save reads them.</summary>
        public static string LinesJson(IEnumerable<StockCountLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new
            {
                itemId = l.ItemId, batchNo = l.BatchNo, expiryDate = l.ExpiryDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                book = l.BookQty, counted = l.CountedQty, reason = l.Reason,
                found = l.Serials.Where(s => s.Found).Select(s => s.SerialNo), missing = l.Serials.Where(s => !s.Found).Select(s => s.SerialNo),
            }));

        /// <summary>Puts the serial numbers on their lines.</summary>
        public static void AddSerials(List<StockCountLineDto> lines, IEnumerable<StockCountSerialRow> serials)
        {
            var by = serials.ToLookup(s => (s.ItemId, (s.BatchNo ?? "").ToUpperInvariant()));
            foreach (var l in lines.Where(l => l.TrackSerial)) l.Serials = by[(l.ItemId, (l.BatchNo ?? "").ToUpperInvariant())].Cast<StockCountSerialDto>().ToList();
        }

        /// <summary>Without View on Finance Stock Value only quantities are sent.</summary>
        public static void HideValues(IEnumerable<StockCountLineDto> lines)
        {
            foreach (var l in lines) l.UnitCost = l.InValue = l.OutValue = null;
        }

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    public class StockCountSerialRow : StockCountSerialDto
    {
        public int ItemId { get; set; }
        public string? BatchNo { get; set; }
    }
}
