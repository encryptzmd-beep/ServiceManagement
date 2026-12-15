using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Jobs
{
    /// <summary>
    /// The two commercial applications a company publishes jobs from. Job Consultancy is a
    /// recruitment agency hiring for its clients; HR &amp; Payroll is the company hiring its own
    /// staff. Job Portal shows the first as "Recruiter", the second as "Direct employer".
    /// </summary>
    public enum HiringApp { Consultancy, Hr }

    /// <summary>Which of the two applications the current request works in (the API reads it from the request).</summary>
    public interface IHiringAppContext
    {
        HiringApp Current { get; }
    }

    /// <summary>
    /// Who may publish jobs for a company and see its applicants. This is the ONE place
    /// that decides it.
    ///
    /// Publishing jobs is a page of the commercial applications Job Consultancy and HR &amp; Payroll:
    /// the person must be a member of the company, the company must have the application,
    /// and the person must have been given it (administrators of the company always have
    /// it). It is the rule of every commercial application (ModuleAccess), read from the
    /// main database on every call and never from the token, so a company that loses the
    /// application, or a person who loses the access, loses the jobs at once.
    /// </summary>
    public static class HiringAccess
    {
        /// <summary>The key of Job Consultancy in the catalogue (MainDB.dbo.Modules).</summary>
        public const string ModuleKey = "JOBCONSULTANCY";

        /// <summary>The key of HR &amp; Payroll in the catalogue.</summary>
        public const string HrModuleKey = "PAYROLL";

        /// <summary>The value of the request header that says the call comes from HR &amp; Payroll.</summary>
        public const string Header = "X-Hiring-App";
        public const string HrHeaderValue = "HR";

        /// <summary>jobs.Postings.PostedVia of a job of each application (PersonalDB 30).</summary>
        public const string Employer = "Employer";
        public const string Recruiter = "Recruiter";

        public const string NotMember = "You are not a member of this company";
        public const string NotReleased = "Job Consultancy is not available yet";
        public const string NotSubscribed = "Job Consultancy is not part of your company's subscription";
        public const string NoAccess = "You don't have access to Job Consultancy. Ask your administrator";

        public const string HrNotReleased = "HR & Payroll is not available yet";
        public const string HrNotSubscribed = "HR & Payroll is not part of your tenant's subscription";
        public const string HrNoAccess = "You don't have access to HR & Payroll. Ask your administrator";

        /// <summary>Said when HR &amp; Payroll asks for what only Job Consultancy has (clients, placements).</summary>
        public const string ConsultancyOnly = "This is a page of Job Consultancy";

        public static string ModuleKeyOf(HiringApp app) => app == HiringApp.Hr ? HrModuleKey : ModuleKey;

        public static string PostedViaOf(HiringApp app) => app == HiringApp.Hr ? Employer : Recruiter;

        /// <summary>The application named by the request header: HR &amp; Payroll only when it says so.</summary>
        public static HiringApp FromHeader(string? value)
            => string.Equals((value ?? "").Trim(), HrHeaderValue, StringComparison.OrdinalIgnoreCase) ? HiringApp.Hr : HiringApp.Consultancy;

        /// <summary>A menu path of Job Consultancy as HR &amp; Payroll has it (/consultancy/postings → /hr/postings).</summary>
        public static string MenuPathFor(string menuPath, HiringApp app)
        {
            const string from = "/consultancy/";
            return app == HiringApp.Hr && menuPath.StartsWith(from, StringComparison.OrdinalIgnoreCase)
                ? "/hr/" + menuPath.Substring(from.Length)
                : menuPath;
        }

        /// <summary>The caller's membership of that company, or null when they are not a member.</summary>
        public static CompanyResponseDto? Membership(IEnumerable<CompanyResponseDto>? companies, int companyId)
            => companyId <= 0 ? null : companies?.FirstOrDefault(c => c != null && c.CompanyId == companyId);

        /// <summary>
        /// Why this person may not manage the jobs of the company in this application, or null when they may.
        /// <paramref name="modules"/> is what the catalogue says for this person in this company.
        /// </summary>
        public static string? Refusal(CompanyResponseDto? membership, IEnumerable<ModuleDto>? modules, HiringApp app = HiringApp.Consultancy)
        {
            if (membership == null || string.IsNullOrWhiteSpace(membership.CompanyName))
                return NotMember;

            var key = ModuleKeyOf(app);
            var module = modules?.FirstOrDefault(m => m != null && string.Equals(m.ModuleKey, key, StringComparison.OrdinalIgnoreCase));
            var hr = app == HiringApp.Hr;

            return module?.State switch
            {
                nameof(ModuleState.Available) => null,
                nameof(ModuleState.NotSubscribed) => hr ? HrNotSubscribed : NotSubscribed,
                nameof(ModuleState.NoAccess) => hr ? HrNoAccess : NoAccess,
                // not in the catalogue, not released, or a state this code does not know
                _ => hr ? HrNotReleased : NotReleased
            };
        }

        /// <summary>The message is one of the refusals above: the API answers it with 403.</summary>
        public static bool IsRefusal(string? message)
            => message is NotMember or NotReleased or NotSubscribed or NoAccess
                       or HrNotReleased or HrNotSubscribed or HrNoAccess or ConsultancyOnly;
    }
}
