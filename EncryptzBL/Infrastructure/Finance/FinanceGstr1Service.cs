using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Who asks: the return is of every branch of a GSTIN, so the branches the person may open count.</summary>
    public sealed record Gstr1Caller(int CompanyId, int LocationId, int MainUserId, bool IsAdmin);

    public interface IFinanceGstr1Service
    {
        Task<ApiResponse<Gstr1Dto>> Return(Gstr1Caller who, Gstr1QueryDto q);
        Task<ApiResponse<Gstr1DocsDto>> Documents(Gstr1Caller who, Gstr1QueryDto q);
        /// <summary>The JSON file for the GST portal; refused while something must be corrected.</summary>
        Task<ApiResponse<Gstr1FileDto>> File(Gstr1Caller who, Gstr1QueryDto q);
        Task<ApiResponse<int>> SaveShippingBill(Gstr1Caller who, int userId, GstShippingBillDto dto);
        /// <summary>The return with its lines in their places, for GSTR-3B; Problem says why there is none.</summary>
        Task<(Gstr1Placed? Data, string? Problem)> Placed(Gstr1Caller who, Gstr1QueryDto q);
        /// <summary>The GSTIN (that of the branch when none is given) and the ones to choose from; Problem says why there is none.</summary>
        Task<(Gstr1Scope? Data, string? Problem)> Scope(Gstr1Caller who, string? gstin);
        /// <summary>As Scope, also for who may open only some branches of the GSTIN (HSN Summary): the caller keeps the others out.</summary>
        Task<(Gstr1Scope? Data, string? Problem)> OpenScope(Gstr1Caller who, string? gstin);
        /// <summary>The placed sales lines of a GSTIN in any period, of every branch: the caller keeps out those the person may not open.</summary>
        Task<List<Gstr1Rules.Placed>> SalesLines(int companyId, string gstin, DateTime from, DateTime to);
    }

    public sealed record Gstr1Scope(string Gstin, List<Gstr1GstinDto> Gstins, List<Gstr1BranchRow> Branches);

    public sealed record Gstr1Placed(Gstr1Dto Head, IReadOnlyList<Gstr1Rules.Placed> Rows, IReadOnlyList<Gstr1BranchRow> Branches);

    /// <summary>GSTR-1 (page 51) on the company database (ProjectDB/119_Finance_Gstr1.sql). Reads only, besides the shipping bill.</summary>
    public sealed class FinanceGstr1Service : BaseRepository, IFinanceGstr1Service
    {
        public const int PageRows = 200, MostRows = 20000;
        private readonly IFinanceHsnService _hsn;

        public FinanceGstr1Service(DbHelper db, IFinanceHsnService hsn) : base(db) => _hsn = hsn;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private sealed class Data
        {
            public Gstr1Dto Head = new();
            public string State = "";
            public List<Gstr1DocRow> Docs = new();
            public List<Gstr1LineRow> Lines = new();
            public List<Gstr1Rules.Placed> Rows = new();
            public int NotesWithoutItems;
            public List<Gstr1BranchRow> Branches = new();
        }

        private static string Closed(string gstin, IEnumerable<string> names) => $"This return also has the documents of {string.Join(", ", names)}, a branch you cannot open. Ask the owner for access to every branch of {gstin}.";

        public async Task<List<Gstr1Rules.Placed>> SalesLines(int companyId, string gstin, DateTime from, DateTime to)
        {
            var ds = await GetDataSetAsync("fin.sp_Gstr1_Read", new[] { In("@CompanyId", companyId), In("@Gstin", gstin), In("@From", from), In("@To", to) });
            return Gstr1Rules.Place(ds.Tables[0].ToList<Gstr1DocRow>(), ds.Tables[1].ToList<Gstr1LineRow>(), gstin[..2]);
        }

        public Task<(Gstr1Scope? Data, string? Problem)> Scope(Gstr1Caller who, string? gstin) => ScopeOf(who, gstin, true);
        public Task<(Gstr1Scope? Data, string? Problem)> OpenScope(Gstr1Caller who, string? gstin) => ScopeOf(who, gstin, false);

        private async Task<(Gstr1Scope? Data, string? Problem)> ScopeOf(Gstr1Caller who, string? wanted, bool whole)
        {
            if (who.LocationId <= 0) return (null, FinanceVoucherService.NoBranch);
            var branches = (await GetDataTableAsync("fin.sp_Gstr1_Branches", new[] { In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin) })).ToList<Gstr1BranchRow>();
            // a composition or unregistered branch does not file this return
            var filing = branches.Where(b => b.Gstin != null && GstEngine.RegOf(b.RegType, b.Gstin) is (GstEngine.RegRegular or GstEngine.RegSez)).ToList();
            if (filing.Count == 0) return (null, "No branch has the GSTIN of a regular taxpayer: set it in Finance Settings › Branches & GST.");
            var mine = filing.GroupBy(b => b.Gstin!).Where(g => g.Any(b => b.Allowed)).ToList();
            var gstin = string.IsNullOrWhiteSpace(wanted) ? filing.FirstOrDefault(b => b.LocationId == who.LocationId)?.Gstin ?? mine.FirstOrDefault()?.Key : wanted.Trim().ToUpperInvariant();
            var chosen = mine.FirstOrDefault(g => g.Key == gstin);
            if (chosen == null) return (null, "That GSTIN is not one of your branches.");
            var closed = chosen.Where(b => b.IsActive && !b.Allowed).Select(b => b.Name).ToList();
            if (whole && closed.Count > 0) return (null, Closed(gstin!, closed));
            return (new Gstr1Scope(gstin!, mine.Select(g => new Gstr1GstinDto { Gstin = g.Key, State = Gstr1Rules.StateName(g.Key[..2]), Branches = g.Where(b => b.IsActive).Select(b => b.Name).ToList() }).ToList(), branches), null);
        }

        private async Task<(Data? Data, string? Problem)> Read(Gstr1Caller who, Gstr1QueryDto? q)
        {
            q ??= new Gstr1QueryDto();
            var before = Today().AddMonths(-1);
            var ym = q.Ym == 0 ? before.Year * 100 + before.Month : q.Ym;
            if (Gstr1Rules.Period(ym, q.Quarter) is not { } period) return (null, "Choose a month.");

            var (scope, problem) = await Scope(who, q.Gstin);
            if (scope == null) return (null, problem);
            var (gstin, branches) = (scope.Gstin, scope.Branches);

            var ds = await GetDataSetAsync("fin.sp_Gstr1_Read", new[] { In("@CompanyId", who.CompanyId), In("@Gstin", gstin), In("@From", period.From), In("@To", period.To) });
            var d = new Data { Branches = branches, State = gstin[..2], Docs = ds.Tables[0].ToList<Gstr1DocRow>(), Lines = ds.Tables[1].ToList<Gstr1LineRow>(), NotesWithoutItems = Convert.ToInt32(ds.Tables[3].Rows[0][0]) };
            // a branch that had this GSTIN when it made the document
            var others = d.Docs.Where(x => branches.Any(b => b.LocationId == x.LocationId && !b.Allowed)).Select(x => x.BranchName).Distinct().ToList();
            if (others.Count > 0) return (null, Closed(gstin, others));

            d.Rows = Gstr1Rules.Place(d.Docs, d.Lines, d.State);
            d.Head = new Gstr1Dto
            {
                Gstin = gstin, LocationId = who.LocationId, Ym = ym, Quarter = q.Quarter, From = period.From, To = period.To,
                Gstins = scope.Gstins,
                Issued = ds.Tables[2].ToList<Gstr1IssuedDto>(),
            };
            foreach (var i in d.Head.Issued) i.Name = Gstr1Rules.IssuedName(i.DocNum);
            return (d, null);
        }

        /// <summary>The whole return: tables, HSN summary with the names of the codes, checks.</summary>
        private async Task<(Data? Data, string? Problem)> Whole(Gstr1Caller who, Gstr1QueryDto? q)
        {
            var (d, problem) = await Read(who, q);
            if (d == null) return (null, problem);
            var codes = d.Rows.Select(r => r.Line.HsnCode?.Trim()).Where(c => !string.IsNullOrEmpty(c)).Select(c => c!).Distinct().ToList();
            var names = codes.Count == 0 ? new() : (await _hsn.RatesFor(who.CompanyId, codes, d.Head.To)).ToDictionary(x => x.Key, x => x.Value.Description);
            var h = d.Head;
            h.Sections = Gstr1Rules.Sections(d.Rows);
            h.Total = Gstr1Rules.Total(d.Rows);
            h.SalesTaxable = d.Rows.Where(r => r.Doc.TransferId == null).Sum(r => r.Sign * r.Line.Taxable);
            h.BranchTaxable = d.Rows.Where(r => r.Doc.TransferId != null).Sum(r => r.Sign * r.Line.Taxable);
            h.BranchDocuments = d.Rows.Where(r => r.Doc.TransferId != null).Select(r => r.Doc.VoucherId).Distinct().Count();
            h.Hsn = Gstr1Rules.Hsn(d.Rows, names);
            h.Checks = Gstr1Rules.Checks(h.Gstin, d.Docs, d.Rows, h.Hsn, d.NotesWithoutItems);
            h.ShippingBills = d.Docs.Where(x => x.BillNo != null).Select(x => new GstShippingBillDto { VoucherId = x.VoucherId, VoucherNo = x.VoucherNo, PortCode = x.PortCode, BillNo = x.BillNo, BillDate = x.BillDate }).ToList();
            return (d, null);
        }

        public Task<ApiResponse<Gstr1Dto>> Return(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            var (d, problem) = await Whole(who, q);
            return d == null ? ApiResponse<Gstr1Dto>.Fail(problem!) : ApiResponse<Gstr1Dto>.Ok(d.Head);
        });

        public async Task<(Gstr1Placed? Data, string? Problem)> Placed(Gstr1Caller who, Gstr1QueryDto q)
        {
            var (d, problem) = await Whole(who, q);
            return d == null ? (null, problem) : (new Gstr1Placed(d.Head, d.Rows, d.Branches), null);
        }

        public Task<ApiResponse<Gstr1DocsDto>> Documents(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            if (!Gstr1Rules.IsSection(q?.Section)) return ApiResponse<Gstr1DocsDto>.Fail("Choose a section of the return.");
            var (d, problem) = await Read(who, q);
            if (d == null) return ApiResponse<Gstr1DocsDto>.Fail(problem!);
            var rows = Gstr1Rules.Documents(d.Rows, q!.Section!, q.Search);
            var r = new Gstr1DocsDto { Section = Gstr1Rules.Section(q.Section!, d.Rows), Count = rows.Count, Rows = rows.Skip(q.All ? 0 : Math.Max(0, q.Skip)).Take(q.All ? MostRows : PageRows).ToList() };
            foreach (var x in rows) { r.Total.Taxable += x.Taxable; r.Total.Igst += x.Igst; r.Total.Cgst += x.Cgst; r.Total.Sgst += x.Sgst; r.Total.Cess += x.Cess; }
            return ApiResponse<Gstr1DocsDto>.Ok(r);
        });

        public Task<ApiResponse<Gstr1FileDto>> File(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            var (d, problem) = await Whole(who, q);
            if (d == null) return ApiResponse<Gstr1FileDto>.Fail(problem!);
            var h = d.Head;
            var wrong = h.Checks.Count(c => c.MustCorrect);
            if (wrong > 0) return ApiResponse<Gstr1FileDto>.Fail(wrong == 1 ? "1 thing to correct before the JSON file: open Checks." : $"{wrong} things to correct before the JSON file: open Checks.");
            if (d.Rows.Count == 0 && h.Issued.Count == 0) return ApiResponse<Gstr1FileDto>.Fail("Nothing to report in this period: file a nil return on the portal.");
            return ApiResponse<Gstr1FileDto>.Ok(new Gstr1FileDto { FileName = Gstr1Rules.FileName(h.Gstin, h.To, h.Quarter), Json = Gstr1Rules.Json(h.Gstin, h.To, d.Rows, h.Hsn, h.Issued) });
        });

        public Task<ApiResponse<int>> SaveShippingBill(Gstr1Caller who, int userId, GstShippingBillDto dto) => Guard(async () =>
        {
            if (dto == null || dto.VoucherId <= 0) return ApiResponse<int>.Fail("Export invoice not found.");
            if (Gstr1Rules.ShippingBillProblem(dto, Today()) is { } problem) return ApiResponse<int>.Fail(problem);
            var r = (await GetDataTableAsync("fin.sp_GstShippingBill_Save", new[]
            {
                In("@CompanyId", who.CompanyId), In("@VoucherId", dto.VoucherId), In("@PortCode", dto.PortCode), In("@BillNo", dto.BillNo), In("@BillDate", dto.BillDate),
                In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin), In("@UserId", userId),
            })).Rows[0];
            var said = r["Message"]?.ToString() ?? "";
            return Convert.ToBoolean(r["Success"]) ? ApiResponse<int>.Ok(dto.VoucherId, said) : ApiResponse<int>.Fail(said);
        });
    }
}
