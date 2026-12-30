using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Finance › Project Statement (page 50): what needs no database.</summary>
    public static class ProjectStatementRules
    {
        public const int Income = 1, Goods = 2, Material = 3, Expenses = 4;
        /// <summary>A statement or a comparison has at most this many projects.</summary>
        public const int MaxProjects = 5;

        /// <summary>"3,7,0" as numbers, each once; null when one of them is no number or there are too many.</summary>
        public static List<int>? Projects(string? text)
        {
            var ids = new List<int>();
            foreach (var part in (text ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!int.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var id)) return null;
                if (!ids.Contains(id)) ids.Add(id);
            }
            return ids.Count > MaxProjects ? null : ids;
        }

        public static ProjectFiguresDto Total(IEnumerable<ProjectFiguresDto> rows)
        {
            var t = new ProjectFiguresDto();
            foreach (var r in rows) { t.Income += r.Income; t.Goods += r.Goods; t.Material += r.Material; t.Expenses += r.Expenses; }
            return t;
        }

        public static ProjectFiguresDto Total(IEnumerable<ProjectStatementLineDto> lines)
        {
            var by = lines.ToLookup(l => l.Section, l => l.Amount);
            return new ProjectFiguresDto { Income = by[Income].Sum(), Goods = by[Goods].Sum(), Material = by[Material].Sum(), Expenses = by[Expenses].Sum() };
        }

        /// <summary>The line whose vouchers are asked for; null = fine.</summary>
        public static string? Line(ProjectStatementQueryDto q)
            => q.Section is >= Income and <= Expenses && q.Kind is "L" or "I" or "G" && q.RefId is >= 0 ? null : "Choose a line of the statement.";
    }
}
