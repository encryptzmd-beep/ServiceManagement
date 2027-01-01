using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>
    /// Finance › Masters › HSN / SAC. A tenant uses the standard list (read live from the main database, so
    /// every platform change shows at once) or its own list (a copy in the company database, ProjectDB 85,
    /// which it edits; standard changes after the copy are offered to take or ignore).
    /// </summary>
    public interface IFinanceHsnService
    {
        Task<ApiResponse<HsnModeDto>> Mode(int companyId);
        /// <summary>Owner only (the controller checks). Own: copies the standard list the first time.</summary>
        Task<ApiResponse<HsnModeDto>> SetMode(int companyId, int userId, string? ip, string? mode);
        Task<ApiResponse<HsnListDto>> List(int companyId, HsnListQuery query);
        Task<ApiResponse<HsnDetailDto>> Get(int companyId, string code);
        Task<ApiResponse<int>> Save(int companyId, int userId, HsnSaveDto dto);
        Task<ApiResponse<int>> AddRate(int companyId, int userId, HsnRateAddDto dto);
        Task<ApiResponse<HsnImportResultDto>> Import(int companyId, int userId, HsnImportDto dto);
        Task<ApiResponse<List<HsnStdChangeDto>>> StandardChanges(int companyId);
        Task<ApiResponse<int>> Decide(int companyId, int userId, HsnDecideDto dto);
        /// <summary>The codes asked, from the list the tenant uses (standard or own), with the rates on the date. Codes not in the list are left out.</summary>
        Task<Dictionary<string, HsnListRowDto>> RatesFor(int companyId, IEnumerable<string> codes, DateTime? asOn = null);
        /// <summary>The rate rows of the codes valid on the date, from the list the tenant uses (for the GST engine).</summary>
        Task<Dictionary<string, List<HsnRateDto>>> RatesOn(int companyId, IEnumerable<string> codes, DateTime asOn);
    }

    public sealed class FinanceHsnService : BaseRepository, IFinanceHsnService
    {
        /// <summary>The most standard changes shown at once (oldest first); the rest come after these are decided.</summary>
        public const int MaxChanges = 500;
        private const string NotOwn = "Your tenant uses the Encryptz standard list. Switch to your own list in Finance › Settings › GST to change codes.";

        private readonly IHsnStandardService _std;

        public FinanceHsnService(DbHelper db, IHsnStandardService std) : base(db) { _std = std; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number >= 50000) { return ApiResponse<T>.Fail(ex.Message); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("This code is already in your list."); }
        }

        private async Task<HsnModeDto> ReadMode(int companyId)
        {
            var dt = await GetDataTableAsync("fin.sp_Hsn_Mode", new[] { In("@CompanyId", companyId) });
            var m = dt.ToList<HsnModeDto>().FirstOrDefault() ?? new HsnModeDto();
            m.Mode = HsnRules.Mode(m.Mode);
            return m;
        }

        public Task<ApiResponse<HsnModeDto>> Mode(int companyId) => Guard(async () =>
        {
            var m = await ReadMode(companyId);
            if (m.Mode == HsnRules.Own) m.PendingChanges = (await Pending(companyId, m)).Count;
            return ApiResponse<HsnModeDto>.Ok(m);
        });

        public Task<ApiResponse<HsnModeDto>> SetMode(int companyId, int userId, string? ip, string? mode) => Guard(async () =>
        {
            if (mode != HsnRules.Standard && mode != HsnRules.Own) return ApiResponse<HsnModeDto>.Fail("Choose the standard list or your own list.");
            var m = await ReadMode(companyId);
            if (m.Mode == mode) return ApiResponse<HsnModeDto>.Ok(m, "No change.");
            var message = mode == HsnRules.Standard ? "Your tenant now uses the Encryptz standard list. Your own list is kept." : "Your tenant now uses its own list.";
            if (mode == HsnRules.Own && m.OwnCount == 0)
            {
                var (codes, rates, last) = await _std.Export();
                var ds = await GetDataSetAsync("fin.sp_Hsn_Copy", new[]
                {
                    In("@CompanyId", companyId), In("@Codes", codes), In("@Rates", rates), In("@LastChangeId", last), In("@UserId", userId),
                });
                var copied = Convert.ToInt32(ds.Tables[^1].Rows[0]["Copied"]);
                message = $"Your own list starts as a copy of the standard list ({copied:N0} codes).";
            }
            var saved = await GetDataTableAsync("fin.sp_Setting_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", 0), In("@SettingKey", "Gst.HsnList"), In("@Value", mode), In("@UserId", userId), In("@Ip", ip),
            });
            if (saved.Rows.Count == 0 || !Convert.ToBoolean(saved.Rows[0]["Success"])) return ApiResponse<HsnModeDto>.Fail("Could not save. Please try again");
            var now = await ReadMode(companyId);
            if (now.Mode == HsnRules.Own) now.PendingChanges = (await Pending(companyId, now)).Count;
            return ApiResponse<HsnModeDto>.Ok(now, message);
        });

        public Task<ApiResponse<HsnListDto>> List(int companyId, HsnListQuery q) => Guard(async () =>
        {
            q ??= new HsnListQuery();
            var m = await ReadMode(companyId);
            if (m.Mode == HsnRules.Standard) return await _std.List(q);

            var dt = await GetDataTableAsync("fin.sp_Hsn_List", new[]
            {
                In("@CompanyId", companyId), In("@Search", q.Search?.Trim()), In("@Kind", q.Kind is "G" or "S" ? q.Kind : null),
                In("@Status", q.Status is "own" or "notverified" or "norate" or "coming" ? q.Status : null),
                In("@AsOn", (q.AsOn ?? HsnStandardService.Today()).Date), In("@Skip", Math.Max(0, q.Skip)), In("@Take", HsnStandardService.Take(q.Take)),
            });
            var list = HsnStandardService.ToList(dt);
            // compare the page with the standard list on the same date
            var codes = list.Rows.Select(r => r.Code).Where(c => c.Length <= 8).ToList();
            var std = codes.Count == 0 ? new Dictionary<string, HsnListRowDto>()
                : (await _std.List(new HsnListQuery { AsOn = q.AsOn }, codes)).Data?.Rows.ToDictionary(r => r.Code) ?? new();
            foreach (var r in list.Rows) r.DiffersFromStandard = !r.IsOwn && HsnRules.Differs(r, std.GetValueOrDefault(r.Code));
            return ApiResponse<HsnListDto>.Ok(list);
        });

        public Task<ApiResponse<HsnDetailDto>> Get(int companyId, string code) => Guard(async () =>
        {
            var m = await ReadMode(companyId);
            if (m.Mode == HsnRules.Standard)
            {
                var s = await _std.Get(code);
                if (s.Data != null) s.Data.Changes = new();   // who changed the standard list is not for tenants
                return s;
            }
            var ds = await GetDataSetAsync("fin.sp_Hsn_Get", new[] { In("@CompanyId", companyId), In("@Code", HsnRules.CleanCode(code)) });
            var head = ds.Tables[0].ToList<HsnHeadDto>().FirstOrDefault();
            if (head == null) return ApiResponse<HsnDetailDto>.Fail("Code not found.");
            var detail = new HsnDetailDto { Head = head, Rates = ds.Tables[1].ToList<HsnRateDto>() };
            if (head.Code.Length <= 8)
            {
                var std = await _std.Get(head.Code);
                detail.StandardRates = std.Data?.Rates;
            }
            return ApiResponse<HsnDetailDto>.Ok(detail);
        });

        public Task<ApiResponse<int>> Save(int companyId, int userId, HsnSaveDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if ((await ReadMode(companyId)).Mode != HsnRules.Own) return ApiResponse<int>.Fail(NotOwn);
            if (HsnRules.CodeProblem(dto, own: true) is { } p) return ApiResponse<int>.Fail(p);
            var id = await SaveHead(companyId, userId, dto, isOwn: true);
            return ApiResponse<int>.Ok(id, dto.HsnSacId == 0 ? "Code added." : "Saved.");
        });

        private async Task<int> SaveHead(int companyId, int userId, HsnSaveDto dto, bool isOwn)
            => Convert.ToInt32(await ExecuteScalarAsync("fin.sp_Hsn_Save", new[]
            {
                In("@CompanyId", companyId), In("@HsnSacId", dto.HsnSacId), In("@Code", dto.Code), In("@Kind", dto.Kind),
                In("@Description", dto.Description), In("@Uqc", dto.Uqc), In("@IsActive", dto.IsActive), In("@Version", dto.Version),
                In("@UserId", userId), In("@IsOwn", isOwn),
            }));

        public Task<ApiResponse<int>> AddRate(int companyId, int userId, HsnRateAddDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if ((await ReadMode(companyId)).Mode != HsnRules.Own) return ApiResponse<int>.Fail(NotOwn);
            if (HsnRules.RateProblem(dto, sourceRequired: false) is { } p) return ApiResponse<int>.Fail(p);
            dto.IsVerified = true;   // the tenant's own rate: "Not verified" is about the Encryptz seed only
            return ApiResponse<int>.Ok(await AddRateRow(companyId, userId, dto, null), "Rate change saved.");
        });

        private async Task<int> AddRateRow(int companyId, int userId, HsnRateAddDto dto, int? stdRateId)
            => Convert.ToInt32(await ExecuteScalarAsync("fin.sp_Hsn_RateAdd", new[]
            {
                In("@CompanyId", companyId), In("@HsnSacId", dto.HsnSacId), In("@FromDate", dto.FromDate.Date), In("@CondType", dto.CondType),
                In("@CondValue", dto.CondValue), In("@CondText", dto.CondText), In("@GstRate", dto.GstRate), In("@CessType", dto.CessType),
                In("@CessPercent", dto.CessPercent), In("@CessPerUnit", dto.CessPerUnit), In("@Source", dto.Source), In("@Note", dto.Note),
                In("@IsVerified", dto.IsVerified), In("@StdRateId", stdRateId), In("@UserId", userId),
            }));

        public async Task<Dictionary<string, HsnListRowDto>> RatesFor(int companyId, IEnumerable<string> codes, DateTime? asOn = null)
        {
            var list = codes.Where(c => !string.IsNullOrWhiteSpace(c) && c.Length <= 8).Distinct().ToList();
            if (list.Count == 0) return new Dictionary<string, HsnListRowDto>();
            var m = await ReadMode(companyId);
            if (m.Mode == HsnRules.Own) return await OwnRows(companyId, list, asOn);
            var std = await _std.List(new HsnListQuery { AsOn = asOn }, list);
            return std.Data?.Rows.ToDictionary(r => r.Code) ?? new Dictionary<string, HsnListRowDto>();
        }

        public async Task<Dictionary<string, List<HsnRateDto>>> RatesOn(int companyId, IEnumerable<string> codes, DateTime asOn)
        {
            var list = codes.Where(c => !string.IsNullOrWhiteSpace(c) && c.Length <= 8).Select(c => c.Trim()).Distinct().ToList();
            if (list.Count == 0) return new Dictionary<string, List<HsnRateDto>>(StringComparer.OrdinalIgnoreCase);
            List<HsnRateOnDto> rows;
            if ((await ReadMode(companyId)).Mode == HsnRules.Own)
                rows = (await GetDataTableAsync("fin.sp_Hsn_RatesOn", new[]
                {
                    In("@CompanyId", companyId), In("@Codes", System.Text.Json.JsonSerializer.Serialize(list)), In("@AsOn", asOn.Date),
                })).ToList<HsnRateOnDto>();
            else rows = await _std.RatesOn(list, asOn);
            return rows.GroupBy(r => r.Code, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.Cast<HsnRateDto>().ToList(), StringComparer.OrdinalIgnoreCase);
        }

        /// <summary>Own list codes by code (only those asked).</summary>
        private async Task<Dictionary<string, HsnListRowDto>> OwnRows(int companyId, IEnumerable<string> codes, DateTime? asOn = null)
        {
            var list = codes.Distinct().ToList();
            if (list.Count == 0) return new Dictionary<string, HsnListRowDto>();
            var dt = await GetDataTableAsync("fin.sp_Hsn_List", new[]
            {
                In("@CompanyId", companyId), In("@AsOn", (asOn ?? HsnStandardService.Today()).Date), In("@Skip", 0), In("@Take", list.Count),
                In("@Codes", System.Text.Json.JsonSerializer.Serialize(list)),
            });
            return HsnStandardService.ToList(dt).Rows.ToDictionary(r => r.Code);
        }

        public Task<ApiResponse<HsnImportResultDto>> Import(int companyId, int userId, HsnImportDto dto) => Guard(async () =>
        {
            if ((await ReadMode(companyId)).Mode != HsnRules.Own) return ApiResponse<HsnImportResultDto>.Fail(NotOwn);
            var rows = dto?.Rows ?? new List<HsnImportRowDto>();
            if (rows.Count == 0) return ApiResponse<HsnImportResultDto>.Fail("The sheet has no rows.");
            if (rows.Count > HsnRules.MaxImportRows) return ApiResponse<HsnImportResultDto>.Fail($"At most {HsnRules.MaxImportRows} rows at a time.");

            HsnStandardService.CheckRows(rows, own: true);
            var known = await OwnRows(companyId, rows.Where(r => r.Ready).Select(r => r.Code!));
            HsnStandardService.Describe(rows, known.Keys);

            var result = new HsnImportResultDto { Rows = rows };
            if (dto!.Apply)
                foreach (var row in rows.Where(r => r.Ready))
                {
                    try
                    {
                        var id = known.TryGetValue(row.Code!, out var k) ? k.HsnSacId : 0;
                        if (id == 0)
                        {
                            id = await SaveHead(companyId, userId, new HsnSaveDto { Code = row.Code, Kind = row.Kind, Description = row.Description, Uqc = row.Uqc }, true);
                            known[row.Code!] = new HsnListRowDto { HsnSacId = id, Code = row.Code!, Description = row.Description ?? "", Uqc = row.Uqc, IsActive = true };
                        }
                        else if (!string.IsNullOrEmpty(row.Description) && (row.Description != k!.Description || row.Uqc != k.Uqc))
                            await SaveHead(companyId, userId, new HsnSaveDto { HsnSacId = id, Code = row.Code, Kind = k.Kind, Description = row.Description, Uqc = row.Uqc, IsActive = k.IsActive }, k.IsOwn);
                        if (row.GstRate != null)
                        {
                            var rate = HsnRules.RateOf(row);
                            rate.HsnSacId = id;
                            rate.IsVerified = true;
                            await AddRateRow(companyId, userId, rate, null);
                        }
                        result.Applied++;
                    }
                    catch (SqlException ex) when (ex.Number >= 50000)
                    {
                        row.Ready = false;
                        row.Result = ex.Message;
                    }
                }
            result.Ready = rows.Count(r => r.Ready);
            result.Refused = rows.Count - result.Ready;
            return ApiResponse<HsnImportResultDto>.Ok(result, dto.Apply ? $"{result.Applied} row(s) applied." : "Checked.");
        });

        /// <summary>Standard changes after the copy, minus those taken or ignored.</summary>
        private async Task<List<HsnStdChangeDto>> Pending(int companyId, HsnModeDto m)
        {
            var since = m.CopyChangeId ?? 0;
            var decided = (await GetDataTableAsync("fin.sp_Hsn_Decisions", new[] { In("@CompanyId", companyId), In("@SinceId", since) }))
                .AsEnumerable().Select(r => Convert.ToInt64(r["StdChangeId"])).ToHashSet();
            var all = await _std.Changes(since, 0, MaxChanges + decided.Count);
            return all.Where(c => !decided.Contains(c.HsnSacChangeId)).Take(MaxChanges).ToList();
        }

        public Task<ApiResponse<List<HsnStdChangeDto>>> StandardChanges(int companyId) => Guard(async () =>
        {
            var m = await ReadMode(companyId);
            if (m.Mode != HsnRules.Own) return ApiResponse<List<HsnStdChangeDto>>.Ok(new List<HsnStdChangeDto>());
            var list = await Pending(companyId, m);
            var own = await OwnRows(companyId, list.Select(c => c.Code));
            foreach (var c in list)
            {
                c.InYourList = own.ContainsKey(c.Code);
                c.YourRate = own.TryGetValue(c.Code, out var r) ? r.RateText : "—";
            }
            return ApiResponse<List<HsnStdChangeDto>>.Ok(list);
        });

        public Task<ApiResponse<int>> Decide(int companyId, int userId, HsnDecideDto dto) => Guard(async () =>
        {
            var take = dto?.Decision == "take";
            if (dto == null || (!take && dto.Decision != "ignore")) return ApiResponse<int>.Fail("Choose take or ignore.");
            if (dto.ChangeIds.Count == 0) return ApiResponse<int>.Fail("Choose the changes.");
            var m = await ReadMode(companyId);
            if (m.Mode != HsnRules.Own) return ApiResponse<int>.Fail(NotOwn);
            var pending = (await Pending(companyId, m)).ToDictionary(c => c.HsnSacChangeId);
            var chosen = dto.ChangeIds.Distinct().Where(pending.ContainsKey).Select(id => pending[id]).ToList();
            if (chosen.Count == 0) return ApiResponse<int>.Fail("These changes were already decided.");

            var own = take ? await OwnRows(companyId, chosen.Select(c => c.Code)) : new();
            foreach (var c in chosen)
            {
                if (take)
                {
                    if (!own.TryGetValue(c.Code, out var row))
                    {
                        var id = await SaveHead(companyId, userId, new HsnSaveDto { Code = c.Code, Kind = c.Kind, Description = c.Description, Uqc = c.Uqc }, false);
                        own[c.Code] = row = new HsnListRowDto { HsnSacId = id, Code = c.Code };
                    }
                    if (c.Action == "RateAdded" && c.FromDate != null && c.GstRate != null)
                    {
                        try
                        {
                            await AddRateRow(companyId, userId, new HsnRateAddDto
                            {
                                HsnSacId = row.HsnSacId, FromDate = c.FromDate.Value, CondType = c.CondType ?? 0, CondValue = c.CondValue, CondText = c.CondText,
                                GstRate = c.GstRate.Value, CessType = c.CessType ?? 0, CessPercent = c.CessPercent, CessPerUnit = c.CessPerUnit,
                                Source = c.Source, IsVerified = c.IsVerified ?? false,
                            }, c.HsnSacRateId);
                        }
                        catch (SqlException ex) when (ex.Number == 50013) { /* the same rate already starts that day: nothing to add */ }
                    }
                }
                await ExecuteAsync("fin.sp_Hsn_Decide", new[]
                {
                    In("@CompanyId", companyId), In("@StdChangeId", c.HsnSacChangeId), In("@Decision", take ? 1 : 2), In("@UserId", userId),
                });
            }
            return ApiResponse<int>.Ok(chosen.Count, take ? $"{chosen.Count} change(s) taken into your list." : $"{chosen.Count} change(s) ignored.");
        });
    }
}
