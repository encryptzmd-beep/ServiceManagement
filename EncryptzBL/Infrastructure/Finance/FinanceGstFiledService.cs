using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceGstFiledService
    {
        /// <summary>The returns of a GSTIN in a financial year, what changed after filing and what was reported.</summary>
        Task<ApiResponse<GstFiledYearDto>> Year(Gstr1Caller who, string? gstin, int fy, bool? quarter);
        /// <summary>One return of a period: its mark, and what the return holds now when that is asked (to mark it) or something was saved since it was filed.</summary>
        Task<ApiResponse<GstFiledStatusDto>> Status(Gstr1Caller who, string? gstin, int ym, bool quarter, int type, bool figures);
        Task<ApiResponse<int>> Mark(Gstr1Caller who, int userId, string? ip, GstFiledMarkDto dto);
        Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, GstFiledUndoDto dto);
        Task<ApiResponse<int>> Report(Gstr1Caller who, int userId, string? ip, GstFiledReportDto dto);
        Task<ApiResponse<int>> ReportUndo(Gstr1Caller who, int userId, string? ip, GstFiledReportDto dto);
        /// <summary>The question before a document of a filed period is saved or cancelled; empty when there is none.</summary>
        Task<ApiResponse<string>> Ask(int companyId, int locationId, GstFiledAskQueryDto q);
    }

    /// <summary>Filed Returns (page 53) on the company database (ProjectDB/121_Finance_Gst_Filed.sql). The returns are read by GSTR-1 and GSTR-3B.</summary>
    public sealed class FinanceGstFiledService : BaseRepository, IFinanceGstFiledService
    {
        private readonly IFinanceGstr3bService _gstr3b;

        public FinanceGstFiledService(DbHelper db, IFinanceGstr3bService gstr3b) : base(db) => _gstr3b = gstr3b;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Now() => DateTime.UtcNow.AddMinutes(330);
        private static string? Text(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private static List<GstFiledDocRow> Docs(int type, Gstr3bPlaced p) => type == GstFiledRules.Gstr1 ? GstFiledRules.Docs1(p.Sales.Rows) : GstFiledRules.Docs3(p.State, p.Sales.Rows, p.Purchases);
        private static GstFiledFiguresDto Figures(int type, Gstr3bPlaced p) => GstFiledRules.Figures(type, Docs(type, p), p.Lines, p.Pay, p.Sales.Head.Checks.Count(c => c.MustCorrect));
        private static Gstr1QueryDto Q(string gstin, GstFiledDto f) => new() { Gstin = gstin, Ym = f.ToDate.Year * 100 + f.ToDate.Month, Quarter = f.IsQuarter };

        private async Task<(List<GstFiledDto> Filed, List<GstFiledReportedRow> Reported)> List(int companyId, string gstin, DateTime from, DateTime to)
        {
            var ds = await GetDataSetAsync("fin.sp_GstFiled_List", new[] { In("@CompanyId", companyId), In("@Gstin", gstin), In("@From", from), In("@To", to) });
            return (ds.Tables[0].ToList<GstFiledDto>(), ds.Tables[1].ToList<GstFiledReportedRow>());
        }

        private async Task<List<GstFiledRules.Difference>> Differences(int companyId, GstFiledDto f, Gstr3bPlaced p)
            => GstFiledRules.Compare((await GetDataTableAsync("fin.sp_GstFiled_Docs", new[] { In("@CompanyId", companyId), In("@FiledId", f.FiledId) })).ToList<GstFiledDocRow>(), Docs(f.ReturnType, p));

        /// <summary>The differences of the filed returns. Only a period where something was saved since is read again; its two returns are read once.</summary>
        private async Task<(List<GstFiledChangeDto> Rows, string? Problem)> Changes(Gstr1Caller who, string gstin, IReadOnlyList<GstFiledDto> filed)
        {
            var rows = new List<GstFiledChangeDto>();
            foreach (var period in filed.Where(f => f.Touched).GroupBy(f => (f.FromDate, f.ToDate, f.IsQuarter)))
            {
                var (p, problem) = await _gstr3b.Placed(who, Q(gstin, period.First()));
                if (p == null) return (rows, problem);
                var found = new List<(GstFiledDto Filed, GstFiledRules.Difference D)>();
                foreach (var f in period)
                {
                    var diff = await Differences(who.CompanyId, f, p);
                    f.Changes = diff.Count;
                    found.AddRange(diff.Select(d => (f, d)));
                }
                var open3b = !filed.Any(f => f.ReturnType == GstFiledRules.Gstr3b && f.FromDate <= period.Key.ToDate && f.ToDate >= period.Key.FromDate);
                // the same difference in both returns is one row
                foreach (var g in found.GroupBy(x => (x.D.Doc.VoucherId, x.D.What, x.D.Taxable, x.D.Tax)))
                {
                    var (_, d) = g.First();
                    var types = g.Select(x => x.Filed.ReturnType).ToList();
                    rows.Add(new GstFiledChangeDto
                    {
                        Key = $"{string.Join(",", g.Select(x => x.Filed.FiledId))}:{d.Doc.VoucherId}", Returns = types, FromDate = period.Key.FromDate, ToDate = period.Key.ToDate, IsQuarter = period.Key.IsQuarter,
                        VoucherId = d.Doc.VoucherId, VoucherTypeId = d.Doc.VoucherTypeId, LocationId = d.Doc.LocationId, VoucherNo = d.Doc.VoucherNo, VoucherDate = d.Doc.VoucherDate, PartyName = d.Doc.PartyName,
                        What = d.What, Text = d.Text, Taxable = d.Taxable, Tax = d.Tax, Purchase = GstFiledRules.IsPurchase(d.Doc), Goes = GstFiledRules.Goes(types, d, open3b, period.Key.ToDate),
                    });
                }
            }
            if (rows.Count > 0)
            {
                var by = (await GetDataTableAsync("fin.sp_GstFiled_Who", new[] { In("@CompanyId", who.CompanyId), In("@Ids", JsonSerializer.Serialize(rows.Select(r => r.VoucherId).Distinct())) })).ToList<GstFiledWhoRow>().ToDictionary(w => w.VoucherId);
                foreach (var r in rows)
                    if (by.TryGetValue(r.VoucherId, out var w))
                    {
                        (r.BranchName, r.ByName, r.At, r.TransferId, r.Cancelled) = (w.BranchName, w.ByName, w.At, w.TransferId, w.Status == 3);
                        if (r.What == GstFiledRules.Gone && !r.Cancelled && w.VoucherDate.Date != r.VoucherDate.Date) r.Text = $"Its date is now {w.VoucherDate:dd-MM-yyyy}. " + r.Text;
                    }
            }
            return (rows.OrderBy(r => r.FromDate).ThenBy(r => r.Purchase).ThenBy(r => r.VoucherDate).ThenBy(r => r.VoucherTypeId).ThenBy(r => r.VoucherId).ToList(), null);
        }

        public Task<ApiResponse<GstFiledYearDto>> Year(Gstr1Caller who, string? gstin, int fy, bool? quarter) => Guard(async () =>
        {
            var today = Now().Date;
            if (fy == 0) fy = GstFiledRules.FyOf(today.AddMonths(-1));
            if (fy < 2017 || fy > GstFiledRules.FyOf(today)) return ApiResponse<GstFiledYearDto>.Fail("Choose a financial year.");
            var (scope, problem) = await _gstr3b.Scope(who, gstin);
            if (scope == null) return ApiResponse<GstFiledYearDto>.Fail(problem!);
            var (filed, reported) = await List(who.CompanyId, scope.Gstin, new DateTime(fy, 4, 1), new DateTime(fy + 1, 3, 31));
            var (changes, closed) = await Changes(who, scope.Gstin, filed);
            if (closed != null) return ApiResponse<GstFiledYearDto>.Fail(closed);
            var quarters = quarter ?? (filed.Count > 0 && filed[^1].IsQuarter);
            return ApiResponse<GstFiledYearDto>.Ok(new GstFiledYearDto
            {
                Gstins = scope.Gstins, Gstin = scope.Gstin, LocationId = who.LocationId, Fy = fy, Quarter = quarters, Periods = GstFiledRules.Periods(fy, quarters, today, scope.Gstin[..2], filed),
                Changes = changes, LastDay = GstFiledRules.LastDay(fy),
                Reported = reported.GroupBy(r => (r.VoucherId, r.ReportedAt, r.What, r.DiffTaxable, r.DiffTax, r.ReportedYm, r.Note, r.FromDate)).Select(g =>
                {
                    var r = g.First();
                    return new GstFiledChangeDto
                    {
                        Key = string.Join(",", g.Select(x => x.ChangeId)), Returns = g.Select(x => x.ReturnType).OrderBy(x => x).ToList(), FromDate = r.FromDate, ToDate = r.ToDate, IsQuarter = r.IsQuarter,
                        VoucherId = r.VoucherId, VoucherTypeId = r.VoucherTypeId, TransferId = r.TransferId, LocationId = r.LocationId, BranchName = r.BranchName, VoucherNo = r.VoucherNo, VoucherDate = r.VoucherDate,
                        PartyName = r.PartyName, What = r.What, Text = r.Text, Taxable = r.DiffTaxable, Tax = r.DiffTax, Purchase = r.Purchase,
                        ByName = r.ReportedByName, At = r.ReportedAt, ReportedYm = r.ReportedYm, Note = r.Note, CanUndo = g.All(x => x.IsLast),
                    };
                }).ToList(),
            });
        });

        public Task<ApiResponse<GstFiledStatusDto>> Status(Gstr1Caller who, string? gstin, int ym, bool quarter, int type, bool figures) => Guard(async () =>
        {
            if (type is not (GstFiledRules.Gstr1 or GstFiledRules.Gstr3b)) return ApiResponse<GstFiledStatusDto>.Fail("Choose GSTR-1 or GSTR-3B.");
            if (Gstr1Rules.Period(ym, quarter) is not { } period) return ApiResponse<GstFiledStatusDto>.Fail("Choose a month.");
            var (scope, problem) = await _gstr3b.Scope(who, gstin);
            if (scope == null) return ApiResponse<GstFiledStatusDto>.Fail(problem!);
            var (filed, _) = await List(who.CompanyId, scope.Gstin, period.From, period.To);
            var mark = GstFiledRules.Covering(filed, type, period.From, period.To);
            var own = mark != null && mark.FromDate == period.From && mark.ToDate == period.To;
            var r = new GstFiledStatusDto { Gstin = scope.Gstin, Ym = ym, Quarter = quarter, From = period.From, To = period.To, Over = period.To < Now().Date, Due = GstFiledRules.Due(type, period.To, quarter, scope.Gstin[..2]), Filed = mark };
            // the return itself is read again only when it is needed
            if (figures || (own && mark!.Touched))
            {
                var (p, closed) = await _gstr3b.Placed(who, new Gstr1QueryDto { Gstin = scope.Gstin, Ym = ym, Quarter = quarter });
                if (p == null) return ApiResponse<GstFiledStatusDto>.Fail(closed!);
                r.Now = Figures(type, p);
                if (own) mark!.Changes = (await Differences(who.CompanyId, mark, p)).Count;
            }
            return ApiResponse<GstFiledStatusDto>.Ok(r);
        });

        private Task Audit(int companyId, int id, string action, int userId, string? ip, params (string, object?, object?)[] changes) => ExecuteAsync("fin.sp_MasterAudit_Write", new[]
        {
            In("@CompanyId", companyId), In("@EntityName", GstFiledRules.AuditEntity), In("@EntityId", id), In("@Action", action), In("@Changes", FinanceRules.Changes(changes)), In("@UserId", userId), In("@Ip", ip),
        });

        private async Task<(bool Ok, string Message, int Id)> Run(string proc, params SqlParameter[] p)
        {
            var r = (await GetDataTableAsync(proc, p)).Rows[0];
            return (Convert.ToBoolean(r["Success"]), r["Message"]?.ToString() ?? "", Convert.ToInt32(r["Id"]));
        }

        public Task<ApiResponse<int>> Mark(Gstr1Caller who, int userId, string? ip, GstFiledMarkDto dto) => Guard(async () =>
        {
            var at = Now();
            if (GstFiledRules.MarkProblem(dto, at.Date) is { } wrong) return ApiResponse<int>.Fail(wrong);
            var (p, problem) = await _gstr3b.Placed(who, new Gstr1QueryDto { Gstin = dto.Gstin, Ym = dto.Ym, Quarter = dto.Quarter });
            if (p == null) return ApiResponse<int>.Fail(problem!);
            var h = p.Sales.Head;
            var docs = Docs(dto.ReturnType, p);
            var n = Figures(dto.ReturnType, p);
            var arn = Text(dto.Arn)?.ToUpperInvariant();
            // whole seconds, never later than the moment the return was read
            var read = new DateTime(at.Year, at.Month, at.Day, at.Hour, at.Minute, at.Second);
            var r = await Run("fin.sp_GstFiled_Mark", In("@CompanyId", who.CompanyId), In("@Gstin", h.Gstin), In("@ReturnType", dto.ReturnType), In("@From", h.From), In("@To", h.To), In("@IsQuarter", h.Quarter),
                In("@FiledOn", dto.FiledOn!.Value.Date), In("@Arn", arn), In("@Note", Text(dto.Note)), In("@Taxable", n.Taxable), In("@Tax", n.Tax), In("@Credit", n.Credit), In("@Cash", n.Cash), In("@ReadAt", read),
                In("@Docs", JsonSerializer.Serialize(docs)), In("@UserId", userId));
            if (!r.Ok) return ApiResponse<int>.Fail(r.Message);
            var name = $"{GstFiledRules.ReturnName(dto.ReturnType)} of {GstFiledRules.PeriodName(h.From, h.To, h.Quarter)}";
            await Audit(who.CompanyId, r.Id, "C", userId, ip, ("Return", null, $"{name}, {h.Gstin}"), ("Filed on", null, dto.FiledOn.Value.ToString("dd-MM-yyyy")), ("ARN", null, arn));
            return ApiResponse<int>.Ok(r.Id, $"{name} is marked as filed.");
        });

        public Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, GstFiledUndoDto dto) => Guard(async () =>
        {
            if (GstFiledRules.UndoProblem(dto) is { } wrong) return ApiResponse<int>.Fail(wrong);
            var (scope, problem) = await _gstr3b.Scope(who, dto.Gstin);
            if (scope == null) return ApiResponse<int>.Fail(problem!);
            var r = await Run("fin.sp_GstFiled_Undo", In("@CompanyId", who.CompanyId), In("@Gstin", scope.Gstin), In("@FiledId", dto.FiledId), In("@Reason", dto.Reason!.Trim()), In("@UserId", userId));
            if (!r.Ok) return ApiResponse<int>.Fail(r.Message);
            await Audit(who.CompanyId, dto.FiledId, "D", userId, ip, ("Filed", "Yes", "Undone"), ("Reason", null, dto.Reason.Trim()));
            return ApiResponse<int>.Ok(dto.FiledId, "The mark is taken away.");
        });

        public Task<ApiResponse<int>> Report(Gstr1Caller who, int userId, string? ip, GstFiledReportDto dto) => Guard(async () =>
        {
            if (GstFiledRules.ReadKey(dto?.Key) is not { } key) return ApiResponse<int>.Fail("Choose the change.");
            var (scope, problem) = await _gstr3b.Scope(who, dto!.Gstin);
            if (scope == null) return ApiResponse<int>.Fail(problem!);
            var filed = (await List(who.CompanyId, scope.Gstin, new DateTime(2017, 7, 1), Now().Date)).Filed.Where(f => key.Filed.Contains(f.FiledId)).ToList();
            if (filed.Count == 0 || filed.Count != key.Filed.Count || filed.Any(f => f.FromDate != filed[0].FromDate || f.ToDate != filed[0].ToDate)) return ApiResponse<int>.Fail("The return is not marked as filed any more. Load the page again.");
            if (GstFiledRules.ReportProblem(dto.ReportedYm, dto.Note, filed[0].FromDate, Now().Date) is { } wrong) return ApiResponse<int>.Fail(wrong);
            var (p, closed) = await _gstr3b.Placed(who, Q(scope.Gstin, filed[0]));
            if (p == null) return ApiResponse<int>.Fail(closed!);
            var rows = new List<object>();
            var no = "";
            foreach (var f in filed)
            {
                if ((await Differences(who.CompanyId, f, p)).FirstOrDefault(x => x.Doc.VoucherId == key.Voucher) is not { } d) continue;
                var x = d.Doc;
                no = x.VoucherNo;
                rows.Add(new
                {
                    f.FiledId, x.VoucherId, x.LocationId, d.What, IsGone = d.Now == null, x.VoucherTypeId, x.VoucherNo, x.VoucherDate, x.PartyName, x.PartyGstin, x.Taxable, x.Igst, x.Cgst, x.Sgst, x.Cess, x.Detail,
                    DiffTaxable = d.Taxable, DiffTax = d.Tax, Text = d.Text.Length > 400 ? d.Text[..400] : d.Text,
                });
            }
            if (rows.Count == 0) return ApiResponse<int>.Fail("The document is as filed again. Load the page again.");
            var r = await Run("fin.sp_GstFiled_Report", In("@CompanyId", who.CompanyId), In("@Gstin", scope.Gstin), In("@Rows", JsonSerializer.Serialize(rows)), In("@ReportedYm", dto.ReportedYm), In("@Note", Text(dto.Note)), In("@UserId", userId));
            if (!r.Ok) return ApiResponse<int>.Fail(r.Message);
            await Audit(who.CompanyId, filed[0].FiledId, "U", userId, ip, ("Change after filing", null, no), ("Reported in", null, GstFiledRules.PeriodName(dto.ReportedYm)));
            return ApiResponse<int>.Ok(1, $"{no} is reported in {GstFiledRules.PeriodName(dto.ReportedYm)}.");
        });

        public Task<ApiResponse<int>> ReportUndo(Gstr1Caller who, int userId, string? ip, GstFiledReportDto dto) => Guard(async () =>
        {
            var ids = (dto?.Key ?? "").Split(',').Select(x => int.TryParse(x, out var i) ? i : 0).ToList();
            if (ids.Count is 0 or > 2 || ids.Any(i => i <= 0)) return ApiResponse<int>.Fail("Choose the change.");
            var (scope, problem) = await _gstr3b.Scope(who, dto!.Gstin);
            if (scope == null) return ApiResponse<int>.Fail(problem!);
            var r = await Run("fin.sp_GstFiled_ReportUndo", In("@CompanyId", who.CompanyId), In("@Gstin", scope.Gstin), In("@Ids", JsonSerializer.Serialize(ids)), In("@UserId", userId));
            if (!r.Ok) return ApiResponse<int>.Fail(r.Message);
            await Audit(who.CompanyId, ids[0], "U", userId, ip, ("Reported", "Yes", "Undone"));
            return ApiResponse<int>.Ok(1, "The change is to report again.");
        });

        public async Task<ApiResponse<string>> Ask(int companyId, int locationId, GstFiledAskQueryDto q)
        {
            try
            {
                var rows = (await GetDataTableAsync("fin.sp_GstFiled_Ask", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", q.VoucherId), In("@Date", q.Date?.Date), In("@Inward", q.Inward), In("@TransferId", q.TransferId), In("@ToLocationId", q.ToLocationId) })).ToList<GstFiledAskRow>();
                return ApiResponse<string>.Ok(GstFiledRules.Question(q.What == "bill" ? rows.Where(r => r.ReturnType == GstFiledRules.Gstr1).ToList() : rows, q.What == "cancel") ?? "");
            }
            // a tenant whose database has no filed returns yet (script 121 not run) is never asked
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<string>.Ok(""); }
        }

        /// <summary>For Other amounts of GSTR-3B: they are part of what was filed.</summary>
        internal static string FiledAmounts(string period) => $"GSTR-3B of {period} is marked as filed, and these amounts are part of it. Undo the mark in Filed Returns first.";
    }
}
