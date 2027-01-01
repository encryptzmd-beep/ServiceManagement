using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// The standard HSN / SAC list in the main database (MainDB 109, seeded by 110). The platform console
    /// changes it (permission hsn.manage); every tenant on the standard list reads it live, and a tenant on
    /// its own list sees its changes under "Standard changes".
    /// </summary>
    public interface IHsnStandardService
    {
        Task<ApiResponse<HsnStatsDto>> Stats(DateTime? asOn);
        Task<ApiResponse<HsnListDto>> List(HsnListQuery query, IReadOnlyCollection<string>? codes = null);
        Task<ApiResponse<HsnDetailDto>> Get(string code);
        Task<ApiResponse<int>> Save(HsnSaveDto dto, int platformUserId);
        Task<ApiResponse<int>> AddRate(HsnRateAddDto dto, int platformUserId);
        Task<ApiResponse<int>> Verify(HsnVerifyDto dto, int platformUserId);
        Task<ApiResponse<HsnImportResultDto>> Import(HsnImportDto dto, int platformUserId);

        /// <summary>Codes created and rates added after change <paramref name="sinceId"/>, oldest first.</summary>
        Task<List<HsnStdChangeDto>> Changes(long sinceId, int skip, int take);
        /// <summary>Every code and rate as JSON for fin.sp_Hsn_Copy, and the last change id.</summary>
        Task<(string Codes, string Rates, long LastChangeId)> Export();
        /// <summary>The rate rows of the codes valid on the date (MainDB 113), for the GST engine.</summary>
        Task<List<HsnRateOnDto>> RatesOn(IReadOnlyCollection<string> codes, DateTime asOn);
    }

    public sealed class HsnStandardService : BaseRepository, IHsnStandardService
    {
        public HsnStandardService(MainDbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        /// <summary>The procedures refuse with THROW 50010..50013; their message is for the user.</summary>
        internal static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number >= 50000) { return ApiResponse<T>.Fail(ex.Message); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("This code is already in the list."); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail("The HSN / SAC list is not set up on this server yet."); }
        }

        internal static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        internal static HsnListDto ToList(DataTable dt)
        {
            var rows = dt.ToList<HsnListRowDto>();
            foreach (var r in rows) r.RateText = HsnRules.RateText(r.MinRate, r.MaxRate);
            return new HsnListDto { Rows = rows, Total = rows.Count > 0 ? rows[0].Total : 0 };
        }

        internal static int Take(int take) => take is > 0 and <= 500 ? take : 50;

        public async Task<List<HsnRateOnDto>> RatesOn(IReadOnlyCollection<string> codes, DateTime asOn)
        {
            if (codes.Count == 0) return new List<HsnRateOnDto>();
            var dt = await GetDataTableAsync("dbo.sp_Hsn_RatesOn", new[] { In("@Codes", JsonSerializer.Serialize(codes)), In("@AsOn", asOn.Date) });
            return dt.ToList<HsnRateOnDto>();
        }

        public Task<ApiResponse<HsnStatsDto>> Stats(DateTime? asOn) => Guard(async () =>
        {
            var dt = await GetDataTableAsync("dbo.sp_Hsn_Stats", new[] { In("@AsOn", (asOn ?? Today()).Date) });
            return ApiResponse<HsnStatsDto>.Ok(dt.ToList<HsnStatsDto>().FirstOrDefault() ?? new HsnStatsDto());
        });

        public Task<ApiResponse<HsnListDto>> List(HsnListQuery q, IReadOnlyCollection<string>? codes = null) => Guard(async () =>
        {
            q ??= new HsnListQuery();
            var dt = await GetDataTableAsync("dbo.sp_Hsn_List", new[]
            {
                In("@Search", q.Search?.Trim()), In("@Kind", q.Kind is "G" or "S" ? q.Kind : null),
                In("@Status", q.Status is "notverified" or "verified" or "norate" or "coming" ? q.Status : null),
                In("@AsOn", (q.AsOn ?? Today()).Date), In("@Codes", codes == null ? null : JsonSerializer.Serialize(codes)),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", codes == null ? Take(q.Take) : Math.Max(1, codes.Count)),
            });
            return ApiResponse<HsnListDto>.Ok(ToList(dt));
        });

        public Task<ApiResponse<HsnDetailDto>> Get(string code) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("dbo.sp_Hsn_Get", new[] { In("@Code", HsnRules.CleanCode(code)) });
            var head = ds.Tables[0].ToList<HsnHeadDto>().FirstOrDefault();
            if (head == null) return ApiResponse<HsnDetailDto>.Fail("Code not found.");
            return ApiResponse<HsnDetailDto>.Ok(new HsnDetailDto
            {
                Head = head,
                Rates = ds.Tables[1].ToList<HsnRateDto>(),
                Changes = ds.Tables[2].ToList<HsnChangeDto>(),
            });
        });

        public Task<ApiResponse<int>> Save(HsnSaveDto dto, int platformUserId) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (HsnRules.CodeProblem(dto, own: false) is { } p) return ApiResponse<int>.Fail(p);
            var id = await SaveHead(dto, platformUserId);
            return ApiResponse<int>.Ok(id, dto.HsnSacId == 0 ? "Code added." : "Saved.");
        });

        private async Task<int> SaveHead(HsnSaveDto dto, int userId)
            => Convert.ToInt32(await ExecuteScalarAsync("dbo.sp_Hsn_Save", new[]
            {
                In("@HsnSacId", dto.HsnSacId), In("@Code", dto.Code), In("@Kind", dto.Kind), In("@Description", dto.Description),
                In("@Uqc", dto.Uqc), In("@IsActive", dto.IsActive), In("@Version", dto.Version), In("@UserId", userId),
            }));

        public Task<ApiResponse<int>> AddRate(HsnRateAddDto dto, int platformUserId) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (HsnRules.RateProblem(dto, sourceRequired: true) is { } p) return ApiResponse<int>.Fail(p);
            return ApiResponse<int>.Ok(await AddRateRow(dto, platformUserId), "Rate change saved.");
        });

        private async Task<int> AddRateRow(HsnRateAddDto dto, int userId)
            => Convert.ToInt32(await ExecuteScalarAsync("dbo.sp_Hsn_RateAdd", new[]
            {
                In("@HsnSacId", dto.HsnSacId), In("@FromDate", dto.FromDate.Date), In("@CondType", dto.CondType), In("@CondValue", dto.CondValue),
                In("@CondText", dto.CondText), In("@GstRate", dto.GstRate), In("@CessType", dto.CessType), In("@CessPercent", dto.CessPercent),
                In("@CessPerUnit", dto.CessPerUnit), In("@Source", dto.Source), In("@Note", dto.Note), In("@IsVerified", dto.IsVerified),
                In("@UserId", userId),
            }));

        public Task<ApiResponse<int>> Verify(HsnVerifyDto dto, int platformUserId) => Guard(async () =>
        {
            if (dto == null || dto.HsnSacId <= 0) return ApiResponse<int>.Fail("Code not found.");
            var n = Convert.ToInt32(await ExecuteScalarAsync("dbo.sp_Hsn_Verify", new[]
            {
                In("@HsnSacId", dto.HsnSacId), In("@AsOn", (dto.AsOn ?? Today()).Date), In("@UserId", platformUserId),
            }));
            return ApiResponse<int>.Ok(n, n == 0 ? "Nothing to verify." : $"{n} rate(s) marked verified.");
        });

        public Task<ApiResponse<HsnImportResultDto>> Import(HsnImportDto dto, int platformUserId) => Guard(async () =>
        {
            var rows = dto?.Rows ?? new List<HsnImportRowDto>();
            if (rows.Count == 0) return ApiResponse<HsnImportResultDto>.Fail("The sheet has no rows.");
            if (rows.Count > HsnRules.MaxImportRows) return ApiResponse<HsnImportResultDto>.Fail($"At most {HsnRules.MaxImportRows} rows at a time.");

            CheckRows(rows, own: false);
            var codes = rows.Where(r => r.Ready).Select(r => r.Code!).Distinct().ToList();
            var known = codes.Count == 0 ? new Dictionary<string, HsnListRowDto>()
                : (await List(new HsnListQuery(), codes)).Data?.Rows.ToDictionary(r => r.Code) ?? new();
            Describe(rows, known.Keys);

            var result = new HsnImportResultDto { Rows = rows };
            if (dto!.Apply)
                foreach (var row in rows.Where(r => r.Ready))
                {
                    try
                    {
                        var id = known.TryGetValue(row.Code!, out var k) ? k.HsnSacId : 0;
                        if (id == 0)
                        {
                            id = await SaveHead(new HsnSaveDto { Code = row.Code, Kind = row.Kind, Description = row.Description, Uqc = row.Uqc }, platformUserId);
                            known[row.Code!] = new HsnListRowDto { HsnSacId = id, Code = row.Code!, Description = row.Description ?? "", Uqc = row.Uqc };
                        }
                        else if (!string.IsNullOrEmpty(row.Description) && (row.Description != k!.Description || row.Uqc != k.Uqc))
                            await SaveHead(new HsnSaveDto { HsnSacId = id, Code = row.Code, Kind = k.Kind, Description = row.Description, Uqc = row.Uqc, IsActive = k.IsActive }, platformUserId);
                        if (row.GstRate != null)
                        {
                            var rate = HsnRules.RateOf(row);
                            rate.HsnSacId = id;
                            await AddRateRow(rate, platformUserId);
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

        /// <summary>The rule check of each row and the same code + date twice in the sheet.</summary>
        internal static void CheckRows(List<HsnImportRowDto> rows, bool own)
        {
            var seen = new HashSet<string>();
            foreach (var row in rows)
            {
                var problem = HsnRules.ImportRowProblem(row, own);
                if (problem == null && !seen.Add($"{row.Code}|{row.FromDate:yyyy-MM-dd}|{row.GstRate}"))
                    problem = "The same code and date are in the sheet twice.";
                row.Ready = problem == null;
                row.Result = problem;
            }
        }

        internal static void Describe(List<HsnImportRowDto> rows, IEnumerable<string> known)
        {
            var set = known.ToHashSet();
            foreach (var row in rows.Where(r => r.Ready))
            {
                var exists = set.Contains(row.Code!);
                if (!exists && string.IsNullOrEmpty(row.Description)) { row.Ready = false; row.Result = "A new code needs a description."; continue; }
                var parts = new List<string> { exists ? "" : "New code" };
                if (exists && !string.IsNullOrEmpty(row.Description)) parts.Add("Description updated");
                if (row.GstRate != null) parts.Add($"Rate {HsnRules.RateText(row.GstRate, row.GstRate)} from {row.FromDate:dd-MM-yyyy}");
                row.Result = string.Join(", ", parts.Where(p => p.Length > 0));
            }
        }

        public async Task<List<HsnStdChangeDto>> Changes(long sinceId, int skip, int take)
        {
            var dt = await GetDataTableAsync("dbo.sp_Hsn_Changes", new[] { In("@SinceId", sinceId), In("@Skip", skip), In("@Take", take) });
            return dt.ToList<HsnStdChangeDto>();
        }

        public async Task<(string Codes, string Rates, long LastChangeId)> Export()
        {
            var ds = await GetDataSetAsync("dbo.sp_Hsn_Export");
            var codes = ds.Tables[0].AsEnumerable().Select(r => new
            {
                code = r.Field<string>("Code"), kind = r["Kind"]?.ToString(), description = r.Field<string>("Description"),
                uqc = r["Uqc"] as string, isActive = Convert.ToBoolean(r["IsActive"]),
            });
            var rates = ds.Tables[1].AsEnumerable().Select(r => new
            {
                code = r.Field<string>("Code"), fromDate = Convert.ToDateTime(r["FromDate"]).ToString("yyyy-MM-dd"),
                toDate = r["ToDate"] is DateTime t ? t.ToString("yyyy-MM-dd") : null,
                condType = Convert.ToByte(r["CondType"]), condValue = r["CondValue"] as decimal?, condText = r["CondText"] as string,
                gstRate = Convert.ToDecimal(r["GstRate"]), cessType = Convert.ToByte(r["CessType"]),
                cessPercent = r["CessPercent"] as decimal?, cessPerUnit = r["CessPerUnit"] as decimal?,
                source = r["Source"] as string, isVerified = Convert.ToBoolean(r["IsVerified"]), stdRateId = Convert.ToInt32(r["HsnSacRateId"]),
            });
            var last = Convert.ToInt64(ds.Tables[2].Rows[0]["LastChangeId"]);
            return (JsonSerializer.Serialize(codes), JsonSerializer.Serialize(rates), last);
        }
    }
}
