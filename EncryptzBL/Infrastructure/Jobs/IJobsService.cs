using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Jobs
{
    /// <summary>A file as it arrives from the caller: its name and its bytes.</summary>
    public sealed record JobUpload(string FileName, byte[] Content);

    /// <summary>
    /// Job Portal: the profile of one person in the Personal DB. Every method takes the
    /// user first; it is the main UserId of whoever is logged in, never a value a client sent.
    /// </summary>
    public interface IJobsService
    {
        Task<ApiResponse<JobProfilePageDto>> GetPage(int userId);
        Task<ApiResponse<bool>> SaveProfile(int userId, JobProfileDto dto);
        Task<ApiResponse<bool>> SetVisible(int userId, bool isVisible);

        Task<ApiResponse<bool>> SavePreferences(int userId, JobPreferencesDto dto);
        Task<ApiResponse<bool>> SaveInterests(int userId, JobInterestsDto dto);
        Task<ApiResponse<bool>> SaveSocialLinks(int userId, SaveJobSocialLinksRequest req);

        Task<ApiResponse<int>> SaveExperience(int userId, JobExperienceDto dto);
        Task<ApiResponse<bool>> DeleteExperience(int userId, int experienceId);

        Task<ApiResponse<int>> SaveEducation(int userId, JobEducationDto dto);
        Task<ApiResponse<bool>> DeleteEducation(int userId, int educationId);

        // the fields a resume needs (PersonalDB 31)
        Task<ApiResponse<bool>> SaveLanguages(int userId, SaveJobLanguagesRequest req);
        Task<ApiResponse<int>> SaveProject(int userId, JobProjectDto dto);
        Task<ApiResponse<bool>> DeleteProject(int userId, int projectId);
        Task<ApiResponse<int>> SaveAchievement(int userId, JobAchievementDto dto);
        Task<ApiResponse<bool>> DeleteAchievement(int userId, int achievementId);
        Task<ApiResponse<bool>> SavePersonalDetails(int userId, JobPersonalDetailsDto dto);

        Task<ApiResponse<int>> SaveSkill(int userId, JobSkillDto dto);
        Task<ApiResponse<bool>> DeleteSkill(int userId, int skillId);
        Task<ApiResponse<List<string>>> SuggestSkills(int userId, string? query);
        Task<ApiResponse<List<string>>> CatalogSubSkills(int userId, string? skill);

        Task<ApiResponse<int>> SaveCertificate(int userId, JobCertificateDto dto, JobUpload? file);
        Task<ApiResponse<bool>> DeleteCertificate(int userId, int certificateId);

        Task<ApiResponse<int>> SaveResume(int userId, JobUpload? file);
        Task<ApiResponse<bool>> DeleteResume(int userId);
        /// <summary>What a resume says (the file given, or the resume on the profile when none is given). Nothing is saved.</summary>
        Task<ApiResponse<ResumeReadDto>> ReadResume(int userId, JobUpload? file);

        Task<ApiResponse<int>> SavePhoto(int userId, JobUpload? file);
        Task<ApiResponse<bool>> DeletePhoto(int userId);
        /// <summary>The photo of the user. "Not found" when there is none.</summary>
        Task<ApiResponse<JobFileContent>> GetPhoto(int userId);

        Task<ApiResponse<JobFileContent>> GetFile(int userId, int fileId);

        /// <summary>The shareable link of the profile: on or off, and its code.</summary>
        Task<ApiResponse<JobProfileShareDto>> GetShare(int userId);
        /// <summary>Switches the link on (the code is made once and kept) or off.</summary>
        Task<ApiResponse<JobProfileShareDto>> SetShare(int userId, bool on);
    }
}
