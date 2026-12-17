namespace EncryptzBL.DTO_s
{
    // Job Portal (personal application). None of these carries a user id: the user is
    // always the one who is logged in.

    public class JobProfileDto
    {
        public string FullName { get; set; } = "";
        public string Headline { get; set; } = "";
        public string Summary { get; set; } = "";
        public string City { get; set; } = "";
        public string ContactEmail { get; set; } = "";
        public string ContactPhone { get; set; } = "";
        public DateTime? DateOfBirth { get; set; }
        /// <summary>"Employers can find me". Changed only through the visibility endpoint.</summary>
        public bool IsVisible { get; set; }
        /// <summary>The platform administrator verified the person (script 16). Read only: saving the profile ignores it.</summary>
        public bool IsVerified { get; set; }
    }

    public class JobExperienceDto
    {
        public int ExperienceId { get; set; }
        public string Organisation { get; set; } = "";
        public string Title { get; set; } = "";
        /// <summary>First day of the month.</summary>
        public DateTime StartMonth { get; set; }
        /// <summary>Null = works there now.</summary>
        public DateTime? EndMonth { get; set; }
        public string Description { get; set; } = "";
    }

    public class JobEducationDto
    {
        public int EducationId { get; set; }
        public string Institution { get; set; } = "";
        public string Course { get; set; } = "";
        public string FieldOfStudy { get; set; } = "";
        public int? StartYear { get; set; }
        public int? EndYear { get; set; }
        /// <summary>Percentage or CGPA as on the marks card ("78%", "8.4 CGPA"); '' for none. PersonalDB 31.</summary>
        public string Grade { get; set; } = "";
    }

    public class JobSkillDto
    {
        public int SkillId { get; set; }
        public string SkillName { get; set; } = "";
        /// <summary>
        /// 1 to 5. With sub-skills it is their average, rounded, and the API sets it; without
        /// them the person rates the skill.
        /// </summary>
        public int Rating { get; set; }
        /// <summary>What is shown: the average of the sub-skills to one decimal (3.7), or the rating.</summary>
        public double Overall { get; set; }
        /// <summary>Beginner | Intermediate | Expert: follows the rating, never typed (1-2, 3-4, 5).</summary>
        public string Level { get; set; } = "";
        /// <summary>https:// only ('' or null when none).</summary>
        public string? EvidenceUrl { get; set; }
        /// <summary>The parts of the skill, each rated 1 to 5. Up to 20.</summary>
        public List<JobSubSkillDto> SubSkills { get; set; } = new();
    }

    public class JobSubSkillDto
    {
        public string Name { get; set; } = "";
        /// <summary>1 to 5.</summary>
        public int Rating { get; set; }
    }

    public class JobCertificateDto
    {
        public int CertificateId { get; set; }
        public string Title { get; set; } = "";
        public string Issuer { get; set; } = "";
        public DateTime? IssuedOn { get; set; }
        /// <summary>'Uploaded' for now: the person supplied it and nobody checked it.</summary>
        public string Status { get; set; } = "Uploaded";
        public int FileId { get; set; }
        public string FileName { get; set; } = "";
        public int SizeBytes { get; set; }
    }

    public class JobFileInfoDto
    {
        public int FileId { get; set; }
        public string FileName { get; set; } = "";
        public int SizeBytes { get; set; }
        public DateTime UploadedAt { get; set; }
    }

    /// <summary>Everything the Job Portal page shows. File content is never part of it.</summary>
    public class JobProfilePageDto
    {
        public JobProfileDto Profile { get; set; } = new();
        public List<JobExperienceDto> Experience { get; set; } = new();
        public List<JobEducationDto> Education { get; set; } = new();
        public List<JobSkillDto> Skills { get; set; } = new();
        public List<JobCertificateDto> Certificates { get; set; } = new();
        public JobFileInfoDto? Resume { get; set; }
        public JobPreferencesDto Preferences { get; set; } = new();
        public JobInterestsDto Interests { get; set; } = new();
        public List<JobSocialLinkDto> SocialLinks { get; set; } = new();
        /// <summary>The person's own page only (PersonalDB 31); empty wherever a company reads a profile.</summary>
        public List<JobLanguageDto> Languages { get; set; } = new();
        public List<JobProjectDto> Projects { get; set; } = new();
        public List<JobAchievementDto> Achievements { get; set; } = new();
        /// <summary>The person's own page only: null wherever anybody else reads a profile.</summary>
        public JobPersonalDetailsDto? PersonalDetails { get; set; }
        /// <summary>0 to 100.</summary>
        public int Completeness { get; set; }
        /// <summary>No profile is saved yet: the first visit. The page asks how to start (from a resume or by hand).</summary>
        public bool IsNew { get; set; }
    }

    /// <summary>What the person is looking for. All of it is optional.</summary>
    public class JobPreferencesDto
    {
        public List<string> Jobs { get; set; } = new();
        public List<string> Locations { get; set; } = new();
        /// <summary>Any of On-site, Remote, Hybrid.</summary>
        public List<string> WorkModes { get; set; } = new();
        /// <summary>Per year, in rupees; null = not said.</summary>
        public int? ExpectedCtc { get; set; }
    }

    /// <summary>A language the person knows. Level: Native, Fluent, Intermediate or Basic.</summary>
    public class JobLanguageDto
    {
        public string Name { get; set; } = "";
        public string Level { get; set; } = "";
    }

    /// <summary>The languages, saved as one list (they replace what was there).</summary>
    public class SaveJobLanguagesRequest
    {
        public List<JobLanguageDto> Languages { get; set; } = new();
    }

    /// <summary>A project. The months are optional; no end month with a start = still running.</summary>
    public class JobProjectDto
    {
        public int ProjectId { get; set; }
        public string Title { get; set; } = "";
        public string Role { get; set; } = "";
        public DateTime? StartMonth { get; set; }
        public DateTime? EndMonth { get; set; }
        public string Description { get; set; } = "";
        /// <summary>https:// only; '' for none.</summary>
        public string Url { get; set; } = "";
    }

    /// <summary>An achievement or award.</summary>
    public class JobAchievementDto
    {
        public int AchievementId { get; set; }
        public string Title { get; set; } = "";
        public int? Year { get; set; }
        public string Description { get; set; } = "";
    }

    /// <summary>
    /// Details some resumes carry. Only the person reads them (and their resume, when they ask);
    /// no company, consultancy or public page is ever given them. The date of birth stays on the profile.
    /// </summary>
    public class JobPersonalDetailsDto
    {
        /// <summary>'', Male, Female, Other or Prefer not to say.</summary>
        public string Gender { get; set; } = "";
        /// <summary>'', Single, Married, Other or Prefer not to say.</summary>
        public string MaritalStatus { get; set; } = "";
        public string Nationality { get; set; } = "";
        public string Address { get; set; } = "";
    }

    /// <summary>What the person likes to do. Both lists are optional.</summary>
    public class JobInterestsDto
    {
        public List<string> Interests { get; set; } = new();
        public List<string> Hobbies { get; set; } = new();
    }

    /// <summary>A professional or social media profile of the person.</summary>
    public class JobSocialLinkDto
    {
        /// <summary>LinkedIn, GitHub, X, ...; Website for any other address. The API names it from the address.</summary>
        public string Platform { get; set; } = "";
        /// <summary>A full https address.</summary>
        public string Url { get; set; } = "";
    }

    /// <summary>The person's shareable profile link (script 19): on or off, and its code ('' before it was first switched on).</summary>
    public class JobProfileShareDto
    {
        public bool IsOn { get; set; }
        public string Code { get; set; } = "";
    }

    public class SetJobProfileShareRequest
    {
        public bool On { get; set; }
    }

    /// <summary>A certificate on the public profile: its title and whether it was checked, never the file.</summary>
    public class PublicCertificateDto
    {
        public string Title { get; set; } = "";
        public string Issuer { get; set; } = "";
        public DateTime? IssuedOn { get; set; }
        /// <summary>Uploaded, Verified or Rejected.</summary>
        public string Status { get; set; } = "";
    }

    /// <summary>
    /// The public page of a shared profile (/p/code). Never the email, the phone, the date of
    /// birth, the resume, a file, the preferences or a user id.
    /// </summary>
    public class PublicProfileDto
    {
        public string FullName { get; set; } = "";
        public string Headline { get; set; } = "";
        public string Summary { get; set; } = "";
        public string City { get; set; } = "";
        public bool IsVerified { get; set; }
        public bool HasPhoto { get; set; }
        public List<JobExperienceDto> Experience { get; set; } = new();
        public List<JobEducationDto> Education { get; set; } = new();
        public List<JobSkillDto> Skills { get; set; } = new();
        public List<PublicCertificateDto> Certificates { get; set; } = new();
        public List<JobSocialLinkDto> SocialLinks { get; set; } = new();
    }

    public class SaveJobSocialLinksRequest
    {
        public List<JobSocialLinkDto> Links { get; set; } = new();
    }

    public class SetJobVisibilityRequest
    {
        public bool IsVisible { get; set; }
    }

    /// <summary>
    /// What was read from a resume (ResumeReader): a proposal the person checks and corrects
    /// before anything is saved. Empty values were not found.
    /// </summary>
    public class ResumeReadDto
    {
        public string FileName { get; set; } = "";
        public string FullName { get; set; } = "";
        public string Headline { get; set; } = "";
        public string Summary { get; set; } = "";
        public string City { get; set; } = "";
        public string Email { get; set; } = "";
        public string Phone { get; set; } = "";
        public DateTime? DateOfBirth { get; set; }
        /// <summary>The years of work, overlapping jobs counted once; null when no period was found.</summary>
        public decimal? ExperienceYears { get; set; }
        public List<ResumeExperienceDto> Experience { get; set; } = new();
        public List<ResumeEducationDto> Education { get; set; } = new();
        public List<string> Skills { get; set; } = new();
        public List<ResumeLanguageDto> Languages { get; set; } = new();
        public List<string> Links { get; set; } = new();
        /// <summary>The fields the reader was not sure of ("headline"): the page marks them.</summary>
        public List<string> Unsure { get; set; } = new();
    }

    public class ResumeExperienceDto
    {
        public string Title { get; set; } = "";
        public string Organisation { get; set; } = "";
        public DateTime? StartMonth { get; set; }
        public DateTime? EndMonth { get; set; }
        public bool IsCurrent { get; set; }
        public string Description { get; set; } = "";
        /// <summary>The title, the organisation or the start was a guess.</summary>
        public bool Unsure { get; set; }
    }

    public class ResumeEducationDto
    {
        public string Course { get; set; } = "";
        public string Institution { get; set; } = "";
        public string FieldOfStudy { get; set; } = "";
        public int? StartYear { get; set; }
        public int? EndYear { get; set; }
        public string Grade { get; set; } = "";
        public bool Unsure { get; set; }
    }

    public class ResumeLanguageDto
    {
        public string Name { get; set; } = "";
        /// <summary>One of JobsRules.LanguageLevels; Fluent when the resume does not say.</summary>
        public string Level { get; set; } = "Fluent";
    }

    /// <summary>A file as it is stored and as it is given back to its owner.</summary>
    public sealed record JobFileContent(string FileName, string ContentType, byte[] Content);
}
