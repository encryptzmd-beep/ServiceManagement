using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Purchase Order (voucher type 10): every order is of the caller's branch.</summary>
    public interface IFinanceOrderService
    {
        Task<ApiResponse<VoucherNewDto>> NewOrder(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<OrderPageDto>> List(int companyId, int locationId, OrderListQueryDto q);
        Task<ApiResponse<OrderDto>> Get(int companyId, int locationId, int userId, bool isOwner, int voucherId);
        Task<ApiResponse<OrderSavedDto>> Save(int companyId, int locationId, int userId, string? ip, OrderDto dto);
        /// <summary>approve = false sends it back with the reason.</summary>
        Task<ApiResponse<int>> Approve(int companyId, int locationId, int userId, bool isOwner, string? ip, int voucherId, bool approve, OrderActionDto dto);
        Task<ApiResponse<int>> ShortClose(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<int>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        Task<ApiResponse<List<OrderPendingLineDto>>> PendingLines(int companyId, int locationId, int? partyLedgerId);
    }

    /// <summary>On the company database (ProjectDB/94_Finance_Purchase_Order.sql). The GST of the lines is the engine's estimate (ProjectDB 89).</summary>
    public sealed class FinanceOrderService : BaseRepository, IFinanceOrderService
    {
        public const string NotFound = "Order not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceService _finance;

        public FinanceOrderService(DbHelper db, IFinanceVoucherService vouchers, IFinanceGstService gst, IFinanceService finance) : base(db)
        {
            _vouchers = vouchers;
            _gst = gst;
            _finance = finance;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91)
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Save again for the next one."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        public Task<ApiResponse<VoucherNewDto>> NewOrder(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, OrderRules.PurchaseOrder, date);

        public Task<ApiResponse<OrderPageDto>> List(int companyId, int locationId, OrderListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<OrderPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new OrderListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_Order_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", OrderRules.PurchaseOrder), In("@Chip", q.Chip > 4 ? 0 : q.Chip),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Today", Today()),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var counts = ds.Tables[0].Rows.Count == 0 ? new OrderCountsDto() : new OrderCountsDto
            {
                OpenCount = Int(ds.Tables[0].Rows[0]["OpenCount"]), ApprovalCount = Int(ds.Tables[0].Rows[0]["ApprovalCount"]),
                OverdueCount = Int(ds.Tables[0].Rows[0]["OverdueCount"]), ClosedCount = Int(ds.Tables[0].Rows[0]["ClosedCount"]),
                AllCount = Int(ds.Tables[0].Rows[0]["AllCount"]),
            };
            var rows = ds.Tables[1].ToList<OrderRowDto>();
            return ApiResponse<OrderPageDto>.Ok(new OrderPageDto { Counts = counts, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() });
        });

        private static int Int(object v) => v == DBNull.Value ? 0 : Convert.ToInt32(v);

        private async Task<OrderDto?> Read(int companyId, int voucherId, int userId)
        {
            var ds = await GetDataSetAsync("fin.sp_Order_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId), In("@UserId", userId) });
            var o = ds.Tables[0].ToList<OrderDto>().FirstOrDefault();
            if (o == null || o.VoucherTypeId != OrderRules.PurchaseOrder) return null;
            o.Items = ds.Tables[1].ToList<OrderItemDto>();
            return o;
        }

        public Task<ApiResponse<OrderDto>> Get(int companyId, int locationId, int userId, bool isOwner, int voucherId) => Guard(async () =>
        {
            var o = await Read(companyId, voucherId, userId);
            if (o == null || o.LocationId != locationId) return ApiResponse<OrderDto>.Fail(NotFound);
            o.CanApprove = o.State == OrderRules.StateWaiting && (o.CanApprove || isOwner);
            return ApiResponse<OrderDto>.Ok(o);
        });

        public Task<ApiResponse<OrderSavedDto>> Save(int companyId, int locationId, int userId, string? ip, OrderDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<OrderSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<OrderSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<OrderSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = OrderRules.PurchaseOrder;
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId, userId);
                if (old == null || old.LocationId != locationId) return ApiResponse<OrderSavedDto>.Fail(NotFound);
            }
            if (OrderRules.Prepare(dto) is { } problem) return ApiResponse<OrderSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            // the GST estimate: inward, from the supplier to this branch
            var gst = await _gst.Preview(companyId, new GstPreviewDto
            {
                LocationId = locationId, PartyLedgerId = dto.PartyLedgerId, Date = date, Side = GstEngine.Inward, Lines = OrderRules.GstLines(dto),
            });
            if (!gst.Success) return ApiResponse<OrderSavedDto>.Fail(gst.Message ?? "The GST could not be worked out.");
            OrderRules.ApplyGst(dto, gst.Data);

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", OrderRules.PurchaseOrder), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<OrderSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var dt = await GetDataTableAsync("fin.sp_Order_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@VoucherTypeId", OrderRules.PurchaseOrder), In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period),
                In("@Template", template), In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference),
                In("@Narration", dto.Narration), In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo),
                In("@DueDate", dto.DueDate?.Date), In("@GodownId", dto.GodownId is > 0 ? dto.GodownId : null), In("@CreditDays", dto.CreditDays),
                In("@Items", OrderRules.ItemsJson(dto.Items)), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<OrderSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<OrderSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<OrderSavedDto>.Ok(new OrderSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(), Status = Convert.ToByte(r["Status"]),
            }, r["Message"]?.ToString() ?? "");
        });

        private static ApiResponse<int> Answer(DataTable dt, int id, string failed)
        {
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail(failed);
            var r = dt.Rows[0];
            return Convert.ToInt32(r["Success"]) == 1 ? ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "") : ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
        }

        public Task<ApiResponse<int>> Approve(int companyId, int locationId, int userId, bool isOwner, string? ip, int voucherId, bool approve, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            if (!approve && OrderRules.Reason(dto?.Reason, "Type why the order is sent back.") is { } bad) return ApiResponse<int>.Fail(bad);
            var dt = await GetDataTableAsync("fin.sp_Order_Approve", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto?.Version),
                In("@Approve", approve), In("@Reason", approve ? null : dto!.Reason!.Trim()), In("@UserId", userId), In("@IsOwner", isOwner), In("@Ip", ip),
            });
            return Answer(dt, voucherId, "Could not save. Please try again");
        });

        public Task<ApiResponse<int>> ShortClose(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the pending quantity will not come.") is { } bad) return ApiResponse<int>.Fail(bad);
            var dt = await GetDataTableAsync("fin.sp_Order_ShortClose", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            return Answer(dt, voucherId, "Could not close. Please try again");
        });

        public Task<ApiResponse<int>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            var o = await Read(companyId, voucherId, userId);
            if (o == null || o.LocationId != locationId) return ApiResponse<int>.Fail(NotFound);
            if (OrderRules.Reason(dto?.Reason, "Type why the order is cancelled.") is { } bad) return ApiResponse<int>.Fail(bad);
            // goods already came against it: they stay; close what is pending instead
            if (o.Items.Any(i => i.Received > 0))
                return ApiResponse<int>.Fail($"Goods were already received against {o.VoucherNo}. Short-close it instead.");
            var dt = await GetDataTableAsync("fin.sp_Voucher_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            return Answer(dt, voucherId, "Could not cancel. Please try again");
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var o = await Read(companyId, voucherId, 0);
            if (o == null || o.LocationId != locationId) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });

        public Task<ApiResponse<List<OrderPendingLineDto>>> PendingLines(int companyId, int locationId, int? partyLedgerId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<OrderPendingLineDto>>.Fail(FinanceVoucherService.NoBranch);
            return ApiResponse<List<OrderPendingLineDto>>.Ok(await GetListAsync<OrderPendingLineDto>("fin.sp_Order_PendingLines", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId is > 0 ? partyLedgerId : null),
            }));
        });
    }
}
