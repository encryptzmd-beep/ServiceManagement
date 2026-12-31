using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Goods Received (voucher type 12): every GRV is of the caller's branch. Saving brings the stock in; nothing is posted.</summary>
    public interface IFinanceGrvService
    {
        Task<ApiResponse<VoucherNewDto>> NewGrv(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<GrvPageDto>> List(int companyId, int locationId, GrvListQueryDto q);
        Task<ApiResponse<GrvDto>> Get(int companyId, int locationId, int voucherId);
        Task<ApiResponse<GrvSavedDto>> Save(int companyId, int locationId, int userId, string? ip, GrvDto dto);
        Task<ApiResponse<GrvSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/95_Finance_Goods_Received.sql); the stock through fin.sp_Stock_Write (ProjectDB 93).</summary>
    public sealed class FinanceGrvService : BaseRepository, IFinanceGrvService
    {
        public const string NotFound = "GRV not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;

        public FinanceGrvService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000 || ex.Number == StockRules.RefusalNumber) { return ApiResponse<T>.Fail(ex.Message); }   // books lock, stock refusal
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Save again for the next one."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        public Task<ApiResponse<VoucherNewDto>> NewGrv(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, GrvRules.GoodsReceived, date);

        public Task<ApiResponse<GrvPageDto>> List(int companyId, int locationId, GrvListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GrvPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new GrvListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_Grv_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Chip", q.Chip > 2 ? 0 : q.Chip), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var counts = c == null ? new GrvCountsDto() : new GrvCountsDto
            {
                NotBilledCount = Int(c["NotBilledCount"]), BilledCount = Int(c["BilledCount"]), AllCount = Int(c["AllCount"]),
            };
            var rows = ds.Tables[1].ToList<GrvRowDto>();
            return ApiResponse<GrvPageDto>.Ok(new GrvPageDto { Counts = counts, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() });
        });

        private static int Int(object v) => v == DBNull.Value ? 0 : Convert.ToInt32(v);

        private async Task<GrvDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_Grv_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var g = ds.Tables[0].ToList<GrvDto>().FirstOrDefault();
            if (g == null || g.VoucherTypeId != GrvRules.GoodsReceived) return null;
            g.Items = ds.Tables[1].ToList<GrvItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in g.Items) i.Serials = serials[i.LineNum].ToList();
            try { g.Bills = await GetListAsync<GrvBillDto>("fin.sp_Grv_Bills", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }); }
            catch (SqlException ex) when (ex.Number == 2812) { g.Bills = new(); }   // purchase invoice (ProjectDB 96) not run yet
            return g;
        }

        public Task<ApiResponse<GrvDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var g = await Read(companyId, voucherId);
            return g == null || g.LocationId != locationId ? ApiResponse<GrvDto>.Fail(NotFound) : ApiResponse<GrvDto>.Ok(g);
        });

        public Task<ApiResponse<GrvSavedDto>> Save(int companyId, int locationId, int userId, string? ip, GrvDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GrvSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GrvSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<GrvSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = GrvRules.GoodsReceived;
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<GrvSavedDto>.Fail(NotFound);
            }
            if (GrvRules.Prepare(dto, Today()) is { } problem) return ApiResponse<GrvSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", GrvRules.GoodsReceived), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<GrvSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var dt = await GetDataTableAsync("fin.sp_Grv_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@Narration", dto.Narration),
                In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@GodownId", dto.GodownId), In("@Items", GrvRules.ItemsJson(dto.Items)), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<GrvSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<GrvSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<GrvSavedDto>.Ok(new GrvSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(),
                Warnings = GrvRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString()),
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<GrvSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GrvSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the GRV is cancelled.") is { } bad) return ApiResponse<GrvSavedDto>.Fail(bad);
            var dt = await GetDataTableAsync("fin.sp_Grv_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<GrvSavedDto>.Fail("Could not cancel. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<GrvSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<GrvSavedDto>.Ok(new GrvSavedDto
            {
                VoucherId = voucherId, Warnings = GrvRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString()),
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var g = await Read(companyId, voucherId);
            if (g == null || g.LocationId != locationId) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });
    }
}
