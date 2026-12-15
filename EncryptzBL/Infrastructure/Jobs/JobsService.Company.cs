using System.Data;
using Microsoft.Data.SqlClient;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Jobs
{
    // Job Portal, the company's side of job postings (script PersonalDB/06).
    public sealed partial class JobsService : ICompanyJobsService
    {
        /// <summary>
        /// The way in for everything a company does: the guard of a person first, then whether
        /// this person may use the application of the request (Job Consultancy or HR &amp; Payroll)
        /// for this company right now (HiringAccess, read from the main database). The work gets the name of the company as the main database has it.
        /// </summary>
        private Task<ApiResponse<T>> GuardedCompany<T>(int userId, int companyId, string what, Func<string, Task<ApiResponse<T>>> work)
            => Guarded(userId, what, async () =>
            {
                if (_users == null || companyId <= 0)
                    return ApiResponse<T>.Fail(HiringAccess.NotMember);

                var membership = HiringAccess.Membership((await _users.GetUserCompanies(userId))?.Data, companyId);
                var modules = membership == null ? null : (await _users.GetModules(userId, companyId))?.Data;

                var refusal = HiringAccess.Refusal(membership, modules, App);
                if (refusal != null)
                    return ApiResponse<T>.Fail(refusal);

                return await work(membership!.CompanyName.Trim());
            }, personal: false);   // Job Consultancy has its own release and subscription (HiringAccess)

        /// <summary>
        /// The same guard for the work on one job: the job must belong to the application of the
        /// request (a job of Job Consultancy is not changed from HR &amp; Payroll, nor the other way).
        /// Any other job is "not found".
        /// </summary>
        private Task<ApiResponse<T>> GuardedPosting<T>(int userId, int companyId, int postingId, string what, Func<string, Task<ApiResponse<T>>> work)
            => GuardedCompany(userId, companyId, what, async companyName =>
                await PostingIsOurs(companyId, postingId) ? await work(companyName) : ApiResponse<T>.Fail(NotFound));

        /// <summary>Whether the job of the company was posted from the application of the request.</summary>
        private async Task<bool> PostingIsOurs(int companyId, int postingId)
        {
            try
            {
                var dt = await GetDataTableAsync("jobs.sp_Company_Posting_Source", new[] { In("@CompanyId", companyId), In("@PostingId", postingId) });
                // no such job of the company: the procedures that follow answer "not found" themselves
                if (dt == null || dt.Rows.Count == 0) return true;
                return string.Equals(dt.Rows[0]["PostedVia"]?.ToString(), HiringAccess.PostedViaOf(App), StringComparison.OrdinalIgnoreCase);
            }
            catch (SqlException ex) when (ex.Number == 2812)
            {
                // a Personal DB from before script 30: every job is Job Consultancy's
                return App == HiringApp.Consultancy;
            }
        }

        private static CompanyPostingDto CompanyPosting(DataRow r)
        {
            int Count(string column) => r.Table.Columns.Contains(column) ? Convert.ToInt32(r[column]) : 0;

            return new CompanyPostingDto
            {
                PostingId = Convert.ToInt32(r["PostingId"]),
                Title = r["Title"]?.ToString() ?? "",
                City = r["City"]?.ToString() ?? "",
                EmploymentType = r["EmploymentType"]?.ToString() ?? "",
                WorkMode = r["WorkMode"]?.ToString() ?? "",
                ExperienceMinYears = IntOrNull(r, "ExperienceMinYears"),
                ExperienceMaxYears = IntOrNull(r, "ExperienceMaxYears"),
                SalaryMin = IntOrNull(r, "SalaryMin"),
                SalaryMax = IntOrNull(r, "SalaryMax"),
                Skills = r["Skills"]?.ToString() ?? "",
                Description = r.Table.Columns.Contains("Description") ? r["Description"]?.ToString() ?? "" : "",
                ClosesOn = DateOrNull(r, "ClosesOn"),
                Status = r["Status"]?.ToString() ?? "",
                ReviewNote = r.Table.Columns.Contains("ReviewNote") ? r["ReviewNote"]?.ToString() ?? "" : "",
                IsVerified = FlagOrFalse(r, "IsVerified"),
                PublishedAt = DateOrNull(r, "PublishedAt"),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"]),
                Applied = Count("Applied"),
                Shortlisted = Count("Shortlisted"),
                Rejected = Count("Rejected"),
                Hired = Count("Hired"),
                PostedVia = r.Table.Columns.Contains("PostedVia") ? r["PostedVia"]?.ToString() ?? "" : ""
            };
        }

        // ── postings ──────────────────────────────────────────────────────────

        public Task<ApiResponse<List<CompanyPostingDto>>> GetCompanyPostings(int userId, int companyId)
            => GuardedCompany(userId, companyId, "reading the jobs of a company", async _ =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Company_Posting_List", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostedVia", HiringAccess.PostedViaOf(App))
                });

                return ApiResponse<List<CompanyPostingDto>>.Ok(
                    dt == null ? new List<CompanyPostingDto>() : dt.Rows.Cast<DataRow>().Select(CompanyPosting).ToList());
            });

        public Task<ApiResponse<CompanyPostingDto>> GetCompanyPosting(int userId, int companyId, int postingId)
            => GuardedPosting(userId, companyId, postingId, "reading a job of a company", async _ =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Company_Posting_Get", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId)
                });

                return dt == null || dt.Rows.Count == 0
                    ? ApiResponse<CompanyPostingDto>.Fail(NotFound)
                    : ApiResponse<CompanyPostingDto>.Ok(CompanyPosting(dt.Rows[0]));
            });

        public Task<ApiResponse<int>> SaveCompanyPosting(int userId, int companyId, JobPostingDto dto)
            => GuardedCompany(userId, companyId, "saving a job", async companyName =>
            {
                var problem = JobPostingRules.PostingProblem(dto);
                if (problem != null)
                    return ApiResponse<int>.Fail(problem);

                return AsId(Answer(await Told("jobs.sp_Company_Posting_Save", new[]
                {
                    In("@CompanyId", companyId),
                    In("@UserId", userId),
                    In("@CompanyName", companyName.Length > 200 ? companyName.Substring(0, 200) : companyName),
                    In("@PostingId", dto.PostingId),
                    In("@Title", dto.Title),
                    In("@City", dto.City),
                    In("@EmploymentType", dto.EmploymentType),
                    In("@WorkMode", dto.WorkMode),
                    In("@ExperienceMinYears", dto.ExperienceMinYears),
                    In("@ExperienceMaxYears", dto.ExperienceMaxYears),
                    In("@SalaryMin", dto.SalaryMin),
                    In("@SalaryMax", dto.SalaryMax),
                    In("@Skills", dto.Skills),
                    In("@Description", dto.Description),
                    Date("@ClosesOn", dto.ClosesOn),
                    In("@PostedVia", HiringAccess.PostedViaOf(App))
                })));
            });

        public Task<ApiResponse<bool>> SetCompanyPostingStatus(int userId, int companyId, int postingId, string? status)
            => GuardedPosting(userId, companyId, postingId, "changing the state of a job", async _ =>
            {
                var move = JobPostingRules.InList(JobPostingRules.PostingMoves, status);
                if (move == null)
                    return ApiResponse<bool>.Fail("This change is not possible");

                return AsFlag(Answer(await Told("jobs.sp_Company_Posting_SetStatus", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId),
                    In("@Status", move)
                })));
            });

        public Task<ApiResponse<bool>> DeleteCompanyPosting(int userId, int companyId, int postingId)
            => GuardedPosting(userId, companyId, postingId, "removing a job", async _ =>
                AsFlag(Answer(await GetDataTableAsync("jobs.sp_Company_Posting_Delete", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId)
                }))));

        // ── applicants ────────────────────────────────────────────────────────

        public Task<ApiResponse<List<JobApplicantDto>>> GetApplicants(int userId, int companyId, int postingId)
            => GuardedPosting(userId, companyId, postingId, "reading the applicants of a job", async _ =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Company_Applicant_List", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId)
                });

                var list = dt == null
                    ? new List<JobApplicantDto>()
                    : dt.Rows.Cast<DataRow>().Select(r => new JobApplicantDto
                    {
                        ApplicationId = Convert.ToInt32(r["ApplicationId"]),
                        FullName = r["FullName"]?.ToString() ?? "",
                        Headline = r["Headline"]?.ToString() ?? "",
                        City = r["City"]?.ToString() ?? "",
                        Status = r["Status"]?.ToString() ?? "",
                        Note = r["Note"]?.ToString() ?? "",
                        AppliedAt = Convert.ToDateTime(r["AppliedAt"]),
                        StatusAt = Convert.ToDateTime(r["StatusAt"]),
                        HasResume = Convert.ToBoolean(r["HasResume"]),
                        IsVerified = FlagOrFalse(r, "IsVerified"),
                        InterviewAt = DateIfAny(r, "InterviewAt"),
                        InterviewMode = Text(r, "InterviewMode"),
                        InterviewPlace = Text(r, "InterviewPlace"),
                        InterviewNote = Text(r, "InterviewNote"),
                        RejectReason = Text(r, "RejectReason")
                    }).ToList();

                return ApiResponse<List<JobApplicantDto>>.Ok(list);
            });

        public Task<ApiResponse<JobApplicantPageDto>> GetApplicant(int userId, int companyId, int postingId, int applicationId)
            => GuardedPosting(userId, companyId, postingId, "reading an applicant", async _ =>
            {
                var ds = await GetDataSetAsync("jobs.sp_Company_Applicant_Get", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId),
                    In("@ApplicationId", applicationId),
                    In("@ViewerUserId", userId)
                });

                // one empty set: no such applicant for this company (or they withdrew)
                if (ds == null || ds.Tables.Count < 7 || ds.Tables[0].Rows.Count == 0)
                    return ApiResponse<JobApplicantPageDto>.Fail(NotFound);

                var a = ds.Tables[0].Rows[0];
                var profile = MapPage(ds, 1);

                // what the person agreed to show: the profile and the resume. The date of birth,
                // the files of certificates and what the person is looking for stay with the person.
                profile.Preferences = new JobPreferencesDto();
                profile.Profile.DateOfBirth = null;
                foreach (var certificate in profile.Certificates)
                {
                    certificate.FileId = 0;
                    certificate.FileName = "";
                    certificate.SizeBytes = 0;
                }
                profile.Completeness = JobsRules.Completeness(profile);

                return ApiResponse<JobApplicantPageDto>.Ok(new JobApplicantPageDto
                {
                    ApplicationId = Convert.ToInt32(a["ApplicationId"]),
                    PostingTitle = a["Title"]?.ToString() ?? "",
                    Status = a["Status"]?.ToString() ?? "",
                    Note = a["Note"]?.ToString() ?? "",
                    AppliedAt = Convert.ToDateTime(a["AppliedAt"]),
                    Profile = profile
                });
            });

        public Task<ApiResponse<JobFileContent>> GetApplicantResume(int userId, int companyId, int postingId, int applicationId)
            => GuardedPosting(userId, companyId, postingId, "reading the resume of an applicant", async _ =>
            {
                var dt = await GetDataTableAsync("jobs.sp_Company_Applicant_Resume", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId),
                    In("@ApplicationId", applicationId),
                    In("@ViewerUserId", userId)
                });

                if (dt == null || dt.Rows.Count == 0 || dt.Rows[0]["Content"] is not byte[] content)
                    return ApiResponse<JobFileContent>.Fail(NotFound);

                var name = JobsRules.SafeFileName(dt.Rows[0]["FileName"]?.ToString());
                return ApiResponse<JobFileContent>.Ok(new JobFileContent(name, JobsRules.ContentTypeFor(name), content));
            });

        public Task<ApiResponse<bool>> SetApplicantStatus(int userId, int companyId, int postingId, int applicationId, string? status, string? reason = null)
            => GuardedPosting(userId, companyId, postingId, "changing the state of an application", async _ =>
            {
                var state = JobPostingRules.InList(JobPostingRules.ApplicantStates, status);
                if (state == null)
                    return ApiResponse<bool>.Fail("This change is not possible");

                var why = state == "Rejected" ? (reason ?? "").Trim() : "";
                var problem = state == "Rejected" ? JobPostingRules.RejectReasonProblem(why) : null;
                if (problem != null)
                    return ApiResponse<bool>.Fail(problem);

                return AsFlag(Answer(await Told("jobs.sp_Company_Applicant_SetStatus", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId),
                    In("@ApplicationId", applicationId),
                    In("@Status", state),
                    In("@Reason", why)
                })));
            });

        public Task<ApiResponse<CompanyDashboardDto>> GetCompanyDashboard(int userId, int companyId)
            => GuardedCompany(userId, companyId, "reading the dashboard", async _ =>
            {
                var ds = await GetDataSetAsync("jobs.sp_Company_Dashboard", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostedVia", HiringAccess.PostedViaOf(App))
                });
                var board = new CompanyDashboardDto();
                if (ds == null || ds.Tables.Count < 3)
                    return ApiResponse<CompanyDashboardDto>.Ok(board);

                board.Interviews = ds.Tables[0].Rows.Cast<DataRow>().Select(r => new CompanyInterviewDto
                {
                    ApplicationId = Convert.ToInt32(r["ApplicationId"]),
                    PostingId = Convert.ToInt32(r["PostingId"]),
                    PostingTitle = Text(r, "PostingTitle"),
                    FullName = Text(r, "FullName"),
                    InterviewAt = Convert.ToDateTime(r["InterviewAt"]),
                    InterviewMode = Text(r, "InterviewMode"),
                    InterviewPlace = Text(r, "InterviewPlace")
                }).ToList();

                board.Latest = ds.Tables[1].Rows.Cast<DataRow>().Select(r => new CompanyLatestApplicantDto
                {
                    ApplicationId = Convert.ToInt32(r["ApplicationId"]),
                    PostingId = Convert.ToInt32(r["PostingId"]),
                    PostingTitle = Text(r, "PostingTitle"),
                    FullName = Text(r, "FullName"),
                    Headline = Text(r, "Headline"),
                    Status = Text(r, "Status"),
                    AppliedAt = Convert.ToDateTime(r["AppliedAt"]),
                    IsVerified = FlagOrFalse(r, "IsVerified")
                }).ToList();

                if (ds.Tables[2].Rows.Count > 0)
                {
                    var c = ds.Tables[2].Rows[0];
                    board.NewThisWeek = IntOrNull(c, "NewThisWeek") ?? 0;
                    board.InterviewsThisWeek = IntOrNull(c, "InterviewsThisWeek") ?? 0;
                    board.HiredThisMonth = IntOrNull(c, "HiredThisMonth") ?? 0;
                    board.RejectedThisMonth = IntOrNull(c, "RejectedThisMonth") ?? 0;
                }

                return ApiResponse<CompanyDashboardDto>.Ok(board);
            });

        public Task<ApiResponse<bool>> SetApplicantInterview(int userId, int companyId, int postingId, int applicationId, JobInterviewRequest? req)
            => GuardedPosting(userId, companyId, postingId, "setting an interview", async _ =>
            {
                var at = req?.At;
                string? mode = null, place = null, note = null;
                if (at != null)
                {
                    mode = JobPostingRules.InList(JobPostingRules.InterviewModes, req!.Mode);
                    if (mode == null)
                        return ApiResponse<bool>.Fail("Choose how the interview takes place");
                    place = (req.Place ?? "").Trim();
                    note = (req.Note ?? "").Trim();
                    if (place.Length > 300) return ApiResponse<bool>.Fail("The place or link is too long (300 characters at most)");
                    var placeProblem = JobPostingRules.InterviewPlaceProblem(mode, place);
                    if (placeProblem != null) return ApiResponse<bool>.Fail(placeProblem);
                    if (note.Length > 500) return ApiResponse<bool>.Fail("The note is too long (500 characters at most)");
                }

                return AsFlag(Answer(await Told("jobs.sp_Company_Applicant_Interview", new[]
                {
                    In("@CompanyId", companyId),
                    In("@PostingId", postingId),
                    In("@ApplicationId", applicationId),
                    In("@At", at),
                    In("@Mode", mode),
                    In("@Place", place),
                    In("@Note", note)
                })));
            });
    }
}
