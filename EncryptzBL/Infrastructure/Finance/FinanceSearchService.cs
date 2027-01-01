using EncryptzBL.Common;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.SearchRules;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceSearchService
    {
        /// <summary>A few of each kind the scope allows; with only, the next ones of that kind.</summary>
        Task<ApiResponse<SearchDto>> Find(int companyId, int locationId, SearchScope scope, string? words, string? only, int skip);
    }

    /// <summary>Finance › Search everything (Ctrl+K, page 61) on the tenant database (ProjectDB/138_Finance_Search.sql). Read only.</summary>
    public sealed class FinanceSearchService : BaseRepository, IFinanceSearchService
    {
        public FinanceSearchService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        public async Task<ApiResponse<SearchDto>> Find(int companyId, int locationId, SearchScope scope, string? words, string? only, int skip)
        {
            if (locationId <= 0) return ApiResponse<SearchDto>.Fail(FinanceVoucherService.NoBranch);
            var find = R.Clean(words);
            if (find.Length < R.MinLength) return ApiResponse<SearchDto>.Fail($"Type at least {R.MinLength} letters.");
            only = string.IsNullOrWhiteSpace(only) ? null : only.ToLowerInvariant();
            if (only != null && !R.Kinds.Contains(only)) return ApiResponse<SearchDto>.Fail("Unknown kind.");
            scope = R.Only(scope, only);
            var amount = R.Amount(find);
            try
            {
                var ds = await GetDataSetAsync("fin.sp_Search", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@Find", find), In("@Amount", amount), In("@Today", DateTime.UtcNow.AddMinutes(330).Date),
                    In("@Types", string.Join(',', scope.Types)), In("@Returns", string.Join(',', scope.Returns)), In("@Ledgers", scope.Ledgers), In("@Balance", scope.Balance),
                    In("@Items", scope.Items), In("@Stock", scope.Stock), In("@Serials", scope.Serials), In("@Skip", Math.Max(0, skip)), In("@Take", only == null ? R.Take : R.MoreTake),
                });
                var vouchers = ds.Tables[3].ToList<SearchVoucherDto>();
                if (only != null) vouchers = vouchers.Where(v => v.ByAmount == (only == "amount")).ToList();
                return ApiResponse<SearchDto>.Ok(new SearchDto
                {
                    Amount = amount, Ledgers = ds.Tables[0].ToList<SearchLedgerDto>(), Items = ds.Tables[1].ToList<SearchItemDto>(), Serials = ds.Tables[2].ToList<SearchSerialDto>(), Vouchers = vouchers,
                });
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<SearchDto>.Fail(FinanceService.NotSetUp); }
        }
    }
}
