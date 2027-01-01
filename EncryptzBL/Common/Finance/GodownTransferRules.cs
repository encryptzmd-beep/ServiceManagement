using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Godown Transfer (voucher type 20, ProjectDB 105): what is checked before the save. The procedure checks again what needs the
    /// database (godowns, items, decimals, the books lock); the stock engine checks the serial numbers and negative stock.
    /// </summary>
    public static class GodownTransferRules
    {
        public const int GodownTransfer = StockCosting.GodownTransferType;
        public const int MaxLines = 1000, MaxSerials = 5000;
        private const decimal MaxQty = 9_999_999_999m;

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(GodownTransferDto dto, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return "Goods cannot be moved on a future date.";
            if (dto.FromGodownId <= 0) return "Choose the godown the goods leave.";
            if (dto.ToGodownId <= 0) return "Choose the godown the goods go into.";
            if (dto.FromGodownId == dto.ToGodownId) return "Choose two different godowns.";
            dto.MovedBy = Clean(dto.MovedBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.MovedBy?.Length > 100) return "Moved by is at most 100 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";

            dto.Lines = (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (dto.Lines.Count == 0) return "Add at least one item to move.";
            if (dto.Lines.Count > MaxLines) return $"A transfer has at most {MaxLines} lines.";
            foreach (var l in dto.Lines)
            {
                var name = string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;
                if (l.ItemId <= 0) return "Item not found.";
                l.BatchNo = Clean(l.BatchNo);
                if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
                if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {name}.";
                l.Serials = (l.Serials ?? new()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList();
                if (l.Serials.Count > MaxSerials) return $"At most {MaxSerials} serial numbers on a line.";
                if (l.Serials.Any(s => s.Length > 60)) return $"A serial number of {name} is at most 60 characters.";
                var twice = l.Serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
                if (twice != null) return $"Serial number {twice.Key} of {name} is ticked twice.";
            }
            return null;
        }

        /// <summary>The lines as fin.sp_GodownTransfer_Save reads them.</summary>
        public static string LinesJson(IEnumerable<GodownTransferLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new { itemId = l.ItemId, batchNo = l.BatchNo, qty = l.Qty, serials = l.Serials }));

        public static ILookup<(int, string), string> SerialsBy(IEnumerable<GodownSerialRow> serials) => serials.ToLookup(s => Key(s.ItemId, s.BatchNo), s => s.SerialNo ?? "");
        public static (int, string) Key(int itemId, string? batch) => (itemId, (batch ?? "").ToUpperInvariant());

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    public class GodownSerialRow
    {
        public int ItemId { get; set; }
        public string? BatchNo { get; set; }
        public string? SerialNo { get; set; }
    }
}
