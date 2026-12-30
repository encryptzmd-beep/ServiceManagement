using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceGstr3bService
    {
        Task<ApiResponse<Gstr3bDto>> Return(Gstr1Caller who, Gstr1QueryDto q);
        /// <summary>The documents of a line (Section = its id).</summary>
        Task<ApiResponse<Gstr3bDocsDto>> Documents(Gstr1Caller who, Gstr1QueryDto q);
        /// <summary>The credit left by the period before, to start from.</summary>
        Task<ApiResponse<Gstr3bTaxDto>> LeftBefore(Gstr1Caller who, Gstr1QueryDto q);
        Task<ApiResponse<int>> SaveAmounts(Gstr1Caller who, int userId, Gstr3bAmountsDto dto);
    }

    /// <summary>GSTR-3B (page 52) on the company database (ProjectDB/120_Finance_Gstr3b.sql). The sales come from GSTR-1. Reads only, besides the typed amounts.</summary>
    public sealed class FinanceGstr3bService : BaseRepository, IFinanceGstr3bService
    {
        private readonly IFinanceGstr1Service _gstr1;

        public FinanceGstr3bService(DbHelper db, IFinanceGstr1Service gstr1) : base(db) => _gstr1 = gstr1;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        /// <summary>A quarter is kept under its last month.</summary>
        private static int KeptYm(DateTime to) => to.Year * 100 + to.Month;

        private sealed record Data(Gstr1Placed Sales, string State, List<Gstr3bInwardRow> Purchases, List<Gstr3bAmountDto> Amounts, List<Gstr3bJournalRow> Journals, Gstr3bTaxDto Posted, List<Gstr3bLineDto> Lines);

        private async Task<(Data? Data, string? Problem)> Read(Gstr1Caller who, Gstr1QueryDto? q)
        {
            var (sales, problem) = await _gstr1.Placed(who, q ?? new Gstr1QueryDto());
            if (sales == null) return (null, problem);
            var h = sales.Head;
            var ds = await GetDataSetAsync("fin.sp_Gstr3b_Read", new[]
            {
                In("@CompanyId", who.CompanyId), In("@Gstin", h.Gstin), In("@From", h.From), In("@To", h.To), In("@Ym", KeptYm(h.To)), In("@IsQuarter", h.Quarter),
            });
            var purchases = ds.Tables[0].ToList<Gstr3bInwardRow>();
            // a branch that had this GSTIN when it made the document
            var closed = purchases.Where(x => sales.Branches.Any(b => b.LocationId == x.LocationId && !b.Allowed)).Select(x => x.BranchName).Distinct().ToList();
            if (closed.Count > 0) return (null, $"This return also has the documents of {string.Join(", ", closed)}, a branch you cannot open. Ask the owner for access to every branch of {h.Gstin}.");
            var amounts = ds.Tables[1].ToList<Gstr3bAmountDto>();
            var state = h.Gstin[..2];
            return (new Data(sales, state, purchases, amounts, ds.Tables[2].ToList<Gstr3bJournalRow>(), ds.Tables[3].ToList<Gstr3bTaxDto>().Single(), Gstr3bRules.Lines(state, sales.Rows, purchases, amounts)), null);
        }

        public Task<ApiResponse<Gstr3bDto>> Return(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            var (d, problem) = await Read(who, q);
            if (d == null) return ApiResponse<Gstr3bDto>.Fail(problem!);
            var h = d.Sales.Head;
            return ApiResponse<Gstr3bDto>.Ok(new Gstr3bDto
            {
                Gstins = h.Gstins, Gstin = h.Gstin, LocationId = h.LocationId, Ym = h.Ym, Quarter = h.Quarter, From = h.From, To = h.To,
                Lines = d.Lines, Amounts = d.Amounts, Pay = Gstr3bRules.Pay(d.Lines, d.Amounts), OutsidePurchases = Gstr3bRules.OutsidePurchases(d.State, d.Purchases),
                Checks = Gstr3bRules.Checks(h.Gstin, h.Checks.Count(c => c.MustCorrect), d.Purchases, d.Journals, d.Lines, d.Amounts, d.Posted),
            });
        });

        public Task<ApiResponse<Gstr3bDocsDto>> Documents(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            var (d, problem) = await Read(who, q);
            if (d == null) return ApiResponse<Gstr3bDocsDto>.Fail(problem!);
            var line = d.Lines.FirstOrDefault(l => l.Id == q?.Section);
            if (line == null) return ApiResponse<Gstr3bDocsDto>.Fail("That line has nothing in this period.");
            var rows = Gstr3bRules.Documents(line.Id, d.State, d.Sales.Rows, d.Purchases, q!.Search);
            var r = new Gstr3bDocsDto
            {
                Line = line, Count = rows.Count,
                Rows = rows.Skip(q.All ? 0 : Math.Max(0, q.Skip)).Take(q.All ? FinanceGstr1Service.MostRows : FinanceGstr1Service.PageRows).ToList(),
            };
            foreach (var x in rows) { r.Total.Taxable += x.Taxable; r.Total.Igst += x.Igst; r.Total.Cgst += x.Cgst; r.Total.Sgst += x.Sgst; r.Total.Cess += x.Cess; }
            return ApiResponse<Gstr3bDocsDto>.Ok(r);
        });

        public Task<ApiResponse<Gstr3bTaxDto>> LeftBefore(Gstr1Caller who, Gstr1QueryDto q) => Guard(async () =>
        {
            if (q == null || Gstr1Rules.Period(q.Ym, q.Quarter) is not { } p) return ApiResponse<Gstr3bTaxDto>.Fail("Choose a month.");
            var (d, problem) = await Read(who, new Gstr1QueryDto { Gstin = q.Gstin, Ym = KeptYm(p.From.AddDays(-1)), Quarter = q.Quarter });
            if (d == null) return ApiResponse<Gstr3bTaxDto>.Fail(problem!);
            var pay = Gstr3bRules.Pay(d.Lines, d.Amounts);
            return ApiResponse<Gstr3bTaxDto>.Ok(new Gstr3bTaxDto { Igst = pay[0].Left, Cgst = pay[1].Left, Sgst = pay[2].Left, Cess = pay[3].Left });
        });

        public Task<ApiResponse<int>> SaveAmounts(Gstr1Caller who, int userId, Gstr3bAmountsDto dto) => Guard(async () =>
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Gstin) || Gstr1Rules.Period(dto.Ym, dto.Quarter) is not { } p) return ApiResponse<int>.Fail("Choose a GSTIN and a month.");
            if (Gstr3bRules.AmountsProblem(dto.Amounts) is { } wrong) return ApiResponse<int>.Fail(wrong);
            var rows = JsonSerializer.Serialize(dto.Amounts.Select(a => new { kind = a.Kind, igst = a.Igst, cgst = a.Cgst, sgst = a.Sgst, cess = a.Cess }));
            var r = (await GetDataTableAsync("fin.sp_Gstr3bAmount_Save", new[]
            {
                In("@CompanyId", who.CompanyId), In("@Gstin", dto.Gstin.Trim().ToUpperInvariant()), In("@Ym", KeptYm(p.To)), In("@IsQuarter", dto.Quarter), In("@Rows", rows),
                In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin), In("@UserId", userId),
            })).Rows[0];
            var said = r["Message"]?.ToString() ?? "";
            return Convert.ToBoolean(r["Success"]) ? ApiResponse<int>.Ok(1, said) : ApiResponse<int>.Fail(said);
        });
    }
}
