using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>What the caller may read on the Reports page: one flag per tab.</summary>
    public sealed record ReportAccess(bool Tickets, bool Onboarding, bool Sms)
    {
        public bool Any => Tickets || Onboarding || Sms;
    }

    /// <summary>
    /// Reports of the platform console (MainDB 83): support tickets (support.tickets), tenant onboarding
    /// (tenants.view) and the SMS log (settings.manage). Read only: the rows of the period come back and the
    /// page groups, downloads and prints them.
    /// </summary>
    public interface IPlatformReportService
    {
        Task<ApiResponse<ReportChoices>> Choices(ReportAccess access);
        Task<ApiResponse<List<ReportTicketRow>>> Tickets(ReportQuery query);
        Task<ApiResponse<List<ReportOnboardingRow>>> Onboarding(ReportQuery query);
        Task<ApiResponse<ReportSmsPage>> Sms(ReportQuery query);
    }

    public sealed class PlatformReportService : BaseRepository, IPlatformReportService
    {
        public PlatformReportService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<ReportChoices>> Choices(ReportAccess access)
        {
            var c = new ReportChoices { Tickets = access.Tickets, Onboarding = access.Onboarding, Sms = access.Sms };
            if (!access.Any) return ApiResponse<ReportChoices>.Ok(c);
            var ds = await GetDataSetAsync("sp_Report_Choices");
            if (ds.Tables.Count >= 2)
            {
                c.Partners = ds.Tables[0].ToList<ReportChoice>();
                c.Applications = ds.Tables[1].ToList<ReportChoice>();
            }
            if (ds.Tables.Count >= 3) c.Company = ds.Tables[2].ToList<ReportCompany>().FirstOrDefault() ?? new();
            if (string.IsNullOrWhiteSpace(c.Company.Name)) c.Company.Name = "Encryptz";
            return ApiResponse<ReportChoices>.Ok(c);
        }

        public async Task<ApiResponse<List<ReportTicketRow>>> Tickets(ReportQuery query)
        {
            var problem = ReportRules.PeriodProblem(query?.From, query?.To);
            if (problem != null) return ApiResponse<List<ReportTicketRow>>.Fail(problem);
            var dt = await GetDataTableAsync("sp_Report_Tickets", Filters(query!, true));
            return ApiResponse<List<ReportTicketRow>>.Ok(dt.ToList<ReportTicketRow>());
        }

        public async Task<ApiResponse<List<ReportOnboardingRow>>> Onboarding(ReportQuery query)
        {
            var problem = ReportRules.PeriodProblem(query?.From, query?.To);
            if (problem != null) return ApiResponse<List<ReportOnboardingRow>>.Fail(problem);
            var dt = await GetDataTableAsync("sp_Report_Onboarding", Filters(query!, true));
            return ApiResponse<List<ReportOnboardingRow>>.Ok(dt.ToList<ReportOnboardingRow>());
        }

        public async Task<ApiResponse<ReportSmsPage>> Sms(ReportQuery query)
        {
            var problem = ReportRules.PeriodProblem(query?.From, query?.To);
            if (problem != null) return ApiResponse<ReportSmsPage>.Fail(problem);
            var ds = await GetDataSetAsync("sp_Report_Sms", Filters(query!, false));
            var page = new ReportSmsPage();
            if (ds.Tables.Count > 0) page.Rows = ds.Tables[0].ToList<ReportSmsRow>();
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0 && ds.Tables[1].Rows[0]["LoggedSince"] is DateTime since)
                page.LoggedSince = since;
            return ApiResponse<ReportSmsPage>.Ok(page);
        }

        private static Microsoft.Data.SqlClient.SqlParameter[] Filters(ReportQuery q, bool withScope)
        {
            var list = new List<Microsoft.Data.SqlClient.SqlParameter>
            {
                SqlParameterHelper.Input("@From", q.From!.Value.Date),
                SqlParameterHelper.Input("@To", q.To!.Value.Date)
            };
            if (withScope)
            {
                list.Add(SqlParameterHelper.Input("@PartnerId", q.PartnerId is > 0 ? q.PartnerId : null));
                list.Add(SqlParameterHelper.Input("@ModuleId", q.ModuleId is > 0 ? q.ModuleId : null));
            }
            return list.ToArray();
        }
    }
}
