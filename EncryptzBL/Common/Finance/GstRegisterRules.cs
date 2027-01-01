using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>The Sales Register and the Purchase Register (page 36): the side, the period and the months.</summary>
    public static class GstRegisterRules
    {
        public const string Sales = "S";
        public const string Purchase = "P";
        public const string BadSide = "Choose Sales or Purchase.";
        public const int MaxTake = 2000;

        /// <summary>"sales" / "S" → S, "purchase" / "P" → P; anything else null.</summary>
        public static string? SideOf(string? side) => (side ?? "").Trim().ToLowerInvariant() switch
        {
            "s" or "sales" => Sales,
            "p" or "purchase" => Purchase,
            _ => null,
        };

        /// <summary>Every month of the period (empty ones too), each with the figures of its rows and its own From / To within the period.</summary>
        public static List<GstRegisterMonthDto> BuildMonths(DateTime from, DateTime to, IReadOnlyList<GstRegisterMonthRow> rows)
        {
            var months = new List<GstRegisterMonthDto>();
            for (var m = new DateTime(from.Year, from.Month, 1); m <= to; m = m.AddMonths(1))
            {
                var ym = m.Year * 100 + m.Month;
                var end = m.AddMonths(1).AddDays(-1);
                var r = rows.FirstOrDefault(x => x.Ym == ym);
                months.Add(new GstRegisterMonthDto
                {
                    Ym = ym, From = m < from ? from : m, To = end > to ? to : end,
                    Invoices = r?.Invoices ?? 0, Returns = r?.Returns ?? 0, Cancelled = r?.Cancelled ?? 0,
                    Taxable = r?.Taxable ?? 0, Cgst = r?.Cgst ?? 0, Sgst = r?.Sgst ?? 0, Igst = r?.Igst ?? 0, Cess = r?.Cess ?? 0, Total = r?.Total ?? 0,
                });
            }
            return months;
        }

        /// <summary>The figures of the whole period: the sum of its months.</summary>
        public static GstRegisterTotalsDto Sum(IEnumerable<GstRegisterTotalsDto> months)
        {
            var t = new GstRegisterTotalsDto();
            foreach (var m in months)
            {
                t.Invoices += m.Invoices; t.Returns += m.Returns; t.Cancelled += m.Cancelled;
                t.Taxable += m.Taxable; t.Cgst += m.Cgst; t.Sgst += m.Sgst; t.Igst += m.Igst; t.Cess += m.Cess; t.Total += m.Total;
            }
            return t;
        }
    }
}
