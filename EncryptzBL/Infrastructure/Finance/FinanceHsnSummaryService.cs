using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceHsnSummaryService
    {
        Task<ApiResponse<HsnSummaryDto>> Summary(Gstr1Caller who, HsnSummaryQueryDto q);
        Task<ApiResponse<HsnSummaryDocsDto>> Documents(Gstr1Caller who, HsnSummaryQueryDto q);
    }

    /// <summary>HSN Summary (page 54) on the tenant database. Reads only: sales through GSTR-1 (ProjectDB 119), purchases through ProjectDB 129.</summary>
    public sealed class FinanceHsnSummaryService : BaseRepository, IFinanceHsnSummaryService
    {
        private readonly IFinanceGstr1Service _gstr1;
        private readonly IFinanceHsnService _hsn;

        public FinanceHsnSummaryService(DbHelper db, IFinanceGstr1Service gstr1, IFinanceHsnService hsn) : base(db) { _gstr1 = gstr1; _hsn = hsn; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        /// <summary>The lines of the branch, or of every branch of the GSTIN; never of one the person may not open.</summary>
        private async Task<(HsnSummaryDto? Head, List<HsnSummaryRules.Line> Lines, string? Problem)> Read(Gstr1Caller who, HsnSummaryQueryDto q)
        {
            var none = new List<HsnSummaryRules.Line>();
            if (!HsnSummaryRules.DigitsRight(q.Digits)) return (null, none, "Choose 4 or 6 digits, or the whole code.");
            var (from, to, wrong) = HsnSummaryRules.Period(q.From, q.To, Today());
            if (wrong != null) return (null, none, wrong);
            var (scope, problem) = await _gstr1.OpenScope(who, q.Gstin);
            if (scope == null) return (null, none, problem);

            var all = q.Purchases
                ? HsnSummaryRules.Purchases((await GetDataTableAsync("fin.sp_HsnSummary_Inward", new[] { In("@CompanyId", who.CompanyId), In("@Gstin", scope.Gstin), In("@From", from), In("@To", to) })).ToList<HsnInwardRow>()).ToList()
                : HsnSummaryRules.Sales(await _gstr1.SalesLines(who.CompanyId, scope.Gstin, from, to)).ToList();

            var open = scope.Branches.Where(b => b.Allowed).ToDictionary(b => b.LocationId);
            var used = all.Select(l => l.LocationId).ToHashSet();
            // the branches of the GSTIN, and one that had it when it made a document
            var branches = open.Values.Where(b => (b.Gstin == scope.Gstin && b.IsActive) || used.Contains(b.LocationId)).Select(b => new HsnBranchDto { LocationId = b.LocationId, Name = b.Name }).ToList();
            var mayAll = !scope.Branches.Any(b => b.Gstin == scope.Gstin && b.IsActive && !b.Allowed);
            var shown = q.LocationId;
            if (shown != 0 && branches.All(b => b.LocationId != shown)) return (null, none, "That branch is not one of yours with this GSTIN.");
            if (shown == 0 && !mayAll) shown = (branches.FirstOrDefault(b => b.LocationId == who.LocationId) ?? branches.FirstOrDefault())?.LocationId ?? -1;

            var head = new HsnSummaryDto
            {
                Gstins = scope.Gstins, Gstin = scope.Gstin, Branches = branches, MayAll = mayAll, ShownLocationId = shown, LocationId = who.LocationId, From = from, To = to,
                LeftOut = shown == 0 ? all.Where(l => !open.ContainsKey(l.LocationId)).Select(l => l.BranchName).Distinct().ToList() : new(),
            };
            return (head, all.Where(l => open.ContainsKey(l.LocationId) && (shown == 0 || l.LocationId == shown)).ToList(), null);
        }

        public Task<ApiResponse<HsnSummaryDto>> Summary(Gstr1Caller who, HsnSummaryQueryDto q) => Guard(async () =>
        {
            q ??= new();
            var (h, lines, problem) = await Read(who, q);
            if (h == null) return ApiResponse<HsnSummaryDto>.Fail(problem!);
            var codes = lines.Select(l => HsnSummaryRules.Short(l.Code, q.Digits)).Where(c => c != "").Distinct().ToList();
            var names = codes.Count == 0 ? new() : (await _hsn.RatesFor(who.CompanyId, codes, h.To)).ToDictionary(x => x.Key, x => x.Value.Description);
            h.Rows = HsnSummaryRules.Rows(lines, q.Digits, q.Split && !q.Purchases, names);
            h.Total = HsnSummaryRules.Total(lines);
            h.ItemsWithoutCode = lines.Where(l => l.Code == "").Select(l => l.ItemId).Distinct().Count();
            if (q.Purchases) h.WithoutTax = HsnSummaryRules.WithoutTax(lines, q.Digits);
            return ApiResponse<HsnSummaryDto>.Ok(h);
        });

        public Task<ApiResponse<HsnSummaryDocsDto>> Documents(Gstr1Caller who, HsnSummaryQueryDto q) => Guard(async () =>
        {
            if (q?.Uqc == null) return ApiResponse<HsnSummaryDocsDto>.Fail("Choose a code of the summary.");
            var (h, lines, problem) = await Read(who, q);
            if (h == null) return ApiResponse<HsnSummaryDocsDto>.Fail(problem!);
            var rows = HsnSummaryRules.Documents(lines, q);
            var r = new HsnSummaryDocsDto { Count = rows.Count, Rows = rows.Skip(q.All ? 0 : Math.Max(0, q.Skip)).Take(q.All ? FinanceGstr1Service.MostRows : FinanceGstr1Service.PageRows).ToList() };
            foreach (var x in rows) { r.Total.Qty += x.Qty; r.Total.Taxable += x.Taxable; r.Total.Igst += x.Igst; r.Total.Cgst += x.Cgst; r.Total.Sgst += x.Sgst; r.Total.Cess += x.Cess; }
            r.Total.Documents = rows.Select(x => x.VoucherId).Distinct().Count();
            return ApiResponse<HsnSummaryDocsDto>.Ok(r);
        });
    }
}
