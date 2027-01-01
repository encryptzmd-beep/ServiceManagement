using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>
    /// Duplicate to dates and recurring schedules (page 21). Every run is a batch (fin.VoucherBatch); its vouchers are
    /// saved one by one by fin.sp_Voucher_Save with the batch, and Undo cancels them all at once. Nothing posts by itself
    /// unless a schedule is "Post automatically" and the platform turned the night run on.
    /// canCreate(type): the caller may Create vouchers of that type (its own menu right).
    /// </summary>
    public interface IFinanceRecurringService
    {
        Task<ApiResponse<DuplicatePreviewDto>> DuplicatePreview(int companyId, int locationId, int userId, DuplicateRequestDto r, Func<int, bool> canCreate);
        Task<ApiResponse<BatchResultDto>> Duplicate(int companyId, int locationId, int userId, string? ip, DuplicateRequestDto r, Func<int, bool> canCreate);
        Task<ApiResponse<RecurringPageDto>> Schedules(int companyId, int locationId);
        Task<ApiResponse<RecurringScheduleDto>> Schedule(int companyId, int locationId, int scheduleId);
        /// <summary>A new schedule's form, from a saved voucher.</summary>
        Task<ApiResponse<RecurringScheduleDto>> NewSchedule(int companyId, int locationId, int voucherId);
        Task<ApiResponse<int>> SaveSchedule(int companyId, int locationId, int userId, RecurringScheduleDto dto, Func<int, bool> canCreate);
        Task<ApiResponse<int>> SetActive(int companyId, int locationId, int userId, int scheduleId, bool active);
        Task<ApiResponse<BatchResultDto>> Post(int companyId, int locationId, int userId, string? ip, int scheduleId, RecurringPostDto dto, Func<int, bool> canCreate);
        Task<ApiResponse<List<VoucherBatchDto>>> Batches(int companyId, int locationId);
        Task<ApiResponse<int>> Undo(int companyId, int locationId, int userId, string? ip, int batchId, BatchUndoDto dto);
        /// <summary>The night run: every branch's "Post automatically" schedules due today or before. Returns the vouchers made.</summary>
        Task<int> PostAutoDue(int companyId, DateTime today);
    }

    public sealed class FinanceRecurringService : BaseRepository, IFinanceRecurringService
    {
        public const string NoRight = "You do not have Create on this voucher type. Ask the owner to tick it in Users & Roles.";
        public const string NotFoundSchedule = "Schedule not found in this branch.";
        private readonly IFinanceVoucherService _vouchers;

        public FinanceRecurringService(DbHelper db, IFinanceVoucherService vouchers) : base(db) { _vouchers = vouchers; _gate = new ApprovalGate(db); }
        private readonly ApprovalGate _gate;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208 || ex.Number == 207) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91)
        }

        private sealed class SeriesInfo
        {
            public List<VoucherSeriesRow> Series { get; init; } = new();
            public List<SeriesCounterRow> Counters { get; init; } = new();
            public DateTime? BooksStart { get; init; }
        }

        private async Task<SeriesInfo> Info(int companyId, int locationId, int userId, int type)
        {
            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", type), In("@UserId", userId),
            });
            var info = ds.Tables[2].Rows[0];
            return new SeriesInfo
            {
                Series = ds.Tables[0].ToList<VoucherSeriesRow>(),
                Counters = ds.Tables[1].ToList<SeriesCounterRow>(),
                BooksStart = info["BooksStart"] == DBNull.Value ? null : Convert.ToDateTime(info["BooksStart"]),
            };
        }

        /// <summary>The numbers the copies will likely get, in date order (each period counts on from its counter).</summary>
        private async Task Number(int companyId, List<DuplicateRowDto> rows, VoucherSeriesRow s, List<SeriesCounterRow> counters)
        {
            // numbers typed by hand are passed over, as the save does; those met are remembered and the rows numbered again
            var used = new HashSet<string>();
            for (var round = 0; round < 50; round++)
            {
                var last = new Dictionary<string, int>();
                foreach (var r in rows.Where(x => x.Ok))
                {
                    var key = VoucherRules.PeriodKey(s.RestartOn, r.Date);
                    if (!last.TryGetValue(key, out var n)) n = VoucherRules.LastNo(s, counters, r.Date);
                    do r.Number = FinanceRules.FormatNumber(VoucherRules.FormatOf(s, r.Date), ++n, r.Date); while (used.Contains(r.Number));
                    last[key] = n;
                }
                var met = await _vouchers.Taken(companyId, rows.Where(x => x.Ok).Select(x => (s.SeriesId, x.Number!)));
                if (met.Count == 0) return;
                used.UnionWith(met.Select(m => m.No));
            }
        }

        private static string? DupNarration(VoucherDto v, DateTime d, bool addMonth)
        {
            if (!addMonth) return v.Narration;
            var n = (v.Narration ?? "").Trim();
            var m = RecurringRules.MonthName(d);
            var s = n.Length == 0 ? m : $"{n} - {m}";
            return s.Length > 500 ? s[..500] : s;
        }

        private async Task<(VoucherDto? v, SeriesInfo? info, VoucherSeriesRow? series, List<DuplicateRowDto> rows, string? problem)> Plan(
            int companyId, int locationId, int userId, DuplicateRequestDto r, Func<int, bool> canCreate)
        {
            var rows = new List<DuplicateRowDto>();
            if (r == null || r.VoucherId <= 0) return (null, null, null, rows, "Choose the voucher to copy.");
            if (locationId <= 0) return (null, null, null, rows, FinanceVoucherService.NoBranch);
            var got = await _vouchers.GetAny(companyId, locationId, r.VoucherId);
            if (!got.Success) return (null, null, null, rows, got.Message);
            var v = got.Data!;
            if (!RecurringRules.CanRecur(v.VoucherTypeId)) return (v, null, null, rows, "Only Journal, Contra, Receipt, Payment, Credit Note and Debit Note can be copied.");
            if (v.Status == VoucherRules.StatusCancelled) return (v, null, null, rows, "A cancelled voucher cannot be copied.");
            if (!canCreate(v.VoucherTypeId)) return (v, null, null, rows, NoRight);
            var (dates, bad) = RecurringRules.DuplicateDates(r);
            if (bad != null) return (v, null, null, rows, bad);
            var info = await Info(companyId, locationId, userId, v.VoucherTypeId);
            var series = info.Series.FirstOrDefault(s => s.SeriesId == v.SeriesId) ?? info.Series.FirstOrDefault(s => s.IsDefault) ?? info.Series.FirstOrDefault();
            if (series == null) return (v, info, null, rows, "No number series of this type at this branch. Add one in Finance Settings › Numbering.");
            if (series.Method == 3) return (v, info, series, rows, $"Series {series.Name} is numbered by hand: copies need a series that numbers automatically.");
            var today = Today();
            foreach (var d in dates)
            {
                var p = RecurringRules.DateProblem(d, info.BooksStart, today);
                rows.Add(new DuplicateRowDto { Date = d, Ok = p == null, Problem = p, Narration = DupNarration(v, d, r.AddMonth) });
            }
            await Number(companyId, rows, series, info.Counters);
            return (v, info, series, rows, null);
        }

        public Task<ApiResponse<DuplicatePreviewDto>> DuplicatePreview(int companyId, int locationId, int userId, DuplicateRequestDto r, Func<int, bool> canCreate) => Guard(async () =>
        {
            var (v, _, _, rows, problem) = await Plan(companyId, locationId, userId, r, canCreate);
            if (problem != null) return ApiResponse<DuplicatePreviewDto>.Fail(problem);
            var ok = rows.Count(x => x.Ok);
            return ApiResponse<DuplicatePreviewDto>.Ok(new DuplicatePreviewDto
            {
                VoucherId = v!.VoucherId, VoucherTypeId = v.VoucherTypeId, VoucherNo = v.VoucherNo, VoucherTypeName = v.VoucherTypeName, Amount = v.Amount,
                LinesText = RecurringRules.LinesText(v),
                BillWise = v.Lines.Where(l => l.IsBillWise == true).Select(l => l.LedgerName ?? "").Distinct().ToList(),
                Rows = rows, Count = ok, Total = v.Amount * ok,
            });
        });

        private async Task<int> StartBatch(int companyId, int locationId, int source, int? sourceVoucherId, int? scheduleId, int? userId)
        {
            var dt = await GetDataTableAsync("fin.sp_VoucherBatch_Start", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Source", source), In("@SourceVoucherId", sourceVoucherId),
                In("@ScheduleId", scheduleId), In("@UserId", userId),
            });
            return Convert.ToInt32(dt.Rows[0]["BatchId"]);
        }

        private async Task<(bool ok, string message, int cancelled)> UndoBatch(int companyId, int locationId, int userId, string? ip, int batchId, string reason)
        {
            var dt = await GetDataTableAsync("fin.sp_VoucherBatch_Undo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@BatchId", batchId), In("@Reason", reason), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return (false, "Could not undo. Please try again", 0);
            var row = dt.Rows[0];
            var ok = Convert.ToInt32(row["Success"]) == 1;
            // the copies that wait for approval go with it
            var waiting = ok ? await _gate.WithdrawBatch(companyId, batchId, $"{RecurringRules.BatchNo(batchId)} undone: {reason}", userId) : 0;
            return (ok, (row["Message"]?.ToString() ?? "") + (waiting > 0 ? $" {waiting} waiting for approval withdrawn." : ""), Convert.ToInt32(row["Cancelled"]));
        }

        /// <summary>Saves the copies in one batch; when one is refused, the ones made are undone and nothing is kept.</summary>
        private async Task<ApiResponse<BatchResultDto>> SaveCopies(int companyId, int locationId, int userId, string? ip, int batchId,
            IEnumerable<(DateTime date, VoucherDto copy)> copies)
        {
            var result = new BatchResultDto { BatchId = batchId, BatchNo = RecurringRules.BatchNo(batchId) };
            foreach (var (date, copy) in copies)
            {
                var saved = await _vouchers.SaveInBatch(companyId, locationId, userId, ip, copy, batchId);
                if (!saved.Success)
                {
                    await UndoBatch(companyId, locationId, userId, ip, batchId, $"Stopped: the copy for {date:dd-MM-yyyy} was refused");
                    var kept = result.Count == 0 ? "Nothing was saved." : $"The {result.Count} made before it are cancelled ({result.BatchNo} undone).";
                    return ApiResponse<BatchResultDto>.Fail($"The copy for {date:dd-MM-yyyy}: {saved.Message} {kept}");
                }
                if (saved.Data!.ApprovalId is > 0) { result.Waiting++; continue; }
                result.Count++;
                result.Total += copy.Amount;
                result.VoucherNos.Add(saved.Data!.VoucherNo ?? "");
            }
            return ApiResponse<BatchResultDto>.Ok(result);
        }

        /// <summary>"2 vouchers made (PV/0005, PV/0006), 1 waiting for approval".</summary>
        private static string Made(BatchResultDto r, string what) => string.Join(", ", new[]
        {
            r.Count > 0 || r.Waiting == 0 ? $"{r.Count} {(r.Count == 1 ? "voucher" : "vouchers")} {what} ({string.Join(", ", r.VoucherNos)})" : "",
            r.Waiting > 0 ? $"{r.Waiting} waiting for approval" : "",
        }.Where(x => x != ""));

        public Task<ApiResponse<BatchResultDto>> Duplicate(int companyId, int locationId, int userId, string? ip, DuplicateRequestDto r, Func<int, bool> canCreate) => Guard(async () =>
        {
            var (v, _, series, rows, problem) = await Plan(companyId, locationId, userId, r, canCreate);
            if (problem != null) return ApiResponse<BatchResultDto>.Fail(problem);
            var ok = rows.Where(x => x.Ok).ToList();
            if (ok.Count == 0) return ApiResponse<BatchResultDto>.Fail("No date can take a copy: " + rows[0].Problem + ".");
            var batchId = await StartBatch(companyId, locationId, RecurringRules.SourceDuplicate, v!.VoucherId, null, userId);
            var res = await SaveCopies(companyId, locationId, userId, ip, batchId,
                ok.Select(x => (x.Date, RecurringRules.Copy(v, x.Date, series!.SeriesId, x.Narration))));
            if (!res.Success) return res;
            res.Data!.Skipped = rows.Count - ok.Count;
            var msg = $"{res.Data.BatchNo}: {Made(res.Data, "made")}" + (res.Data.Skipped > 0 ? $", {res.Data.Skipped} skipped." : ".");
            return ApiResponse<BatchResultDto>.Ok(res.Data, msg);
        });

        private async Task<List<RecurringScheduleDto>> ReadSchedules(int companyId, int? locationId, int? scheduleId, DateTime? autoDueOn)
        {
            var list = await GetListAsync<RecurringScheduleDto>("fin.sp_Recurring_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ScheduleId", scheduleId), In("@AutoDueOn", autoDueOn?.Date),
            });
            var today = Today();
            foreach (var s in list) Fill(s, today);
            return list;
        }

        private static void Fill(RecurringScheduleDto s, DateTime today)
        {
            if (s.StartDate == null) return;
            s.DueDates = s.IsActive ? RecurringRules.DueDates(s.Frequency, s.DayOfMonth, s.StartDate.Value, s.EndDate, s.MaxRuns, s.RunsDone, s.NextDate, today) : new();
            s.Upcoming = s.NextDate == null ? new() : RecurringRules.Upcoming(s.Frequency, s.DayOfMonth, s.StartDate.Value, s.EndDate, s.MaxRuns, s.RunsDone, s.NextDate, 3);
        }

        public Task<ApiResponse<RecurringPageDto>> Schedules(int companyId, int locationId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<RecurringPageDto>.Fail(FinanceVoucherService.NoBranch);
            var list = await ReadSchedules(companyId, locationId, null, null);
            return ApiResponse<RecurringPageDto>.Ok(new RecurringPageDto { Schedules = list, DueCount = list.Count(s => s.DueDates.Count > 0), Today = Today() });
        });

        public Task<ApiResponse<RecurringScheduleDto>> Schedule(int companyId, int locationId, int scheduleId) => Guard(async () =>
        {
            var s = (await ReadSchedules(companyId, locationId, scheduleId, null)).FirstOrDefault();
            return s == null ? ApiResponse<RecurringScheduleDto>.Fail(NotFoundSchedule) : ApiResponse<RecurringScheduleDto>.Ok(s);
        });

        public Task<ApiResponse<RecurringScheduleDto>> NewSchedule(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<RecurringScheduleDto>.Fail(FinanceVoucherService.NoBranch);
            var got = await _vouchers.GetAny(companyId, locationId, voucherId);
            if (!got.Success) return ApiResponse<RecurringScheduleDto>.Fail(got.Message);
            var v = got.Data!;
            if (!RecurringRules.CanRecur(v.VoucherTypeId)) return ApiResponse<RecurringScheduleDto>.Fail("Only Journal, Contra, Receipt, Payment, Credit Note and Debit Note can recur.");
            var d = v.VoucherDate!.Value.Date;
            // the next month on the voucher's day
            var start = RecurringRules.OnDay(d.AddMonths(1).Year, d.AddMonths(1).Month, d.Day);
            var s = new RecurringScheduleDto
            {
                LocationId = locationId, VoucherId = v.VoucherId, VoucherNo = v.VoucherNo, VoucherTypeId = v.VoucherTypeId, VoucherTypeName = v.VoucherTypeName,
                VoucherAmount = v.Amount, SeriesId = v.SeriesId, SeriesName = v.SeriesName, Frequency = RecurringRules.Month, DayOfMonth = d.Day,
                StartDate = start, NarrationTemplate = v.Narration, IsActive = true,
                NextDate = RecurringRules.NextDate(RecurringRules.Month, d.Day, start, null, null, 0, null),
            };
            Fill(s, Today());
            return ApiResponse<RecurringScheduleDto>.Ok(s);
        });

        public Task<ApiResponse<int>> SaveSchedule(int companyId, int locationId, int userId, RecurringScheduleDto dto, Func<int, bool> canCreate) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            if (RecurringRules.ScheduleProblem(dto) is { } bad) return ApiResponse<int>.Fail(bad);
            var got = await _vouchers.GetAny(companyId, locationId, dto.VoucherId);
            if (!got.Success) return ApiResponse<int>.Fail(got.Message);
            if (!canCreate(got.Data!.VoucherTypeId)) return ApiResponse<int>.Fail(NoRight);

            DateTime? lastRun = null;
            var runs = 0;
            if (dto.ScheduleId > 0)
            {
                var old = (await ReadSchedules(companyId, locationId, dto.ScheduleId, null)).FirstOrDefault();
                if (old == null) return ApiResponse<int>.Fail(NotFoundSchedule);
                runs = old.RunsDone;
                // a schedule that ran goes on after what it posted: nothing before its next date (or its last copy) comes again
                if (runs > 0) lastRun = old.NextDate?.AddDays(-1) ?? old.LastVoucherDate ?? Today();
            }
            if (dto.MaxRuns.HasValue && dto.MaxRuns.Value < runs) return ApiResponse<int>.Fail($"It has run {runs} times already: the number of times cannot be less.");
            var next = RecurringRules.NextDate(dto.Frequency, dto.DayOfMonth, dto.StartDate!.Value, dto.EndDate, dto.MaxRuns, runs, lastRun);

            var dt = await GetDataTableAsync("fin.sp_Recurring_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ScheduleId", dto.ScheduleId), In("@Version", dto.Version),
                In("@Name", dto.Name), In("@VoucherId", dto.VoucherId), In("@SeriesId", dto.SeriesId), In("@Frequency", dto.Frequency),
                In("@DayOfMonth", dto.DayOfMonth), In("@StartDate", dto.StartDate), In("@EndDate", dto.EndDate), In("@MaxRuns", dto.MaxRuns),
                In("@NextDate", next), In("@AutoPost", dto.AutoPost), In("@NarrationTemplate", dto.NarrationTemplate), In("@AskAmount", dto.AskAmount),
                In("@UserId", userId),
            });
            var r = dt.Rows[0];
            return Convert.ToInt32(r["Success"]) == 1 ? ApiResponse<int>.Ok(Convert.ToInt32(r["Id"]), r["Message"]?.ToString() ?? "") : ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<int>> SetActive(int companyId, int locationId, int userId, int scheduleId, bool active) => Guard(async () =>
        {
            var dt = await GetDataTableAsync("fin.sp_Recurring_SetActive", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ScheduleId", scheduleId), In("@IsActive", active), In("@UserId", userId),
            });
            var r = dt.Rows[0];
            return Convert.ToInt32(r["Success"]) == 1 ? ApiResponse<int>.Ok(scheduleId, r["Message"]?.ToString() ?? "") : ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
        });

        private async Task<ApiResponse<BatchResultDto>> PostOne(int companyId, int locationId, int userId, string? ip, RecurringScheduleDto s, decimal? amount, int source)
        {
            if (!s.IsActive) return ApiResponse<BatchResultDto>.Fail($"{s.Name} is paused. Resume it first.");
            if (s.DueDates.Count == 0) return ApiResponse<BatchResultDto>.Fail($"{s.Name} is not due.");
            if (s.AskAmount && source != RecurringRules.SourceNightRun && amount is not > 0) return ApiResponse<BatchResultDto>.Fail($"{s.Name}: type the amount to post.");
            if (amount.HasValue && decimal.Round(amount.Value, 2) != amount.Value) return ApiResponse<BatchResultDto>.Fail("The amount has at most 2 decimals.");
            var got = await _vouchers.GetAny(companyId, locationId, s.VoucherId);
            if (!got.Success) return ApiResponse<BatchResultDto>.Fail(got.Message);
            var v = got.Data!;
            if (v.Status == VoucherRules.StatusCancelled) return ApiResponse<BatchResultDto>.Fail($"{s.Name} copies {v.VoucherNo}, which is cancelled. Choose another voucher.");
            var info = await Info(companyId, locationId, userId, v.VoucherTypeId);
            var today = Today();
            var dates = s.DueDates.Where(d => RecurringRules.DateProblem(d, info.BooksStart, today) == null).ToList();
            var skippedEarly = s.DueDates.Count - dates.Count;

            var batchId = await StartBatch(companyId, locationId, source, v.VoucherId, s.ScheduleId, source == RecurringRules.SourceNightRun ? null : userId);
            var res = await SaveCopies(companyId, locationId, userId, ip, batchId,
                dates.Select(d => (d, RecurringRules.Copy(v, d, s.SeriesId, RecurringRules.Narration(s.NarrationTemplate ?? v.Narration, d), amount))));
            if (!res.Success) return res;
            var last = s.DueDates.Last();
            var next = RecurringRules.NextDate(s.Frequency, s.DayOfMonth, s.StartDate!.Value, s.EndDate, s.MaxRuns, s.RunsDone + s.DueDates.Count, last);
            var made = await GetDataSetAsync("fin.sp_VoucherBatch_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@BatchId", batchId), In("@Take", 1),
            });
            var lastVoucher = made.Tables[1].ToList<BatchVoucherDto>().LastOrDefault();
            await ExecuteAsync("fin.sp_Recurring_Posted", new[]
            {
                In("@CompanyId", companyId), In("@ScheduleId", s.ScheduleId), In("@BatchId", batchId), In("@VoucherId", lastVoucher?.VoucherId),
                In("@Runs", s.DueDates.Count), In("@NextDate", next), In("@UserId", source == RecurringRules.SourceNightRun ? null : userId),
            });
            res.Data!.Skipped = skippedEarly;
            return ApiResponse<BatchResultDto>.Ok(res.Data,
                $"{s.Name}: {Made(res.Data, "posted")} in {res.Data.BatchNo}."
                + (skippedEarly > 0 ? $" {skippedEarly} before the books start skipped." : ""));
        }

        public Task<ApiResponse<BatchResultDto>> Post(int companyId, int locationId, int userId, string? ip, int scheduleId, RecurringPostDto dto, Func<int, bool> canCreate) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BatchResultDto>.Fail(FinanceVoucherService.NoBranch);
            var s = (await ReadSchedules(companyId, locationId, scheduleId, null)).FirstOrDefault();
            if (s == null) return ApiResponse<BatchResultDto>.Fail(NotFoundSchedule);
            if (!canCreate(s.VoucherTypeId)) return ApiResponse<BatchResultDto>.Fail(NoRight);
            return await PostOne(companyId, locationId, userId, ip, s, s.AskAmount ? dto?.Amount : null, RecurringRules.SourcePosted);
        });

        public Task<ApiResponse<List<VoucherBatchDto>>> Batches(int companyId, int locationId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<VoucherBatchDto>>.Fail(FinanceVoucherService.NoBranch);
            var ds = await GetDataSetAsync("fin.sp_VoucherBatch_List", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@Take", 100) });
            var list = ds.Tables[0].ToList<VoucherBatchDto>();
            var vs = ds.Tables[1].ToList<BatchVoucherDto>();
            var waiting = await _gate.WaitingInBatches(companyId, locationId);
            foreach (var b in list) { b.Vouchers = vs.Where(x => x.BatchId == b.BatchId).ToList(); b.Waiting = waiting.GetValueOrDefault(b.BatchId); }
            return ApiResponse<List<VoucherBatchDto>>.Ok(list);
        });

        public Task<ApiResponse<int>> Undo(int companyId, int locationId, int userId, string? ip, int batchId, BatchUndoDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            var reason = dto?.Reason?.Trim();
            if (string.IsNullOrEmpty(reason)) return ApiResponse<int>.Fail("Type why the batch is undone.");
            if (reason.Length > 180) return ApiResponse<int>.Fail("The reason is at most 180 characters.");
            var (ok, message, cancelled) = await UndoBatch(companyId, locationId, userId, ip, batchId, reason);
            return ok ? ApiResponse<int>.Ok(cancelled, message) : ApiResponse<int>.Fail(message);
        });

        public async Task<int> PostAutoDue(int companyId, DateTime today)
        {
            List<RecurringScheduleDto> due;
            try { due = await ReadSchedules(companyId, null, null, today); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return 0; }   // Finance not set up in this tenant
            var made = 0;
            foreach (var s in due)
            {
                var r = await PostOne(companyId, s.LocationId, s.CreatedBy, null, s, null, RecurringRules.SourceNightRun);
                if (r.Success) made += r.Data!.Count;
            }
            return made;
        }
    }
}
