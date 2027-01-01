using System.Text.Json;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Project Material (voucher types 21 issue and 22 return, ProjectDB 117): what is checked before the save. The procedures check again
    /// what needs the database, under a lock (what is still with the project, serial numbers, the books lock).
    /// </summary>
    public static class ProjectMaterialRules
    {
        public const int Issue = StockCosting.ProjectIssueType, Return = StockCosting.ProjectReturnType;
        public const int MaxLines = 1000, MaxSerials = 5000;
        private const decimal MaxQty = 9_999_999_999m;

        /// <summary>Trims the text, checks what needs no database; null = fine.</summary>
        public static string? Prepare(ProjectMaterialDto dto, bool back, DateTime today)
        {
            if (dto.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return "Enter the date.";
            dto.VoucherDate = on.Date;
            if (on.Date > today.Date) return back ? "Goods cannot come back on a future date." : "Goods cannot be issued on a future date.";
            if (dto.FinProjectId <= 0) return "Choose the project.";
            if (dto.GodownId <= 0) return back ? "Choose the godown the goods go into." : "Choose the godown the goods leave.";
            dto.HandledBy = Clean(dto.HandledBy);
            dto.Note = Clean(dto.Note);
            dto.ManualNo = Clean(dto.ManualNo);
            if (dto.HandledBy?.Length > 100) return "The name is at most 100 characters.";
            if (dto.Note?.Length > 200) return "What it is for is at most 200 characters.";
            if (dto.ManualNo?.Length > 30) return "The number is at most 30 characters.";

            dto.Lines = (dto.Lines ?? new()).Where(l => l != null).ToList();
            if (dto.Lines.Count == 0) return back ? "Type the quantity of what came back." : "Add at least one item to issue.";
            if (dto.Lines.Count > MaxLines) return $"At most {MaxLines} lines.";
            foreach (var l in dto.Lines)
            {
                var name = string.IsNullOrWhiteSpace(l.ItemName) ? "an item" : l.ItemName;
                if (back ? l.IssueLineId is not > 0 : l.ItemId <= 0) return "Item not found.";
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

        /// <summary>What the page says besides "saved": goods issued whose purchase is not entered yet.</summary>
        public static List<string> IssueWarnings(ProjectMaterialDto saved)
        {
            var free = saved.Lines.Where(l => (l.Value ?? 0) == 0).Select(l => l.ItemName ?? "An item").Distinct().ToList();
            return free.Count == 0 ? new() : new() { $"{string.Join(", ", free)}: the cost is not known yet. The project gets it when the purchase is entered." };
        }

        /// <summary>Without View on Finance Stock Value: quantities only.</summary>
        public static void HideCosts(ProjectMaterialDto d)
        {
            foreach (var l in d.Lines) l.UnitCost = l.Value = null;
        }

        public static string IssueJson(IEnumerable<ProjectMaterialLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new { itemId = l.ItemId, batchNo = l.BatchNo, qty = l.Qty, serials = l.Serials }));

        public static string ReturnJson(IEnumerable<ProjectMaterialLineDto> lines)
            => JsonSerializer.Serialize(lines.Select(l => new { issueLineId = l.IssueLineId, qty = l.Qty, serials = l.Serials }));

        /// <summary>
        /// Gross Profit by project: puts the material on each project; a project with material and no invoice gets a row of its own.
        /// The gross profit does not change: material issued is a cost beside it.
        /// </summary>
        public static void AddTo(List<ProfitProjectRowDto> projects, IEnumerable<ProjectMaterialCostRow> material)
        {
            foreach (var m in material)
            {
                if (projects.FirstOrDefault(p => p.FinProjectId == m.FinProjectId) is { } p) p.Material = m.Material;
                else if (m.Material != 0) projects.Add(new ProfitProjectRowDto { FinProjectId = m.FinProjectId, Name = m.Name, CostCentre = m.CostCentre, NoCost = true, Material = m.Material });
            }
        }

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    /// <summary>A serial number of a line.</summary>
    public class ProjectMaterialSerialRow
    {
        public int LineId { get; set; }
        public string? SerialNo { get; set; }
    }
}
