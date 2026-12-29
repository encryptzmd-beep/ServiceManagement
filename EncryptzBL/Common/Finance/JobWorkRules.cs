using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Job Work (voucher types 17 out and 18 in, ProjectDB 112): what is checked before the save. The procedures check again what needs
    /// the database, under a lock (what is still with the job worker, serial numbers, the books lock).
    /// </summary>
    public static class JobWorkRules
    {
        public const int Out = StockCosting.JobWorkOutType, In = StockCosting.JobWorkInType;
        public const int MaxLines = 1000, MaxCosts = 50, MaxSerials = 5000;
        private const decimal MaxQty = 9_999_999_999m, MaxAmount = 999_999_999_999m;

        /// <summary>A challan: trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(JobWorkDto dto, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return "Material cannot be sent on a future date.";
            if (dto.WorkerLedgerId <= 0) return "Choose the job worker.";
            if (dto.GodownId <= 0) return "Choose the godown the material leaves.";
            if (dto.ReturnKind is not (1 or 2 or 3)) return "Choose when the goods must be back.";
            dto.WorkText = Clean(dto.WorkText);
            dto.VehicleNo = Clean(dto.VehicleNo)?.ToUpperInvariant();
            dto.Transporter = Clean(dto.Transporter);
            dto.EwayBillNo = Clean(dto.EwayBillNo);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.WorkText?.Length > 200) return "The work to be done is at most 200 characters.";
            if (dto.VehicleNo?.Length > 20) return "The vehicle number is at most 20 characters.";
            if (dto.Transporter?.Length > 100) return "Transporter / driver is at most 100 characters.";
            if (dto.EwayBillNo?.Length > 20) return "The e-way bill number is at most 20 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";
            if (dto.MakeItemId is > 0) { if (dto.MakeQty is not (> 0 and <= MaxQty)) return "Type the quantity to be made."; }
            else dto.MakeItemId = null;
            if (dto.MakeItemId == null) dto.MakeQty = null;

            dto.Lines = (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (dto.Lines.Count == 0) return "Add at least one item to send.";
            if (dto.Lines.Count > MaxLines) return $"A challan has at most {MaxLines} lines.";
            foreach (var l in dto.Lines)
            {
                var name = Name(l.ItemName);
                if (l.ItemId <= 0) return "Item not found.";
                l.BatchNo = Clean(l.BatchNo);
                if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
                if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {name}.";
                l.Serials = Serials(l.Serials);
                if (SerialProblem(l.Serials, name) is { } bad) return bad;
            }
            return null;
        }

        /// <summary>A receipt: trims, checks what needs no database; null = fine.</summary>
        public static string? PrepareReceive(JobWorkReceiveDto dto, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return "Goods cannot be received on a future date.";
            if (dto.GodownId <= 0) return "Choose the godown the goods go into.";
            dto.WorkerDocNo = Clean(dto.WorkerDocNo);
            dto.HandledBy = Clean(dto.HandledBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.WorkerDocNo?.Length > 30) return "The job worker's challan number is at most 30 characters.";
            if (dto.HandledBy?.Length > 100) return "The name is at most 100 characters.";
            if (dto.Note?.Length > 200) return "The note is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";

            dto.Made = (dto.Made ?? new()).Where(l => l != null).ToList();
            dto.Material = (dto.Material ?? new()).Where(l => l != null).ToList();
            dto.Costs = (dto.Costs ?? new()).Where(c => c != null).ToList();
            if (dto.Made.Count > MaxLines || dto.Material.Count > MaxLines) return $"At most {MaxLines} lines.";
            foreach (var l in dto.Made)
            {
                var name = Name(l.ItemName);
                if (l.ItemId <= 0) return "Item not found.";
                l.BatchNo = Clean(l.BatchNo);
                if (l.BatchNo?.Length > 40) return $"The batch number of {name} is at most 40 characters.";
                if (l.ExpiryDate is { } e && e.Year is < 2000 or > 2200) return $"The expiry of {name} is not a date.";
                if (l.Qty <= 0 || l.Qty > MaxQty) return $"Type the quantity of {name}.";
                if (l.TypedRate is < 0 or > MaxAmount) return $"The cost of {name} is 0 or more.";
                if (l.TypedRate is { } r) l.TypedRate = Math.Round(r, 4, MidpointRounding.AwayFromZero);
                l.Serials = Serials(l.Serials);
                if (SerialProblem(l.Serials, name) is { } bad) return bad;
            }
            foreach (var m in dto.Material)
            {
                if (m.Used < 0 || m.Back < 0 || m.Lost < 0) return "A quantity cannot be below 0.";
                if (m.Used > MaxQty || m.Back > MaxQty || m.Lost > MaxQty) return "More than was sent cannot be used, back or lost.";
                m.UsedSerials = Serials(m.UsedSerials);
                m.BackSerials = Serials(m.BackSerials);
                m.LostSerials = Serials(m.LostSerials);
                if (SerialProblem(m.UsedSerials.Concat(m.BackSerials).Concat(m.LostSerials).ToList(), "the material") is { } bad) return bad;
            }
            if (dto.Material.GroupBy(m => m.LineNum).Any(g => g.Count() > 1)) return "A line of the challan is there twice.";
            foreach (var c in dto.Costs)
            {
                c.Kind = c.Kind == 1 ? 1 : 2;
                c.Name = Clean(c.Name) ?? (c.Kind == 1 ? "Job work charge" : null);
                c.Amount = Math.Round(c.Amount, 2, MidpointRounding.AwayFromZero);
                if (c.Name == null || c.Amount <= 0 || c.Amount > MaxAmount) return "Type what each cost is for, and an amount above 0.";
                if (c.Name.Length > 100) return "What a cost is for is at most 100 characters.";
            }
            if (dto.Costs.Count > MaxCosts) return $"At most {MaxCosts} costs.";
            return dto.Made.Count == 0 && dto.Material.All(m => m.Used + m.Back + m.Lost == 0) ? "Type what was received, used, came back or was lost." : null;
        }

        /// <summary>Filled from a BOM by someone who may not see costs: a by-product without a typed cost takes the cost on the BOM.</summary>
        public static void TakeCosts(JobWorkReceiveDto dto, BomDto? bom)
        {
            if (bom == null) return;
            foreach (var l in dto.Made ?? new())
                if (l != null && l.TypedRate == null && bom.ByProducts.FirstOrDefault(b => b.ItemId == l.ItemId) is { } by) l.TypedRate = by.UnitCost;
        }

        /// <summary>What the page says besides "saved". Job work to another state needs an e-way bill at any value.</summary>
        public static List<string> SendWarnings(JobWorkDto saved, string? branchState)
        {
            var w = new List<string>();
            var worker = GstEngine.StateOf(saved.WorkerGstin, saved.WorkerState);
            if (saved.EwayBillNo == null)
            {
                if (branchState != null && worker != null && worker != branchState) w.Add("No e-way bill number typed. Material for job work in another state needs one at any value.");
                else if (saved.Lines.Sum(l => l.Value ?? 0) > BranchTransferRules.EwayLimit) w.Add("No e-way bill number typed. Goods above ₹50,000 usually need one.");
            }
            var free = saved.Lines.Where(l => (l.Value ?? 0) == 0).Select(l => l.ItemName ?? "An item").Distinct().ToList();
            if (free.Count > 0) w.Add($"{string.Join(", ", free)}: sent at the value 0, its cost is not known.");
            return w;
        }

        /// <summary>Without View on Finance Stock Value: quantities only.</summary>
        public static void HideCosts(JobWorkDto j)
        {
            foreach (var l in j.Lines) l.Rate = l.Value = null;
            foreach (var r in j.Receipts)
            {
                foreach (var l in r.Lines) l.TypedRate = l.UnitCost = l.Value = null;
                r.Costs.Clear();
            }
        }

        public static string LinesJson(IEnumerable<JobWorkLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new { itemId = l.ItemId, batchNo = l.BatchNo, qty = l.Qty, serials = l.Serials }));

        public static string MaterialJson(IEnumerable<JobWorkMaterialDto> lines)
            => JsonSerializer.Serialize(lines.Select(m => new { lineNum = m.LineNum, used = m.Used, back = m.Back, lost = m.Lost, usedSerials = m.UsedSerials, backSerials = m.BackSerials, lostSerials = m.LostSerials }));

        public static string CostsJson(IEnumerable<JobWorkCostDto> costs) => JsonSerializer.Serialize(costs.Select(c => new { kind = c.Kind, name = c.Name, amount = c.Amount }));

        private static string Name(string? item) => string.IsNullOrWhiteSpace(item) ? "an item" : item;
        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        private static List<string> Serials(List<string>? list) => (list ?? new()).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList();

        private static string? SerialProblem(List<string> serials, string name)
        {
            if (serials.Count > MaxSerials) return $"At most {MaxSerials} serial numbers on a line.";
            if (serials.Any(s => s.Length > 60)) return $"A serial number of {name} is at most 60 characters.";
            var twice = serials.GroupBy(s => s, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            return twice == null ? null : $"Serial number {twice.Key} of {name} is there twice.";
        }
    }

    /// <summary>A serial number of a challan line. Side 0 = still with the job worker, else JobWorkReceiptLineDto.Side.</summary>
    public class JobWorkSerialRow
    {
        public int LineNum { get; set; }
        public string? SerialNo { get; set; }
        public int Side { get; set; }
    }
}
