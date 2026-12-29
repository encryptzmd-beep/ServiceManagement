using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance on the company (tenant) database, schema fin. Page 1: Finance Settings.</summary>
    public interface IFinanceService
    {
        /// <summary>Defaults for every branch (cost centre, project, series) and every setting; safe to call often.</summary>
        Task EnsureDefaults(int companyId, int userId);

        Task<ApiResponse<FinanceSettingsDto>> GetSettings(int companyId);
        Task<ApiResponse<FinanceSettingsDto>> SaveSettings(int companyId, int userId, string? ip, FinanceSettingsSaveDto dto);

        Task<ApiResponse<FinanceStructureDto>> GetStructure(int companyId, bool includeInactive);
        /// <summary>The branch a print is of; null when it is not a branch of the tenant.</summary>
        Task<PrintBranchDto?> GetPrintBranch(int companyId, int locationId);
        Task<ApiResponse<int>> SaveBranch(int companyId, int userId, string? ip, FinanceBranchDto dto);
        Task<ApiResponse<int>> SaveCostCentre(int companyId, int userId, string? ip, CostCentreDto dto);
        Task<ApiResponse<int>> SaveProject(int companyId, int userId, string? ip, FinProjectDto dto);

        Task<ApiResponse<VoucherSeriesListDto>> GetSeries(int companyId);
        SeriesPreviewDto PreviewSeries(VoucherSeriesDto dto, DateTime today);
        Task<ApiResponse<int>> SaveSeries(int companyId, int userId, string? ip, VoucherSeriesDto dto);
        Task<ApiResponse<int>> SaveUserSeriesDefault(int companyId, UserSeriesDefaultDto dto);

        Task<ApiResponse<List<ApprovalRuleDto>>> GetApprovalRules(int companyId);
        Task<ApiResponse<int>> SaveApprovalRule(int companyId, int userId, string? ip, ApprovalRuleDto dto);

        Task<ApiResponse<List<FinanceAuditDto>>> GetAudit(int companyId, string entityName, int? entityId);
    }
}
