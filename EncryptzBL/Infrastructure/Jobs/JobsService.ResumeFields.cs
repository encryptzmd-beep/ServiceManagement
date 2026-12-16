using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Jobs
{
    /// <summary>
    /// The profile fields a resume needs (PersonalDB 31): languages, projects, achievements,
    /// the grade of an education row and the personal details. They are read for the person's
    /// own page only (GetPage); no company, consultancy or public page reads them.
    /// </summary>
    public sealed partial class JobsService
    {
        private static readonly JsonSerializerOptions CamelCase = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

        /// <summary>
        /// Puts the languages, projects, achievements, personal details and grades on the page.
        /// A database without script 31 leaves them empty: the rest of the page must still open.
        /// </summary>
        private async Task ReadResumeExtras(int userId, JobProfilePageDto page)
        {
            try
            {
                var ds = await GetDataSetAsync("jobs.sp_ResumeExtras_Get", new[] { In("@UserId", userId) });
                if (ds == null || ds.Tables.Count < 5)
                    return;

                page.Languages = ds.Tables[0].Rows.Cast<DataRow>().Select(r => new JobLanguageDto
                {
                    Name = r["Name"]?.ToString() ?? "",
                    Level = r["Level"]?.ToString() ?? ""
                }).ToList();

                page.Projects = ds.Tables[1].Rows.Cast<DataRow>().Select(r => new JobProjectDto
                {
                    ProjectId = Convert.ToInt32(r["ProjectId"]),
                    Title = r["Title"]?.ToString() ?? "",
                    Role = r["Role"]?.ToString() ?? "",
                    StartMonth = r["StartMonth"] == DBNull.Value ? null : Convert.ToDateTime(r["StartMonth"]),
                    EndMonth = r["EndMonth"] == DBNull.Value ? null : Convert.ToDateTime(r["EndMonth"]),
                    Description = r["Description"]?.ToString() ?? "",
                    Url = r["Url"]?.ToString() ?? ""
                }).ToList();

                page.Achievements = ds.Tables[2].Rows.Cast<DataRow>().Select(r => new JobAchievementDto
                {
                    AchievementId = Convert.ToInt32(r["AchievementId"]),
                    Title = r["Title"]?.ToString() ?? "",
                    Year = r["Year"] == DBNull.Value ? null : Convert.ToInt32(r["Year"]),
                    Description = r["Description"]?.ToString() ?? ""
                }).ToList();

                var details = ds.Tables[3].Rows.Cast<DataRow>().FirstOrDefault();
                page.PersonalDetails = details == null
                    ? new JobPersonalDetailsDto()
                    : new JobPersonalDetailsDto
                    {
                        Gender = details["Gender"]?.ToString() ?? "",
                        MaritalStatus = details["MaritalStatus"]?.ToString() ?? "",
                        Nationality = details["Nationality"]?.ToString() ?? "",
                        Address = details["Address"]?.ToString() ?? ""
                    };

                var grades = ds.Tables[4].Rows.Cast<DataRow>()
                    .ToDictionary(r => Convert.ToInt32(r["EducationId"]), r => r["Grade"]?.ToString() ?? "");
                foreach (var e in page.Education)
                    e.Grade = grades.TryGetValue(e.EducationId, out var g) ? g : "";
            }
            catch (SqlException ex)
            {
                _logger.LogWarning(ex, "Job Portal: the resume fields of user {UserId} could not be read (SQL error {Number})", userId, ex.Number);
            }
        }

        /// <summary>
        /// Stores the grade of an education row after it was saved. jobs.sp_Education_Save is
        /// left as it is; on a database without script 31 the grade is not kept and the row is.
        /// </summary>
        private async Task SaveGrade(int userId, int educationId, string grade)
        {
            try
            {
                await GetDataTableAsync("jobs.sp_Education_SetGrade", new[]
                {
                    In("@UserId", userId),
                    In("@EducationId", educationId),
                    In("@Grade", grade)
                });
            }
            catch (SqlException ex)
            {
                _logger.LogWarning(ex, "Job Portal: the grade of education {EducationId} could not be saved (SQL error {Number})", educationId, ex.Number);
            }
        }

        public Task<ApiResponse<bool>> SaveLanguages(int userId, SaveJobLanguagesRequest req)
            => Guarded(userId, "saving the languages", async () =>
            {
                var problem = JobsRules.LanguagesProblem(req);
                if (problem != null)
                    return ApiResponse<bool>.Fail(problem);

                return AsFlag(Answer(await GetDataTableAsync("jobs.sp_Language_Save", new[]
                {
                    In("@UserId", userId),
                    In("@Languages", JsonSerializer.Serialize(req.Languages, CamelCase))
                })));
            });

        public Task<ApiResponse<int>> SaveProject(int userId, JobProjectDto dto)
            => Guarded(userId, "saving a project", async () =>
            {
                var problem = JobsRules.ProjectProblem(dto, TimeHelper.IndianNow);
                if (problem != null)
                    return ApiResponse<int>.Fail(problem);

                return AsId(Answer(await GetDataTableAsync("jobs.sp_Project_Save", new[]
                {
                    In("@UserId", userId),
                    In("@ProjectId", dto.ProjectId),
                    In("@Title", dto.Title),
                    In("@Role", dto.Role),
                    Date("@StartMonth", dto.StartMonth),
                    Date("@EndMonth", dto.EndMonth),
                    In("@Description", dto.Description),
                    In("@Url", dto.Url)
                })));
            });

        public Task<ApiResponse<bool>> DeleteProject(int userId, int projectId)
            => Guarded(userId, "removing a project", async () =>
                AsFlag(Answer(await GetDataTableAsync("jobs.sp_Project_Delete", new[]
                {
                    In("@UserId", userId),
                    In("@ProjectId", projectId)
                }))));

        public Task<ApiResponse<int>> SaveAchievement(int userId, JobAchievementDto dto)
            => Guarded(userId, "saving an achievement", async () =>
            {
                var problem = JobsRules.AchievementProblem(dto, TimeHelper.IndianNow.Year);
                if (problem != null)
                    return ApiResponse<int>.Fail(problem);

                return AsId(Answer(await GetDataTableAsync("jobs.sp_Achievement_Save", new[]
                {
                    In("@UserId", userId),
                    In("@AchievementId", dto.AchievementId),
                    In("@Title", dto.Title),
                    In("@Year", dto.Year),
                    In("@Description", dto.Description)
                })));
            });

        public Task<ApiResponse<bool>> DeleteAchievement(int userId, int achievementId)
            => Guarded(userId, "removing an achievement", async () =>
                AsFlag(Answer(await GetDataTableAsync("jobs.sp_Achievement_Delete", new[]
                {
                    In("@UserId", userId),
                    In("@AchievementId", achievementId)
                }))));

        public Task<ApiResponse<bool>> SavePersonalDetails(int userId, JobPersonalDetailsDto dto)
            => Guarded(userId, "saving the personal details", async () =>
            {
                var problem = JobsRules.PersonalDetailsProblem(dto);
                if (problem != null)
                    return ApiResponse<bool>.Fail(problem);

                return AsFlag(Answer(await GetDataTableAsync("jobs.sp_PersonalDetails_Save", new[]
                {
                    In("@UserId", userId),
                    In("@Gender", dto.Gender),
                    In("@MaritalStatus", dto.MaritalStatus),
                    In("@Nationality", dto.Nationality),
                    In("@Address", dto.Address)
                })));
            });
    }
}
