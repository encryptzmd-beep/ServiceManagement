using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Branch Transfer (voucher types 15 out and 16 in, ProjectDB 108): which document two branches need, and what is checked before
    /// the save. The procedures check again what needs the database, under a lock (what is still on the way, serial numbers, books lock).
    /// </summary>
    public static class BranchTransferRules
    {
        public const int Out = 15, In = 16;
        public const int Challan = 1, TaxInvoice = 2;
        public const int MaxLines = 1000, MaxSerials = 5000;
        /// <summary>Goods above this value usually need an e-way bill.</summary>
        public const decimal EwayLimit = 50_000m;
        private const decimal MaxQty = 9_999_999_999m, MaxRate = 9_999_999_999m;

        /// <summary>
        /// The same GSTIN: a delivery challan without GST. Another GSTIN: a tax invoice. A branch without a GSTIN is part of the other
        /// one's registration when it is in the same state; in another state it needs its own.
        /// </summary>
        public static (int Document, string? Problem) Document(BranchChoiceDto from, BranchChoiceDto to)
        {
            string? a = Clean(from.Gstin)?.ToUpperInvariant(), b = Clean(to.Gstin)?.ToUpperInvariant();
            if (a != null && b != null) return (a == b ? Challan : TaxInvoice, null);
            string? sa = GstEngine.StateOf(a, from.StateCode), sb = GstEngine.StateOf(b, to.StateCode);
            var without = a == null ? from : to;
            var other = without == to ? from : to;
            if (sa == null || sb == null) return (0, $"Set the state of {(sb == null ? to : from).Name} in Finance Settings › Branches & GST.");
            if (sa != sb) return (0, without == to ? $"{to.Name} is in another state and has no GSTIN. Add it in Finance Settings › Branches & GST."
                                                   : $"{other.Name} is in another state and {without.Name} has no GSTIN. Add it in Finance Settings › Branches & GST.");
            return (Challan, null);
        }

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(BranchTransferDto dto, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return "Goods cannot be sent on a future date.";
            if (dto.FromGodownId <= 0) return "Choose the godown the goods leave.";
            if (dto.ToLocationId <= 0) return "Choose the branch the goods go to.";
            dto.VehicleNo = Clean(dto.VehicleNo)?.ToUpperInvariant();
            dto.Transporter = Clean(dto.Transporter);
            dto.EwayBillNo = Clean(dto.EwayBillNo);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.VehicleNo?.Length > 20) return "The vehicle number is at most 20 characters.";
            if (dto.Transporter?.Length > 100) return "Transporter / driver is at most 100 characters.";
            if (dto.EwayBillNo?.Length > 20) return "The e-way bill number is at most 20 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";
            return Lines(dto);
        }

        /// <summary>The goods typed: at least one, each with a quantity and one serial number a piece.</summary>
        public static string? Lines(BranchTransferDto dto)
        {
            dto.Lines = (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (dto.Lines.Count == 0) return "Add at least one item to send.";
            if (dto.Lines.Count > MaxLines) return $"A transfer has at most {MaxLines} lines.";
            foreach (var l in dto.Lines)
            {
                var name = string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;
                if (l.ItemId <= 0) return "Item not found.";
                l.BatchNo = Clean(l.BatchNo);
                if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
                if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {name}.";
                if (l.Rate is < 0 or > MaxRate) return $"The value of {name} is 0 or more.";
                l.Serials = Serials(l.Serials);
                if (SerialProblem(l.Serials, name) is { } bad) return bad;
            }
            return null;
        }

        /// <summary>What came: trims, and checks what needs no database.</summary>
        public static string? PrepareReceive(BranchReceiveDto dto, DateTime today, bool takeBack)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return takeBack ? "Goods cannot be taken back on a future date." : "Goods cannot be received on a future date.";
            if (dto.GodownId <= 0) return "Choose the godown the goods go into.";
            dto.HandledBy = Clean(dto.HandledBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.HandledBy?.Length > 100) return "The name is at most 100 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";
            dto.Lines = takeBack ? new() : (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (takeBack) return null;
            if (dto.Lines.Count > MaxLines) return $"At most {MaxLines} lines.";
            foreach (var l in dto.Lines)
            {
                if (l.Received < 0 || l.NotSent < 0 || l.Lost < 0) return "A quantity cannot be below 0.";
                if (l.Received + l.NotSent + l.Lost > MaxQty) return "More than was sent cannot be received.";
                l.ReceivedSerials = Serials(l.ReceivedSerials);
                l.NotSentSerials = Serials(l.NotSentSerials);
                l.LostSerials = Serials(l.LostSerials);
                if (SerialProblem(l.ReceivedSerials.Concat(l.NotSentSerials).Concat(l.LostSerials).ToList(), "the item") is { } bad) return bad;
            }
            return dto.Lines.Any(l => l.Received + l.NotSent + l.Lost > 0) ? null : "Type what was received.";
        }

        /// <summary>What the page says besides "saved": no e-way bill number, goods sent at 0.</summary>
        public static List<string> SendWarnings(BranchTransferDto dto, decimal total)
        {
            var w = new List<string>();
            if (total > EwayLimit && dto.EwayBillNo == null) w.Add("No e-way bill number typed. Goods above ₹50,000 usually need one.");
            var free = dto.Lines.Where(l => (l.Value ?? 0) == 0).Select(l => l.ItemName ?? "An item").Distinct().ToList();
            if (free.Count > 0) w.Add($"{string.Join(", ", free)}: sent at the value 0.");
            return w;
        }

        /// <summary>The lines as fin.sp_BranchTransfer_Save reads them (value and tax worked out).</summary>
        public static string LinesJson(IEnumerable<BranchTransferLineDto> lines, GstResultDto? gst)
            => JsonSerializer.Serialize(lines.Select((l, n) =>
            {
                var g = gst?.Lines.FirstOrDefault(x => x.Key == n.ToString());
                var charged = g is { Charged: true };
                return new
                {
                    itemId = l.ItemId, batchNo = l.BatchNo, qty = l.Qty, rate = l.Rate ?? 0, value = l.Value ?? 0, hsnCode = g?.HsnCode, gstRate = g?.GstRate ?? 0, cessPercent = g?.CessPercent ?? 0,
                    cgst = charged ? g!.Cgst : 0, sgst = charged ? g!.Sgst : 0, igst = charged ? g!.Igst : 0, cess = charged ? g!.Cess : 0, serials = l.Serials,
                };
            }));

        public static string ReceiveJson(IEnumerable<BranchReceiveLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new
            {
                lineNum = l.LineNum, received = l.Received, notSent = l.NotSent, lost = l.Lost, receivedSerials = l.ReceivedSerials, notSentSerials = l.NotSentSerials, lostSerials = l.LostSerials,
            }));

        /// <summary>Without View on Finance Stock Value: quantities only.</summary>
        public static void HideValues(BranchTransferDto t)
        {
            t.GoodsValue = t.Cgst = t.Sgst = t.Igst = t.Cess = t.RoundOff = t.Total = null;
            foreach (var l in t.Lines) l.Rate = l.Value = l.Cgst = l.Sgst = l.Igst = l.Cess = null;
            foreach (var r in t.Receipts)
            {
                r.RoundOff = r.Total = null;
                foreach (var l in r.Lines) l.Value = l.Cgst = l.Sgst = l.Igst = l.Cess = null;
            }
            t.Ledger = new();
        }

        public static void HideValues(BranchTransferPreviewDto p)
        {
            p.GoodsValue = p.Cgst = p.Sgst = p.Igst = p.Cess = p.RoundOff = p.Total = null;
            foreach (var l in p.Lines) l.Rate = l.Value = l.Tax = null;
        }

        private static List<string> Serials(List<string>? list) => (list ?? new()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList();

        private static string? SerialProblem(List<string> serials, string name)
        {
            if (serials.Count > MaxSerials) return $"At most {MaxSerials} serial numbers on a line.";
            if (serials.Any(s => s.Length > 60)) return $"A serial number of {name} is at most 60 characters.";
            var twice = serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            return twice == null ? null : $"Serial number {twice.Key} of {name} is ticked twice.";
        }

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    public class BranchSerialRow
    {
        public int LineNum { get; set; }
        public string? SerialNo { get; set; }
        /// <summary>0 = still on the way, else BranchReceiptLineDto.Outcome.</summary>
        public int Outcome { get; set; }
    }
}
