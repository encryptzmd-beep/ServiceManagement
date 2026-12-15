using System.Data;
using Microsoft.Data.SqlClient;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Jobs
{
    // Job Portal, the person's side of job postings (script PersonalDB/06).
    public sealed partial class JobsService : IJobPostingsService
    {
        private static int? IntOrNull(DataRow r, string column)
            => r[column] == DBNull.Value ? null : Convert.ToInt32(r[column]);

        private static DateTime? DateOrNull(DataRow r, string column)
            => r[column] == DBNull.Value ? null : Convert.ToDateTime(r[column]);

        /// <summary>A flag a procedure may not answer yet (a database without the script that added it): false then.</summary>
        private static bool FlagOrFalse(DataRow r, string column)
            => r.Table.Columns.Contains(column) && r[column] != DBNull.Value && Convert.ToBoolean(r[column]);

        /// <summary>A date a procedure may not answer yet (a database without the script that added it): null then.</summary>
        private static DateTime? DateIfAny(DataRow r, string column)
            => r.Table.Columns.Contains(column) ? DateOrNull(r, column) : null;

        private static JobPostingViewDto PostingView(DataRow r) => new()
        {
            PostingId = Convert.ToInt32(r["PostingId"]),
            Title = r["Title"]?.ToString() ?? "",
            CompanyName = r["CompanyName"]?.ToString() ?? "",
            City = r["City"]?.ToString() ?? "",
            EmploymentType = r["EmploymentType"]?.ToString() ?? "",
            WorkMode = r["WorkMode"]?.ToString() ?? "",
            ExperienceMinYears = IntOrNull(r, "ExperienceMinYears"),
            ExperienceMaxYears = IntOrNull(r, "ExperienceMaxYears"),
            SalaryMin = IntOrNull(r, "SalaryMin"),
            SalaryMax = IntOrNull(r, "SalaryMax"),
            Skills = r["Skills"]?.ToString() ?? "",
            Description = r.Table.Columns.Contains("Description") ? r["Description"]?.ToString() ?? "" : "",
            PublishedAt = DateOrNull(r, "PublishedAt"),
            ClosesOn = DateOrNull(r, "ClosesOn"),
            IsSaved = Convert.ToBoolean(r["IsSaved"]),
            MyStatus = r["MyStatus"]?.ToString() ?? "",
            IsOpen = Convert.ToBoolean(r["IsOpen"]),
            IsVerified = FlagOrFalse(r, "IsVerified"),
            // only the search scores a job (script 07)
            MatchScore = r.Table.Columns.Contains("MatchScore") && r["MatchScore"] != DBNull.Value ? Convert.ToInt32(r["MatchScore"]) : 0
        };

        /// <summary>
        /// Fills in who posted each job (a direct employer or a recruiter, PersonalDB 30), with one
        /// look-up for the whole list. A Personal DB from before that script leaves it empty: no badge.
        /// </summary>
        private async Task<List<JobPostingViewDto>> WithSources(List<JobPostingViewDto> items)
        {
            if (items.Count == 0) return items;
            try
            {
                var dt = await GetDataTableAsync("jobs.sp_Posting_Source_List", new[]
                {
                    In("@PostingIds", string.Join(",", items.Select(i => i.PostingId).Distinct()))
                });
                var sources = (dt?.Rows.Cast<DataRow>() ?? Enumerable.Empty<DataRow>())
                    .ToDictionary(r => Convert.ToInt32(r["PostingId"]), r => r["PostedVia"]?.ToString() ?? "");
                foreach (var item in items)
                    item.PostedVia = sources.TryGetValue(item.PostingId, out var via) ? via : "";
            }
            catch (SqlException ex) when (ex.Number == 2812)
            {
                // the procedure is not there yet: the jobs show without a badge
            }
            return items;
        }

        private async Task<JobPostingViewDto> WithSource(JobPostingViewDto item) => (await WithSources(new List<JobPostingViewDto> { item }))[0];

        public Task<ApiResponse<JobPostingSearchResultDto>> SearchPostings(
            int userId, string? query, string? city, string? employmentType, string? workMode, int? page, string? sort = null)
            => Guarded(userId, "searching jobs", async () =>
            {
                var pageNumber = JobPostingRules.Page(page);

                var dt = await GetDataTableAsync("jobs.sp_Posting_Search", new[]
                {
                    In("@UserId", userId),
                    In("@Query", JobPostingRules.SearchText(query)),
                    In("@City", JobPostingRules.SearchText(city)),
                    // a value that is not in the list filters nothing
                    In("@EmploymentType", JobPostingRules.InList(JobPostingRules.EmploymentTypes, employmentType) ?? ""),
                    In("@WorkMode", JobPostingRules.InList(JobsRules.WorkModes, workMode) ?? ""),
                    In("@Page", pageNumber),
                    In("@PageSize", JobPostingRules.PageSize),
                    In("@Sort", JobPostingRules.Sort(sort))
                });

                var result = new JobPostingSearchResultDto { Page = pageNumber, PageSize = JobPostingRules.PageSize };
                if (dt != null && dt.Rows.Count > 0)
                {
                    result.Items = await WithSources(dt.Rows.Cast<DataRow>().Select(PostingView).ToList());
                    result.Total = Convert.ToInt32(dt.Rows[0]["TotalCount"]);
                }

                return ApiResponse<JobPostingSearchResultDto>.Ok(result);
            });

        public Task<ApiResponse<JobPostingViewDto>> GetPosting(int userId, int postingId)
            => Guarded(userId, "reading a job", async () =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Posting_Get", new[]
                {
                    In("@UserId", userId),
                    In("@PostingId", postingId)
                });

                return dt == null || dt.Rows.Count == 0
                    ? ApiResponse<JobPostingViewDto>.Fail(NotFound)
                    : ApiResponse<JobPostingViewDto>.Ok(await WithSource(PostingView(dt.Rows[0])));
            });

        public Task<ApiResponse<int>> Apply(int userId, int postingId, string? note)
            => Guarded(userId, "applying to a job", async () =>
            {
                var text = JobPostingRules.Note(note);
                if (text == null)
                    return ApiResponse<int>.Fail("The note can have at most 1000 characters");

                return AsId(Answer(await Told("jobs.sp_Application_Apply", new[]
                {
                    In("@UserId", userId),
                    In("@PostingId", postingId),
                    In("@Note", text)
                })));
            });

        public Task<ApiResponse<bool>> Withdraw(int userId, int applicationId)
            => Guarded(userId, "withdrawing an application", async () =>
                AsFlag(Answer(await Told("jobs.sp_Application_Withdraw", new[]
                {
                    In("@UserId", userId),
                    In("@ApplicationId", applicationId)
                }))));

        public Task<ApiResponse<List<JobApplicationDto>>> GetMyApplications(int userId)
            => Guarded(userId, "reading the applications", async () =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Application_ListMine", new[] { In("@UserId", userId) });

                var list = dt == null
                    ? new List<JobApplicationDto>()
                    : dt.Rows.Cast<DataRow>().Select(r => new JobApplicationDto
                    {
                        ApplicationId = Convert.ToInt32(r["ApplicationId"]),
                        PostingId = Convert.ToInt32(r["PostingId"]),
                        Title = r["Title"]?.ToString() ?? "",
                        CompanyName = r["CompanyName"]?.ToString() ?? "",
                        City = r["City"]?.ToString() ?? "",
                        EmploymentType = r["EmploymentType"]?.ToString() ?? "",
                        WorkMode = r["WorkMode"]?.ToString() ?? "",
                        Status = r["Status"]?.ToString() ?? "",
                        Note = r["Note"]?.ToString() ?? "",
                        AppliedAt = Convert.ToDateTime(r["AppliedAt"]),
                        StatusAt = Convert.ToDateTime(r["StatusAt"]),
                        IsOpen = Convert.ToBoolean(r["IsOpen"]),
                        InterviewAt = DateIfAny(r, "InterviewAt"),
                        InterviewMode = Text(r, "InterviewMode"),
                        InterviewPlace = Text(r, "InterviewPlace"),
                        InterviewNote = Text(r, "InterviewNote"),
                        RejectReason = Text(r, "RejectReason")
                    }).ToList();

                return ApiResponse<List<JobApplicationDto>>.Ok(list);
            });

        public Task<ApiResponse<bool>> SetSaved(int userId, int postingId, bool saved)
            => Guarded(userId, "saving a job", async () =>
                AsFlag(Answer(await GetDataTableAsync("jobs.sp_Saved_Set", new[]
                {
                    In("@UserId", userId),
                    In("@PostingId", postingId),
                    In("@Saved", saved)
                }))));

        public Task<ApiResponse<List<JobProfileViewDto>>> GetProfileViews(int userId)
            => Guarded(userId, "reading who viewed the profile", async () =>
            {
                var dt = await GetDataTableAsync("jobs.sp_ProfileView_ListMine", new[] { In("@UserId", userId) });

                var list = dt == null
                    ? new List<JobProfileViewDto>()
                    : dt.Rows.Cast<DataRow>().Select(r => new JobProfileViewDto
                    {
                        CompanyName = r["CompanyName"]?.ToString() ?? "",
                        PostingTitle = r["PostingTitle"]?.ToString() ?? "",
                        ProfileViews = Convert.ToInt32(r["ProfileViews"]),
                        ResumeViews = Convert.ToInt32(r["ResumeViews"]),
                        LastViewedAt = Convert.ToDateTime(r["LastViewedAt"])
                    }).ToList();

                return ApiResponse<List<JobProfileViewDto>>.Ok(list);
            });

        public Task<ApiResponse<List<JobPostingViewDto>>> GetSavedPostings(int userId)
            => Guarded(userId, "reading the saved jobs", async () =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Saved_ListMine", new[] { In("@UserId", userId) });

                return ApiResponse<List<JobPostingViewDto>>.Ok(
                    dt == null ? new List<JobPostingViewDto>() : await WithSources(dt.Rows.Cast<DataRow>().Select(PostingView).ToList()));
            });
    }
}
