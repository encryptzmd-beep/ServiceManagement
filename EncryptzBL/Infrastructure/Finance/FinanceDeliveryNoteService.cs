using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Delivery Note (voucher type 11): every DC is of the caller's branch. Nothing is posted; the stock goes out when
    /// Stock reduces on is Despatch (kept on the DC), else at the invoice made from it.</summary>
    public interface IFinanceDeliveryNoteService
    {
        Task<ApiResponse<DeliveryNoteNewDto>> NewNote(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<DeliveryNotePageDto>> List(int companyId, int locationId, DeliveryNoteListQueryDto q);
        Task<ApiResponse<DeliveryNoteDto>> Get(int companyId, int locationId, int voucherId);
        Task<ApiResponse<DeliveryNoteSavedDto>> Save(int companyId, int locationId, int userId, string? ip, DeliveryNoteDto dto);
        Task<ApiResponse<DeliveryNoteSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        /// <summary>The DC lines of a customer an invoice can pick (what is left besides invoice <paramref name="invoiceId"/>).</summary>
        Task<ApiResponse<List<DcOpenLineDto>>> OpenLines(int companyId, int locationId, int partyLedgerId, int invoiceId);
        /// <summary>The DCs of a customer not fully invoiced (besides DC <paramref name="voucherId"/>).</summary>
        Task<ApiResponse<DcPendingDto>> Pending(int companyId, int locationId, int partyLedgerId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/99_Finance_Delivery_Note.sql); the stock through fin.sp_Stock_Write (ProjectDB 93).</summary>
    public sealed class FinanceDeliveryNoteService : BaseRepository, IFinanceDeliveryNoteService
    {
        public const string NotFound = "Delivery note not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;

        public FinanceDeliveryNoteService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance) : base(db)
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
        private static int Int(object v) => v == DBNull.Value ? 0 : Convert.ToInt32(v);

        public async Task<ApiResponse<DeliveryNoteNewDto>> NewNote(int companyId, int locationId, int userId, DateTime? date)
        {
            var v = await _vouchers.NewVoucher(companyId, locationId, userId, DeliveryNoteRules.DeliveryNote, date);
            if (!v.Success || v.Data == null) return ApiResponse<DeliveryNoteNewDto>.Fail(v.Message);
            var s = await _finance.GetSettings(companyId);
            var x = v.Data;
            return ApiResponse<DeliveryNoteNewDto>.Ok(new DeliveryNoteNewDto
            {
                VoucherTypeId = x.VoucherTypeId, LocationId = x.LocationId, Series = x.Series, SeriesId = x.SeriesId, VoucherDate = x.VoucherDate,
                BooksStart = x.BooksStart, Narrations = x.Narrations,
                StockOut = s.Success && DeliveryNoteRules.StockOutOnDespatch(s.Data!.Values.GetValueOrDefault("Stock.ReduceOn")),
            });
        }

        public Task<ApiResponse<DeliveryNotePageDto>> List(int companyId, int locationId, DeliveryNoteListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<DeliveryNotePageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new DeliveryNoteListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_DeliveryNote_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Chip", q.Chip > 3 ? 0 : q.Chip), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var counts = c == null ? new DeliveryNoteCountsDto() : new DeliveryNoteCountsDto
            {
                NotInvoicedCount = Int(c["NotInvoicedCount"]), PartCount = Int(c["PartCount"]), InvoicedCount = Int(c["InvoicedCount"]), AllCount = Int(c["AllCount"]),
            };
            var rows = ds.Tables[1].ToList<DeliveryNoteRowDto>();
            return ApiResponse<DeliveryNotePageDto>.Ok(new DeliveryNotePageDto { Counts = counts, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() });
        });

        private async Task<DeliveryNoteDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_DeliveryNote_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var d = ds.Tables[0].ToList<DeliveryNoteDto>().FirstOrDefault();
            if (d == null || d.VoucherTypeId != DeliveryNoteRules.DeliveryNote) return null;
            d.Items = ds.Tables[1].ToList<DeliveryNoteItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in d.Items) i.Serials = serials[i.LineNum].ToList();
            d.Invoices = ds.Tables[3].ToList<DeliveryNoteInvoiceDto>();
            return d;
        }

        public Task<ApiResponse<DeliveryNoteDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var d = await Read(companyId, voucherId);
            return d == null || d.LocationId != locationId ? ApiResponse<DeliveryNoteDto>.Fail(NotFound) : ApiResponse<DeliveryNoteDto>.Ok(d);
        });

        public Task<ApiResponse<DeliveryNoteSavedDto>> Save(int companyId, int locationId, int userId, string? ip, DeliveryNoteDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<DeliveryNoteSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<DeliveryNoteSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<DeliveryNoteSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = DeliveryNoteRules.DeliveryNote;
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<DeliveryNoteSavedDto>.Fail(NotFound);
            }
            if (DeliveryNoteRules.Prepare(dto, Today()) is { } problem) return ApiResponse<DeliveryNoteSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", DeliveryNoteRules.DeliveryNote), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<DeliveryNoteSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var dt = await GetDataTableAsync("fin.sp_DeliveryNote_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@TransportRef", dto.TransportRef),
                In("@Narration", dto.Narration), In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@GodownId", dto.GodownId), In("@SalesmanId", dto.SalesmanId), In("@ShipToAddressId", dto.ShipToAddressId),
                In("@Items", DeliveryNoteRules.ItemsJson(dto.Items)), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<DeliveryNoteSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<DeliveryNoteSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<DeliveryNoteSavedDto>.Ok(new DeliveryNoteSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(), StockOut = r["StockOut"] != DBNull.Value && Convert.ToBoolean(r["StockOut"]),
                Warnings = GrvRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString()),
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<DeliveryNoteSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<DeliveryNoteSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the delivery note is cancelled.") is { } bad) return ApiResponse<DeliveryNoteSavedDto>.Fail(bad);
            var dt = await GetDataTableAsync("fin.sp_DeliveryNote_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<DeliveryNoteSavedDto>.Fail("Could not cancel. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<DeliveryNoteSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<DeliveryNoteSavedDto>.Ok(new DeliveryNoteSavedDto
            {
                VoucherId = voucherId, Warnings = GrvRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString()),
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var d = await Read(companyId, voucherId);
            if (d == null || d.LocationId != locationId) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });

        public Task<ApiResponse<List<DcOpenLineDto>>> OpenLines(int companyId, int locationId, int partyLedgerId, int invoiceId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<DcOpenLineDto>>.Fail(FinanceVoucherService.NoBranch);
            if (partyLedgerId <= 0) return ApiResponse<List<DcOpenLineDto>>.Ok(new());
            var ds = await GetDataSetAsync("fin.sp_DeliveryNote_Open", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId), In("@VoucherId", Math.Max(0, invoiceId)),
            });
            var lines = ds.Tables[0].ToList<DcOpenLineDto>();
            var serials = ds.Tables[1].ToList<DcSerialRow>().ToLookup(s => s.VoucherItemId, s => s.SerialNo ?? "");
            foreach (var l in lines) l.Serials = serials[l.VoucherItemId].ToList();
            return ApiResponse<List<DcOpenLineDto>>.Ok(lines);
        });

        public Task<ApiResponse<DcPendingDto>> Pending(int companyId, int locationId, int partyLedgerId, int voucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<DcPendingDto>.Fail(FinanceVoucherService.NoBranch);
            var row = (await GetListAsync<DcPendingRow>("fin.sp_DeliveryNote_Pending", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId), In("@VoucherId", Math.Max(0, voucherId)),
            })).FirstOrDefault();
            return ApiResponse<DcPendingDto>.Ok(new DcPendingDto { Count = row?.Count ?? 0, Value = row?.Value ?? 0 });
        });
    }
}
