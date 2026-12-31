using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceGstr2bService
    {
        Task<ApiResponse<Gstr2bDto>> Month(Gstr1Caller who, string? gstin, int ym);
        Task<ApiResponse<List<Gstr2bChoiceDto>>> Choices(Gstr1Caller who, string? gstin, int ym, string? docKey);
        /// <summary>What is in the file; nothing is saved.</summary>
        Task<ApiResponse<Gstr2bPreviewDto>> Preview(Gstr1Caller who, Gstr2bImportDto dto);
        Task<ApiResponse<int>> Import(Gstr1Caller who, int userId, string? ip, Gstr2bImportDto dto);
        Task<ApiResponse<int>> Decide(Gstr1Caller who, int userId, string? ip, Gstr2bDecideDto dto);
        Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, Gstr2bUndoDto dto);
        /// <summary>For the Checks of GSTR-3B; the caller has the right to the whole GSTIN. Null = nothing to say, or no file yet.</summary>
        Task<string?> Check(int companyId, string gstin, DateTime from, DateTime to);
    }

    /// <summary>GSTR-2B Reconciliation (page 55) on the tenant database (ProjectDB/130_Finance_Gstr2b.sql). Changes no voucher.</summary>
    public sealed class FinanceGstr2bService : BaseRepository, IFinanceGstr2bService
    {
        /// <summary>A bill is looked for so far before and after the month: a supplier files late, or a bill is entered late.</summary>
        public const int MonthsBefore = 6, MonthsAfter = 6;
        private readonly IFinanceGstr1Service _gstr1;

        public FinanceGstr2bService(DbHelper db, IFinanceGstr1Service gstr1) : base(db) => _gstr1 = gstr1;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;
        private static int YmOf(DateTime d) => d.Year * 100 + d.Month;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private async Task<List<Gstr2bFileDto>> Files(int companyId, string gstin)
            => (await GetDataTableAsync("fin.sp_Gstr2b_Files", new[] { In("@CompanyId", companyId), In("@Gstin", gstin) })).ToList<Gstr2bFileDto>();

        private async Task<(List<Gstr2bRules.Pair> Pairs, Dictionary<string, int> Suppliers)> Pairs(int companyId, string gstin, DateTime from, DateTime to)
        {
            var ds = await GetDataSetAsync("fin.sp_Gstr2b_Read", new[] { In("@CompanyId", companyId), In("@Gstin", gstin), In("@From", from.AddMonths(-MonthsBefore)), In("@To", from.AddMonths(MonthsAfter + 1).AddDays(-1) is var last && last > to ? last : to) });
            return (Gstr2bRules.Match(ds.Tables[0].ToList<Gstr2bDocRow>(), ds.Tables[1].ToList<Gstr2bBillRow>(), ds.Tables[2].ToList<Gstr2bDecisionRow>()),
                ds.Tables[3].ToList<Gstr2bSupplierRow>().GroupBy(x => x.Gstin, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.First().LedgerId, StringComparer.OrdinalIgnoreCase));
        }

        private sealed record Data(Gstr1Scope Scope, int Ym, List<Gstr2bFileDto> Files, List<Gstr2bRules.Pair> Pairs, Dictionary<string, int> Suppliers);

        private async Task<(Data? Data, string? Problem)> Read(Gstr1Caller who, string? gstin, int ym)
        {
            var (scope, problem) = await _gstr1.Scope(who, gstin);
            if (scope == null) return (null, problem);
            var files = await Files(who.CompanyId, scope.Gstin);
            if (ym == 0) ym = files.LastOrDefault()?.Ym ?? YmOf(Today().AddMonths(-1));
            if (Gstr1Rules.Period(ym, false) is not { } p) return (null, "Choose a month.");
            // nothing imported for this month or a later one: there is nothing to compare with
            var any = files.Any(f => f.Ym >= ym);
            var (pairs, suppliers) = any ? await Pairs(who.CompanyId, scope.Gstin, p.From, p.To) : (new(), new());
            return (new Data(scope, ym, files, pairs, suppliers), null);
        }

        public Task<ApiResponse<Gstr2bDto>> Month(Gstr1Caller who, string? gstin, int ym) => Guard(async () =>
        {
            var (d, problem) = await Read(who, gstin, ym);
            if (d == null) return ApiResponse<Gstr2bDto>.Fail(problem!);
            var r = new Gstr2bDto { Gstins = d.Scope.Gstins, Gstin = d.Scope.Gstin, LocationId = who.LocationId, Ym = d.Ym, File = d.Files.FirstOrDefault(f => f.Ym == d.Ym), Later = d.Files.Any(f => f.Ym > d.Ym) };
            Gstr2bRules.Show(r, d.Pairs, d.Suppliers, d.Ym, d.Ym);
            return ApiResponse<Gstr2bDto>.Ok(r);
        });

        public Task<ApiResponse<List<Gstr2bChoiceDto>>> Choices(Gstr1Caller who, string? gstin, int ym, string? docKey) => Guard(async () =>
        {
            var (d, problem) = await Read(who, gstin, ym);
            return d == null ? ApiResponse<List<Gstr2bChoiceDto>>.Fail(problem!) : ApiResponse<List<Gstr2bChoiceDto>>.Ok(Gstr2bRules.Choices(d.Pairs, docKey ?? ""));
        });

        // ── import ──

        private async Task<(Gstr2bRules.ParsedFile? File, Gstr2bPreviewDto? Head, string? Problem)> Open(Gstr1Caller who, Gstr2bImportDto? dto)
        {
            var (scope, problem) = await _gstr1.Scope(who, dto?.Gstin);
            if (scope == null) return (null, null, problem);
            var (file, wrong) = Gstr2bRules.Parse(dto!.Files);
            if (file == null) return (null, null, wrong);
            if (file.Gstin != scope.Gstin)
                return (null, null, scope.Gstins.Any(g => g.Gstin == file.Gstin) ? $"This file is of {file.Gstin}. Choose that GSTIN on the page first." : $"This file is of {file.Gstin}, which is not one of your branches.");
            if (file.Ym > YmOf(Today())) return (null, null, $"This file is of {GstFiledRules.PeriodName(file.Ym)}, a month that has not come yet.");
            var before = (await Files(who.CompanyId, scope.Gstin)).FirstOrDefault(f => f.Ym == file.Ym)?.ImportedAt;
            var name = string.Join(", ", dto.Files.Select(f => f.Name));
            return (file, Gstr2bRules.Preview(file, name.Length <= 200 ? name : name[..199] + "…", before), null);
        }

        public Task<ApiResponse<Gstr2bPreviewDto>> Preview(Gstr1Caller who, Gstr2bImportDto dto) => Guard(async () =>
        {
            var (_, head, problem) = await Open(who, dto);
            return head == null ? ApiResponse<Gstr2bPreviewDto>.Fail(problem!) : ApiResponse<Gstr2bPreviewDto>.Ok(head);
        });

        private async Task<(bool Ok, string Message, int Id)> Run(string proc, params SqlParameter[] p)
        {
            var r = (await GetDataTableAsync(proc, p)).Rows[0];
            return (Convert.ToBoolean(r["Success"]), r["Message"]?.ToString() ?? "", Convert.ToInt32(r["Id"]));
        }
        private Task Audit(int companyId, int id, string action, int userId, string? ip, params (string, object?, object?)[] changes) => ExecuteAsync("fin.sp_MasterAudit_Write", new[]
        {
            In("@CompanyId", companyId), In("@EntityName", Gstr2bRules.AuditEntity), In("@EntityId", id), In("@Action", action), In("@Changes", FinanceRules.Changes(changes)), In("@UserId", userId), In("@Ip", ip),
        });

        public Task<ApiResponse<int>> Import(Gstr1Caller who, int userId, string? ip, Gstr2bImportDto dto) => Guard(async () =>
        {
            var (file, head, problem) = await Open(who, dto);
            if (file == null) return ApiResponse<int>.Fail(problem!);
            var docs = JsonSerializer.Serialize(file.Docs.Select(d => new
            {
                d.Kind, d.SupplierGstin, d.SupplierName, d.DocNo, DocDate = d.DocDate.ToString("yyyy-MM-dd"), d.Amount, d.Taxable, d.Igst, d.Cgst, d.Sgst, d.Cess, d.PlaceOfSupply, d.IsReverseCharge, d.ItcAvailable, d.ItcReason, d.IsAmendment,
                d.OriginalNo, OriginalDate = d.OriginalDate?.ToString("yyyy-MM-dd"),
            }));
            var (ok, said, id) = await Run("fin.sp_Gstr2b_Import", In("@CompanyId", who.CompanyId), In("@Gstin", file.Gstin), In("@Ym", file.Ym), In("@GeneratedOn", file.GeneratedOn), In("@FileName", head!.FileName),
                In("@Taxable", file.Taxable), In("@Tax", file.Tax), In("@Docs", docs), In("@UserId", userId));
            if (!ok) return ApiResponse<int>.Fail(said);
            await Audit(who.CompanyId, id, "C", userId, ip, ("File", null, head.FileName), ("Documents", null, file.Docs.Count), ("GST", null, file.Tax));
            return ApiResponse<int>.Ok(file.Ym, $"GSTR-2B of {GstFiledRules.PeriodName(file.Ym)} is imported.");
        });

        // ── decisions ──

        private static readonly Dictionary<int, string> Said = new() { [Gstr2bRules.SameBill] = "Same bill", [Gstr2bRules.NotSameBill] = "Not the same bill", [Gstr2bRules.Accept] = "Accepted", [Gstr2bRules.RefuseDoc] = "Not ours" };
        private static string What(string? docKey, int? voucherId, IEnumerable<Gstr2bRules.Pair> pairs)
        {
            var doc = docKey == null ? null : pairs.FirstOrDefault(p => p.Doc != null && Gstr2bRules.Key(p.Doc) == docKey)?.Doc;
            var bill = voucherId == null ? null : pairs.FirstOrDefault(p => p.Bill?.VoucherId == voucherId)?.Bill;
            return string.Join(" · ", new[] { doc?.SupplierName ?? bill?.PartyName, doc?.DocNo, bill?.VoucherNo }.Where(x => !string.IsNullOrEmpty(x)));
        }

        public Task<ApiResponse<int>> Decide(Gstr1Caller who, int userId, string? ip, Gstr2bDecideDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            var (d, problem) = await Read(who, dto.Gstin, dto.Ym);
            if (d == null) return ApiResponse<int>.Fail(problem!);
            var (mark, wrong) = Gstr2bRules.Decide(d.Pairs, dto);
            if (wrong != null) return ApiResponse<int>.Fail(wrong);
            var docKey = string.IsNullOrEmpty(dto.DocKey) ? null : dto.DocKey;
            var voucher = dto.VoucherId is > 0 ? dto.VoucherId : null;
            var reason = string.IsNullOrWhiteSpace(dto.Reason) ? null : dto.Reason.Trim() is { Length: > 300 } r ? r[..300] : dto.Reason.Trim();
            var (ok, said, id) = await Run("fin.sp_Gstr2b_Decide", In("@CompanyId", who.CompanyId), In("@Gstin", d.Scope.Gstin), In("@Kind", dto.Kind), In("@DocKey", docKey), In("@VoucherId", voucher), In("@Mark", mark), In("@Reason", reason), In("@UserId", userId));
            if (!ok) return ApiResponse<int>.Fail(said);
            await Audit(who.CompanyId, (d.Files.FirstOrDefault(f => f.Ym == d.Ym) ?? d.Files[^1]).FileId, "U", userId, ip, (Said[dto.Kind], null, What(docKey, voucher, d.Pairs)), ("Reason", null, reason));
            return ApiResponse<int>.Ok(id);
        });

        public Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, Gstr2bUndoDto dto) => Guard(async () =>
        {
            var (scope, problem) = await _gstr1.Scope(who, dto?.Gstin);
            if (scope == null) return ApiResponse<int>.Fail(problem!);
            var (ok, said, id) = await Run("fin.sp_Gstr2b_Undo", In("@CompanyId", who.CompanyId), In("@Gstin", scope.Gstin), In("@DecisionId", dto!.DecisionId), In("@UserId", userId));
            if (!ok) return ApiResponse<int>.Fail(said);
            var files = await Files(who.CompanyId, scope.Gstin);
            if (files.Count > 0) await Audit(who.CompanyId, files[^1].FileId, "U", userId, ip, ("Undone", null, $"Decision {id}"));
            return ApiResponse<int>.Ok(id);
        });

        public async Task<string?> Check(int companyId, string gstin, DateTime from, DateTime to)
        {
            try
            {
                // a quarter is in the file of its last month; a month needs its own file, or a later one
                if (!(await Files(companyId, gstin)).Any(f => f.Ym >= YmOf(to))) return null;
                return Gstr2bRules.Check((await Pairs(companyId, gstin, from, to)).Pairs, YmOf(from), YmOf(to));
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return null; }   // script 130 not run yet
        }
    }
}
