using EncryptzBL.Common;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Jobs
{
    /// <summary>
    /// Reading a resume to fill a profile (ResumeReader). Nothing is saved here: the page shows
    /// what was read, the person corrects it and saves it through the usual endpoints.
    /// </summary>
    public sealed partial class JobsService
    {
        private const string NoResumeYet = "Upload a resume first";

        public Task<ApiResponse<ResumeReadDto>> ReadResume(int userId, JobUpload? file)
            => Guarded(userId, "reading a resume", async () =>
            {
                if (file == null)
                {
                    // the resume already on the profile
                    var ds = await GetDataSetAsync("jobs.sp_Profile_Get", new[] { In("@UserId", userId) });
                    if (ds == null || ds.Tables.Count < 6)
                        return ApiResponse<ResumeReadDto>.Fail(PersonalDbHelper.NotAvailable);

                    var resume = MapPage(ds, 0).Resume;
                    if (resume == null)
                        return ApiResponse<ResumeReadDto>.Fail(NoResumeYet);

                    var stored = await GetFile(userId, resume.FileId);
                    if (!stored.Success || stored.Data == null)
                        return ApiResponse<ResumeReadDto>.Fail(NoResumeYet);
                    file = new JobUpload(stored.Data.FileName, stored.Data.Content);
                }

                return await Read(file);
            });

        public Task<ApiResponse<ResumeReadDto>> ReadOwnCandidateResume(int userId, int companyId, int candidateId, JobUpload? file)
            => ConsultancyTenant(userId, companyId, "reading the resume of a candidate of the company", async (_, tenant) =>
            {
                if (file == null)
                {
                    if (candidateId <= 0)
                        return ApiResponse<ResumeReadDto>.Fail("Choose a file");

                    // the company's own candidate only: another company's id is "not found"
                    var dt = await tenant.ExecuteDataTableAsync("consult.sp_OwnCandidate_Resume_Get", new[]
                    {
                        In("@CompanyId", companyId),
                        In("@CandidateId", candidateId)
                    });
                    if (dt.Rows.Count == 0 || dt.Rows[0]["Content"] is not byte[] content)
                        return ApiResponse<ResumeReadDto>.Fail(NoResumeYet);
                    file = new JobUpload(dt.Rows[0]["FileName"]?.ToString() ?? "", content);
                }

                return await Read(file);
            });

        private static async Task<ApiResponse<ResumeReadDto>> Read(JobUpload file)
        {
            var (data, problem) = await ResumeReader.ReadAsync(file.FileName, file.Content, TimeHelper.IndianNow.Date);
            return data == null ? ApiResponse<ResumeReadDto>.Fail(problem ?? ResumeReader.NothingReadable) : ApiResponse<ResumeReadDto>.Ok(data);
        }
    }
}
