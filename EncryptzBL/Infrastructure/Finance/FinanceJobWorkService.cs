using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Job Work (page 44), of the caller's branch.</summary>
    public interface IFinanceJobWorkService
    {
        /// <summary>The next number of a challan, or of a receipt.</summary>
        Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, bool receipt, DateTime? date);
        Task<ApiResponse<JobWorkPageDto>> List(int companyId, int locationId, JobWorkListQueryDto q, bool showValue);
        /// <summary>What was with the job workers at the end of a day.</summary>
        Task<ApiResponse<JobWorkPendingDto>> Pending(int companyId, int locationId, DateTime? asOn, int? workerId, bool showValue);
        /// <summary>What can be sent out of a godown on a date; with ToGodownId also what the job worker already has.</summary>
        Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue);
        /// <summary>A challan with its receipts; the id of a receipt gives its challan.</summary>
        Task<ApiResponse<JobWorkDto>> Get(int companyId, int locationId, int voucherId, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Send(int companyId, int locationId, int userId, string? ip, JobWorkDto dto);
        Task<ApiResponse<GodownTransferSavedDto>> Receive(int companyId, int locationId, int userId, string? ip, int outVoucherId, JobWorkReceiveDto dto, bool showValue);
        /// <summary>A challan nothing was received against, or a receipt.</summary>
        Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId, bool showValue);
    }

    /// <summary>On the company database (ProjectDB/112_Finance_Job_Work.sql); the stock through fin.sp_Stock_Write (ProjectDB 93). Nothing is posted.</summary>
    public sealed class FinanceJobWorkService : BaseRepository, IFinanceJobWorkService
    {
        public const string NotFound = "Job work not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;
        private readonly IFinanceGodownTransferService _godowns;
        private readonly IFinanceBomService _boms;

        public FinanceJobWorkService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing, IFinanceGodownTransferService godowns, IFinanceBomService boms) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
            _costing = costing;
            _godowns = godowns;
            _boms = boms;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number is 51000 or 51010 || ex.Number == StockRules.RefusalNumber) { return ApiResponse<T>.Fail(ex.Message); }   // books lock, stock refusal
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Try again for the next one."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        public Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, bool receipt, DateTime? date) => Guard(async () =>
        {
            var type = receipt ? JobWorkRules.In : JobWorkRules.Out;
            var v = await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
            if (!v.Success || v.Data!.Series.Count > 0) return v;
            await _finance.EnsureDefaults(companyId, userId);                            // a branch added later gets its number series the first time
            return await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
        });

        public Task<ApiResponse<JobWorkPageDto>> List(int companyId, int locationId, JobWorkListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<JobWorkPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new JobWorkListQueryDto();
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_JobWork_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Side", q.Side == 2 ? 2 : 1), In("@WorkerId", q.WorkerId is > 0 ? q.WorkerId : null), In("@State", q.State is 1 or 2 ? q.State : null),
                In("@ShowCancelled", q.ShowCancelled), In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var rows = ds.Tables[0].ToList<JobWorkRowDto>();
            var page = new JobWorkPageDto { ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList(), OpenChallans = Convert.ToInt32(ds.Tables[1].Rows[0]["OpenChallans"]) };
            if (!showValue) foreach (var r in page.Rows) r.Value = null;
            return ApiResponse<JobWorkPageDto>.Ok(page);
        });

        public Task<ApiResponse<JobWorkPendingDto>> Pending(int companyId, int locationId, DateTime? asOn, int? workerId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<JobWorkPendingDto>.Fail(FinanceVoucherService.NoBranch);
            var on = (asOn ?? Today()).Date;
            if (on.Year is < 2000 or > 2200) return ApiResponse<JobWorkPendingDto>.Fail("Enter the date.");
            if (showValue) await Cost(companyId, locationId);
            var rows = await GetListAsync<JobWorkPendingRowDto>("fin.sp_JobWork_Pending", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", on), In("@WorkerId", workerId is > 0 ? workerId : null),
            });
            if (!showValue) foreach (var r in rows) r.Value = null;
            return ApiResponse<JobWorkPendingDto>.Ok(new JobWorkPendingDto { ShowValue = showValue, AsOn = on, Rows = rows });
        });

        public Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue) => _godowns.Stock(companyId, locationId, q, showValue);

        private async Task<JobWorkDto?> Read(int companyId, int locationId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_JobWork_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId) });
            var j = ds.Tables[0].ToList<JobWorkDto>().FirstOrDefault();
            if (j == null) return null;
            j.Lines = ds.Tables[1].ToList<JobWorkLineDto>();
            var serials = ds.Tables[2].ToList<JobWorkSerialRow>().ToLookup(s => s.LineNum);
            foreach (var l in j.Lines.Where(l => l.TrackSerial))
            {
                l.Serials = serials[l.LineNum ?? 0].Select(s => s.SerialNo ?? "").ToList();
                l.OpenSerials = serials[l.LineNum ?? 0].Where(s => s.Side == 0).Select(s => s.SerialNo ?? "").ToList();
            }
            j.Receipts = ds.Tables[3].ToList<JobWorkReceiptDto>();
            var lines = ds.Tables[4].ToList<JobWorkReceiptLineDto>().ToLookup(l => l.VoucherId);
            var costs = ds.Tables[5].ToList<JobWorkCostDto>().ToLookup(c => c.VoucherId);
            foreach (var r in j.Receipts) { r.Lines = lines[r.VoucherId].ToList(); r.Costs = costs[r.VoucherId].ToList(); }
            return j;
        }

        public Task<ApiResponse<JobWorkDto>> Get(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<JobWorkDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var j = await Read(companyId, locationId, voucherId);
            if (j == null) return ApiResponse<JobWorkDto>.Fail(NotFound);
            j.ShowValue = showValue;
            if (!showValue) JobWorkRules.HideCosts(j);
            return ApiResponse<JobWorkDto>.Ok(j);
        });

        /// <summary>The series, and how a new number of it is written.</summary>
        private async Task<(int? SeriesId, string Template, string Period)> Number(int companyId, int locationId, int userId, int type, int? seriesId, DateTime on)
        {
            async Task<List<VoucherSeriesRow>> Series() => (await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", type), In("@UserId", userId),
            })).Tables[0].ToList<VoucherSeriesRow>();
            var all = await Series();
            if (all.Count == 0) { await _finance.EnsureDefaults(companyId, userId); all = await Series(); }
            var series = seriesId is > 0 ? all.FirstOrDefault(x => x.SeriesId == seriesId) : all.FirstOrDefault(x => x.IsUserDefault) ?? all.FirstOrDefault();
            return series == null ? (seriesId, "{N}", "ALL")                              // the procedure refuses a new number without a series
                : (series.SeriesId, FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, on), on), VoucherRules.PeriodKey(series.RestartOn, on));
        }

        private async Task<string?> NotOn(int companyId)
        {
            var s = await _finance.GetSettings(companyId);
            return !s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1" ? FinanceVoucherService.NotOn : null;
        }

        private static ApiResponse<GodownTransferSavedDto> Saved(DataTable dt)
        {
            if (dt.Rows.Count == 0) return ApiResponse<GodownTransferSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<GodownTransferSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<GodownTransferSavedDto>.Ok(new GodownTransferSavedDto
            {
                VoucherId = Convert.ToInt32(r["VoucherId"]), VoucherNo = r["VoucherNo"] as string, Warnings = StockRules.Warnings(r["Warnings"] as string),
            }, r["Message"]?.ToString() ?? "");
        }

        public Task<ApiResponse<GodownTransferSavedDto>> Send(int companyId, int locationId, int userId, string? ip, JobWorkDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (await NotOn(companyId) is { } off) return ApiResponse<GodownTransferSavedDto>.Fail(off);
            if (JobWorkRules.Prepare(dto, Today()) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            await Cost(companyId, locationId);                                           // the challan shows the cost of the day
            var (series, template, period) = dto.VoucherId > 0 ? (dto.SeriesId, "{N}", "ALL") : await Number(companyId, locationId, userId, JobWorkRules.Out, dto.SeriesId, dto.VoucherDate!.Value);
            var saved = Saved(await GetDataTableAsync("fin.sp_JobWork_Send", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Math.Max(0, dto.VoucherId)), In("@Version", dto.Version), In("@VoucherDate", dto.VoucherDate),
                In("@WorkerLedgerId", dto.WorkerLedgerId), In("@GodownId", dto.GodownId), In("@MakeItemId", dto.MakeItemId), In("@MakeQty", dto.MakeQty), In("@ReturnKind", dto.ReturnKind),
                In("@WorkText", dto.WorkText), In("@VehicleNo", dto.VehicleNo), In("@Transporter", dto.Transporter), In("@EwayBillNo", dto.EwayBillNo), In("@Note", dto.Note),
                In("@Lines", JobWorkRules.LinesJson(dto.Lines)), In("@SeriesId", series), In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            }));
            if (saved.Success && await Read(companyId, locationId, saved.Data!.VoucherId) is { } now)
            {
                var own = (await GetListAsync<BranchChoiceDto>("fin.sp_BranchTransfer_Branches", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) })).FirstOrDefault(b => b.LocationId == locationId);
                saved.Data.Warnings.AddRange(JobWorkRules.SendWarnings(now, own == null ? null : GstEngine.StateOf(own.Gstin, own.StateCode)));
            }
            return saved;
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Receive(int companyId, int locationId, int userId, string? ip, int outVoucherId, JobWorkReceiveDto dto, bool showValue) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (await NotOn(companyId) is { } off) return ApiResponse<GodownTransferSavedDto>.Fail(off);
            if (!showValue && dto.BomItemId is > 0) JobWorkRules.TakeCosts(dto, (await _boms.OfItem(companyId, locationId, dto.BomItemId.Value, dto.VoucherDate, true)).Data);
            if (JobWorkRules.PrepareReceive(dto, Today()) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            await Cost(companyId, locationId);
            var (series, template, period) = await Number(companyId, locationId, userId, JobWorkRules.In, dto.SeriesId, dto.VoucherDate!.Value);
            return Saved(await GetDataTableAsync("fin.sp_JobWork_Receive", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@OutVoucherId", outVoucherId), In("@Version", dto.Version), In("@VoucherDate", dto.VoucherDate), In("@GodownId", dto.GodownId),
                In("@WorkerDocNo", dto.WorkerDocNo), In("@HandledBy", dto.HandledBy), In("@Note", dto.Note), In("@Made", StockJournalRules.LinesJson(dto.Made)), In("@Material", JobWorkRules.MaterialJson(dto.Material)),
                In("@Costs", JobWorkRules.CostsJson(dto.Costs)), In("@SeriesId", series), In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why it is cancelled.") is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            return Saved(await GetDataTableAsync("fin.sp_JobWork_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version), In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (await Read(companyId, locationId, voucherId) == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            var all = await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            if (!showValue) all.ForEach(StockJournalRules.HideCosts);
            return ApiResponse<List<VoucherAuditDto>>.Ok(all);
        });
    }
}
