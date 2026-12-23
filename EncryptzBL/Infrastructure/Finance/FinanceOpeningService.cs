using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Opening Balances (page 3).</summary>
    public interface IFinanceOpeningService
    {
        Task<ApiResponse<OpeningGridDto>> GetGrid(int companyId, int userId, int? locationId);
        Task<ApiResponse<int>> SaveOpenings(int companyId, int userId, string? ip, OpeningSaveDto dto);
        Task<ApiResponse<List<OpeningSplitDto>>> GetSplits(int companyId, int ledgerId, int locationId);
        Task<ApiResponse<int>> SaveSplits(int companyId, int userId, string? ip, OpeningSplitSaveDto dto);
        Task<ApiResponse<List<OpeningBillDto>>> GetBills(int companyId, int ledgerId, int locationId);
        Task<ApiResponse<int>> SaveBills(int companyId, int userId, string? ip, OpeningBillSaveDto dto);
    }

    /// <summary>
    /// On the company database (ProjectDB/64_Finance_Openings.sql). Every change is written to the
    /// ledger's History (fin.MasterAudit, entity Ledger) with the branch name, old -> new.
    /// </summary>
    public sealed class FinanceOpeningService : BaseRepository, IFinanceOpeningService
    {
        public FinanceOpeningService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91)
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("A bill number or cost centre is used twice."); }
        }

        private static (bool Ok, string Message, int Id) Answer(DataTable dt)
        {
            if (dt.Rows.Count == 0) return (false, "Could not save. Please try again", 0);
            var r = dt.Rows[0];
            return (Convert.ToInt32(r["Success"]) == 1, r["Message"]?.ToString() ?? "", r["Id"] == DBNull.Value ? 0 : Convert.ToInt32(r["Id"]));
        }

        private Task Audit(int companyId, int ledgerId, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", "Ledger"), In("@EntityId", ledgerId), In("@Action", "U"),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });

        private async Task<string?> BranchName(int companyId, int locationId)
            => (await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }))
                .FirstOrDefault(b => b.LocationId == locationId)?.LocationName;

        private async Task<List<OpeningRowDto>> Rows(int companyId, int? locationId)
        {
            var ds = await GetDataSetAsync("fin.sp_Opening_List", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return ds.Tables[1].ToList<OpeningRowDto>();
        }

        public Task<ApiResponse<OpeningGridDto>> GetGrid(int companyId, int userId, int? locationId) => Guard(async () =>
        {
            await ExecuteAsync("fin.sp_EnsureLedgerDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var ds = await GetDataSetAsync("fin.sp_Opening_List", new[] { In("@CompanyId", companyId), In("@LocationId", locationId is > 0 ? locationId : null) });
            var start = ds.Tables[0].Rows.Count > 0 && ds.Tables[0].Rows[0][0] != DBNull.Value ? (DateTime?)Convert.ToDateTime(ds.Tables[0].Rows[0][0]) : null;
            return ApiResponse<OpeningGridDto>.Ok(new OpeningGridDto { BooksStart = start, Rows = ds.Tables[1].ToList<OpeningRowDto>() });
        });

        public Task<ApiResponse<int>> SaveOpenings(int companyId, int userId, string? ip, OpeningSaveDto dto) => Guard(async () =>
        {
            if (await FinanceBooksLockService.OpeningsProblem(() => GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })) is { } booksLocked) return ApiResponse<int>.Fail(booksLocked);
            if (OpeningRules.EntriesProblem(dto) is { } problem) return ApiResponse<int>.Fail(problem);
            var branch = await BranchName(companyId, dto.LocationId);
            if (branch == null) return ApiResponse<int>.Fail("Choose the branch.");

            var old = (await Rows(companyId, dto.LocationId)).ToDictionary(r => r.LedgerId);
            // only the rows that change
            var changed = dto.Rows.Where(r => !old.TryGetValue(r.LedgerId, out var o)
                                              || o.Amount != r.Amount || (r.Amount != 0 && o.DrCr != r.DrCr)).ToList();
            if (changed.Count == 0) return ApiResponse<int>.Ok(0, "Nothing changed.");

            var a = Answer(await GetDataTableAsync("fin.sp_Opening_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", dto.LocationId),
                In("@Rows", JsonSerializer.Serialize(changed.Select(r => new { r.LedgerId, r.Amount, r.DrCr }))), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            foreach (var r in changed)
            {
                old.TryGetValue(r.LedgerId, out var o);
                await Audit(companyId, r.LedgerId, FinanceRules.Changes(new (string, object?, object?)[]
                {
                    ("Opening " + branch, o == null ? null : OpeningRules.MoneyOrNull(o.Amount, o.DrCr), OpeningRules.MoneyOrNull(r.Amount, r.DrCr)),
                }), userId, ip);
            }
            return ApiResponse<int>.Ok(changed.Count, changed.Count == 1 ? "1 opening saved." : $"{changed.Count} openings saved.");
        });

        public Task<ApiResponse<List<OpeningSplitDto>>> GetSplits(int companyId, int ledgerId, int locationId) => Guard(async () =>
            ApiResponse<List<OpeningSplitDto>>.Ok(await GetListAsync<OpeningSplitDto>("fin.sp_OpeningSplit_List", new[]
            {
                In("@CompanyId", companyId), In("@LedgerId", ledgerId), In("@LocationId", locationId),
            })));

        public Task<ApiResponse<int>> SaveSplits(int companyId, int userId, string? ip, OpeningSplitSaveDto dto) => Guard(async () =>
        {
            if (await FinanceBooksLockService.OpeningsProblem(() => GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })) is { } booksLocked) return ApiResponse<int>.Fail(booksLocked);
            var ledger = (await Rows(companyId, null)).FirstOrDefault(r => r.LedgerId == dto?.LedgerId);
            if (ledger == null) return ApiResponse<int>.Fail("Ledger not found.");
            if (ledger.IsBillWise) return ApiResponse<int>.Fail("A bill-wise party is entered bill by bill (Party bills).");
            if (OpeningRules.SplitProblem(dto, ledger.TrackBy) is { } problem) return ApiResponse<int>.Fail(problem);
            var branch = await BranchName(companyId, dto!.LocationId);
            if (branch == null) return ApiResponse<int>.Fail("Choose the branch.");

            var before = (await GetSplits(companyId, dto.LedgerId, dto.LocationId)).Data ?? new();
            var a = Answer(await GetDataTableAsync("fin.sp_OpeningSplit_Save", new[]
            {
                In("@CompanyId", companyId), In("@LedgerId", dto.LedgerId), In("@LocationId", dto.LocationId),
                In("@Rows", JsonSerializer.Serialize(dto.Rows.Select(r => new { r.CostCentreId, r.FinProjectId, r.Amount, r.DrCr }))),
                In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            var after = (await GetSplits(companyId, dto.LedgerId, dto.LocationId)).Data ?? new();
            await Audit(companyId, dto.LedgerId, FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Opening split " + branch, OpeningRules.SplitText(before), OpeningRules.SplitText(after)),
            }), userId, ip);
            return ApiResponse<int>.Ok(dto.LedgerId, a.Message);
        });

        public Task<ApiResponse<List<OpeningBillDto>>> GetBills(int companyId, int ledgerId, int locationId) => Guard(async () =>
        {
            var bills = await GetListAsync<OpeningBillDto>("fin.sp_OpeningBill_List", new[]
            {
                In("@CompanyId", companyId), In("@LedgerId", ledgerId), In("@LocationId", locationId),
            });
            return ApiResponse<List<OpeningBillDto>>.Ok(bills);
        });

        public Task<ApiResponse<int>> SaveBills(int companyId, int userId, string? ip, OpeningBillSaveDto dto) => Guard(async () =>
        {
            if (await FinanceBooksLockService.OpeningsProblem(() => GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })) is { } booksLocked) return ApiResponse<int>.Fail(booksLocked);
            var grid = (await GetGrid(companyId, userId, null)).Data;
            var ledger = grid?.Rows.FirstOrDefault(r => r.LedgerId == dto?.LedgerId);
            if (ledger == null) return ApiResponse<int>.Fail("Party not found.");
            if (!ledger.IsBillWise) return ApiResponse<int>.Fail("This party is not bill-wise.");
            if (OpeningRules.BillsProblem(dto, ledger.TrackBy, grid!.BooksStart, ledger.CreditDays) is { } problem) return ApiResponse<int>.Fail(problem);
            var branch = await BranchName(companyId, dto!.LocationId);
            if (branch == null) return ApiResponse<int>.Fail("Choose the branch.");

            var before = (await GetBills(companyId, dto.LedgerId, dto.LocationId)).Data ?? new();
            var a = Answer(await GetDataTableAsync("fin.sp_OpeningBill_Save", new[]
            {
                In("@CompanyId", companyId), In("@LedgerId", dto.LedgerId), In("@LocationId", dto.LocationId),
                In("@Rows", JsonSerializer.Serialize(dto.Rows.Select(r => new
                {
                    r.RefType, r.BillNo, BillDate = r.BillDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    DueDate = r.DueDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), r.CostCentreId, r.FinProjectId,
                    r.Amount, r.DrCr, r.Notes,
                }))),
                In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            var after = (await GetBills(companyId, dto.LedgerId, dto.LocationId)).Data ?? new();
            await Audit(companyId, dto.LedgerId, FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Opening bills " + branch, OpeningRules.BillsText(before), OpeningRules.BillsText(after)),
            }), userId, ip);
            return ApiResponse<int>.Ok(dto.LedgerId, a.Message);
        });
    }
}
