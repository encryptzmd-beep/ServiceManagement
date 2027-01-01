using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Project Material (page 49), of the caller's branch.</summary>
    public interface IFinanceProjectMaterialService
    {
        /// <summary>The next number of an issue, or of a return.</summary>
        Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, bool back, DateTime? date);
        Task<ApiResponse<ProjectMaterialPageDto>> List(int companyId, int locationId, ProjectMaterialListQueryDto q, bool showValue);
        /// <summary>What can be issued out of a godown on a date.</summary>
        Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue);
        /// <summary>The projects of the branch besides General, with their material so far.</summary>
        Task<ApiResponse<List<ProjectMaterialProjectDto>>> Projects(int companyId, int locationId, bool showValue);
        /// <summary>What can still come back from a project.</summary>
        Task<ApiResponse<List<ProjectMaterialOpenDto>>> Open(int companyId, int locationId, int finProjectId, bool showValue);
        /// <summary>What the projects used in a period, by project and item.</summary>
        Task<ApiResponse<ProjectMaterialReportDto>> Report(int companyId, int locationId, DateTime? from, DateTime? to, int? finProjectId, bool showValue);
        Task<ApiResponse<ProjectMaterialDto>> Get(int companyId, int locationId, int voucherId, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Issue(int companyId, int locationId, int userId, string? ip, ProjectMaterialDto dto);
        Task<ApiResponse<GodownTransferSavedDto>> TakeBack(int companyId, int locationId, int userId, string? ip, ProjectMaterialDto dto);
        /// <summary>A return, or an issue nothing came back from.</summary>
        Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/117_Finance_Project_Material.sql); the stock through fin.sp_Stock_Write (ProjectDB 93). Nothing is posted.</summary>
    public sealed class FinanceProjectMaterialService : BaseRepository, IFinanceProjectMaterialService
    {
        public const string NotFound = "Project material not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;
        private readonly IFinanceGodownTransferService _godowns;

        public FinanceProjectMaterialService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing, IFinanceGodownTransferService godowns) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
            _costing = costing;
            _godowns = godowns;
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

        public Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, bool back, DateTime? date) => Guard(async () =>
        {
            var type = back ? ProjectMaterialRules.Return : ProjectMaterialRules.Issue;
            var v = await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
            if (!v.Success || v.Data!.Series.Count > 0) return v;
            await _finance.EnsureDefaults(companyId, userId);                            // a branch gets the number series the first time
            return await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
        });

        public Task<ApiResponse<ProjectMaterialPageDto>> List(int companyId, int locationId, ProjectMaterialListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProjectMaterialPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new ProjectMaterialListQueryDto();
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_ProjectMaterial_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Kind", q.Kind is 1 or 2 ? q.Kind : null), In("@FinProjectId", q.ProjectId is > 0 ? q.ProjectId : null), In("@ItemId", q.ItemId is > 0 ? q.ItemId : null),
                In("@ShowCancelled", q.ShowCancelled), In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var rows = ds.Tables[0].ToList<ProjectMaterialRowDto>();
            var all = ds.Tables[1].Rows[0];
            var page = new ProjectMaterialPageDto
            {
                ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
                Vouchers = Convert.ToInt32(all["Vouchers"]), Value = showValue ? Convert.ToDecimal(all["Value"]) : null,
            };
            if (!showValue) foreach (var r in page.Rows) r.Value = null;
            return ApiResponse<ProjectMaterialPageDto>.Ok(page);
        });

        public Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue) => _godowns.Stock(companyId, locationId, q, showValue);

        public Task<ApiResponse<List<ProjectMaterialProjectDto>>> Projects(int companyId, int locationId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<ProjectMaterialProjectDto>>.Fail(FinanceVoucherService.NoBranch);
            var rows = await GetListAsync<ProjectMaterialProjectDto>("fin.sp_ProjectMaterial_Projects", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            if (!showValue) foreach (var r in rows) r.Value = null;
            return ApiResponse<List<ProjectMaterialProjectDto>>.Ok(rows);
        });

        public Task<ApiResponse<List<ProjectMaterialOpenDto>>> Open(int companyId, int locationId, int finProjectId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<ProjectMaterialOpenDto>>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var ds = await GetDataSetAsync("fin.sp_ProjectMaterial_Open", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@FinProjectId", finProjectId) });
            var rows = ds.Tables[0].ToList<ProjectMaterialOpenDto>();
            var serials = ds.Tables[1].ToList<ProjectMaterialSerialRow>().ToLookup(s => s.LineId, s => s.SerialNo ?? "");
            foreach (var r in rows)
            {
                r.Serials = serials[r.IssueLineId].ToList();
                if (!showValue) r.UnitCost = null;
            }
            return ApiResponse<List<ProjectMaterialOpenDto>>.Ok(rows);
        });

        public Task<ApiResponse<ProjectMaterialReportDto>> Report(int companyId, int locationId, DateTime? from, DateTime? to, int? finProjectId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProjectMaterialReportDto>.Fail(FinanceVoucherService.NoBranch);
            var (start, end, problem) = FinanceReportService.Period(from, to, Today());
            if (problem != null) return ApiResponse<ProjectMaterialReportDto>.Fail(problem);
            if (showValue) await Cost(companyId, locationId);
            var ds = await GetDataSetAsync("fin.sp_ProjectMaterial_Report", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", start), In("@To", end), In("@FinProjectId", finProjectId is > 0 ? finProjectId : null),
            });
            var r = new ProjectMaterialReportDto
            {
                From = start, To = end, ShowValue = showValue, Rows = ds.Tables[0].ToList<ProjectMaterialReportRowDto>(),
                Issues = Convert.ToInt32(ds.Tables[1].Rows[0]["Issues"]), Returns = Convert.ToInt32(ds.Tables[1].Rows[0]["Returns"]),
            };
            if (showValue) r.Updating = ds.Tables[2].ToList<StockPendingRow>().Select(p => p.Name).ToList();
            else foreach (var x in r.Rows) { x.IssuedValue = x.BackValue = null; x.NoCost = false; }
            return ApiResponse<ProjectMaterialReportDto>.Ok(r);
        });

        private async Task<ProjectMaterialDto?> Read(int companyId, int locationId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_ProjectMaterial_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId) });
            var d = ds.Tables[0].ToList<ProjectMaterialDto>().FirstOrDefault();
            if (d == null) return null;
            d.Lines = ds.Tables[1].ToList<ProjectMaterialLineDto>();
            var serials = ds.Tables[2].ToList<ProjectMaterialSerialRow>().ToLookup(s => s.LineId, s => s.SerialNo ?? "");
            foreach (var l in d.Lines) l.Serials = serials[l.LineId].ToList();
            d.Returns = ds.Tables[3].ToList<ProjectMaterialRefDto>();
            return d;
        }

        public Task<ApiResponse<ProjectMaterialDto>> Get(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProjectMaterialDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var d = await Read(companyId, locationId, voucherId);
            if (d == null) return ApiResponse<ProjectMaterialDto>.Fail(NotFound);
            d.ShowValue = showValue;
            if (!showValue) ProjectMaterialRules.HideCosts(d);
            return ApiResponse<ProjectMaterialDto>.Ok(d);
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

        private async Task<string?> Refused(int companyId, int locationId, ProjectMaterialDto? dto, bool back)
        {
            if (dto == null) return "Nothing to save.";
            if (locationId <= 0) return FinanceVoucherService.NoBranch;
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return FinanceVoucherService.NotOn;
            return ProjectMaterialRules.Prepare(dto, back, Today());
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

        public Task<ApiResponse<GodownTransferSavedDto>> Issue(int companyId, int locationId, int userId, string? ip, ProjectMaterialDto dto) => Guard(async () =>
        {
            if (await Refused(companyId, locationId, dto, false) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            var (series, template, period) = dto.VoucherId > 0 ? (dto.SeriesId, "{N}", "ALL") : await Number(companyId, locationId, userId, ProjectMaterialRules.Issue, dto.SeriesId, dto.VoucherDate!.Value);
            var saved = Saved(await GetDataTableAsync("fin.sp_ProjectMaterial_Issue", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Math.Max(0, dto.VoucherId)), In("@Version", dto.Version), In("@VoucherDate", dto.VoucherDate),
                In("@FinProjectId", dto.FinProjectId), In("@GodownId", dto.GodownId), In("@HandledBy", dto.HandledBy), In("@Note", dto.Note), In("@Lines", ProjectMaterialRules.IssueJson(dto.Lines)),
                In("@SeriesId", series), In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            }));
            if (!saved.Success) return saved;
            await Cost(companyId, locationId);
            if (await Read(companyId, locationId, saved.Data!.VoucherId) is { Updating: 0 } now) saved.Data.Warnings.AddRange(ProjectMaterialRules.IssueWarnings(now));
            return saved;
        });

        public Task<ApiResponse<GodownTransferSavedDto>> TakeBack(int companyId, int locationId, int userId, string? ip, ProjectMaterialDto dto) => Guard(async () =>
        {
            if (await Refused(companyId, locationId, dto, true) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            await Cost(companyId, locationId);                                           // the goods come back at what they went out at
            var (series, template, period) = await Number(companyId, locationId, userId, ProjectMaterialRules.Return, dto.SeriesId, dto.VoucherDate!.Value);
            return Saved(await GetDataTableAsync("fin.sp_ProjectMaterial_Return", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherDate", dto.VoucherDate), In("@FinProjectId", dto.FinProjectId), In("@GodownId", dto.GodownId),
                In("@HandledBy", dto.HandledBy), In("@Note", dto.Note), In("@Lines", ProjectMaterialRules.ReturnJson(dto.Lines)),
                In("@SeriesId", series), In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why it is cancelled.") is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            return Saved(await GetDataTableAsync("fin.sp_ProjectMaterial_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version), In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            if (await Read(companyId, locationId, voucherId) == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });
    }
}
