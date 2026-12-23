using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Settings › Books Lock (page 26).</summary>
    public interface IFinanceBooksLockService
    {
        Task<ApiResponse<BooksLockDto>> Get(int companyId);
        Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, BooksLockSaveDto dto);
        /// <summary>Vouchers a new lock date would add to the locked period.</summary>
        Task<ApiResponse<int>> Count(int companyId, DateTime upTo);
    }

    /// <summary>
    /// On the company database (ProjectDB/91_Finance_Books_Lock.sql). The date lives in fin.Setting (Books.LockedUpTo,
    /// tenant-wide); the trigger fin.trg_Voucher_BooksLock refuses any voucher row dated on or before it. Every lock and
    /// reopen writes a History row (fin.MasterAudit, entity BooksLock, id 0) with the old date, the new one and the reason.
    /// </summary>
    public sealed class FinanceBooksLockService : BaseRepository, IFinanceBooksLockService
    {
        public FinanceBooksLockService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private async Task<BooksLockDto> Read(int companyId)
            => (await GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })).FirstOrDefault() ?? new BooksLockDto();

        public Task<ApiResponse<BooksLockDto>> Get(int companyId) => Guard(async () => ApiResponse<BooksLockDto>.Ok(await Read(companyId)));

        public Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, BooksLockSaveDto dto) => Guard(async () =>
        {
            var now = await Read(companyId);
            if (BooksLockRules.SaveProblem(now.LockedUpTo, dto, now.BooksStart, Today()) is { } problem) return ApiResponse<int>.Fail(problem);
            var wanted = dto.LockedUpTo?.Date;
            await ExecuteAsync("fin.sp_BooksLock_Set", new[] { In("@CompanyId", companyId), In("@LockedUpTo", wanted), In("@UserId", userId) });
            await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", BooksLockRules.AuditEntity), In("@EntityId", 0), In("@Action", "U"),
                In("@Changes", BooksLockRules.Changes(now.LockedUpTo, wanted, dto.Reason)), In("@UserId", userId), In("@Ip", ip),
            });
            return ApiResponse<int>.Ok(0, BooksLockRules.IsReopen(now.LockedUpTo, wanted) ? "The books are reopened." : "The books are locked.");
        });

        public Task<ApiResponse<int>> Count(int companyId, DateTime upTo) => Guard(async () =>
        {
            var now = await Read(companyId);
            var after = now.LockedUpTo is { } l && l < upTo.Date ? l : (DateTime?)null;
            var dt = await GetDataTableAsync("fin.sp_BooksLock_Count", new[] { In("@CompanyId", companyId), In("@After", after), In("@UpTo", upTo.Date) });
            return ApiResponse<int>.Ok(dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Vouchers"]) : 0);
        });

        /// <summary>
        /// For the opening-balance saves: why they may not change now, or null. A tenant whose database has no books lock yet
        /// (script 91 not run) is never locked.
        /// </summary>
        public static async Task<string?> OpeningsProblem(Func<Task<List<BooksLockDto>>> read)
        {
            try { return BooksLockRules.OpeningsProblem((await read()).FirstOrDefault()); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return null; }
        }
    }
}
