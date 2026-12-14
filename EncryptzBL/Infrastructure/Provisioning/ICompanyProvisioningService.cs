using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Provisioning
{
    public interface ICompanyProvisioningService
    {
        Task<ApiResponse<CompanyCreatedDto>> CreateCompany(CreateCompanyRequest req, int userId, bool isPlatformAdmin);
        Task<ApiResponse<bool>> RetryProvision(int companyId, int userId, bool isPlatformAdmin);
        Task<ApiResponse<CompanyCreationStateDto>> GetCreationState(int userId, bool isPlatformAdmin);
        /// <summary>The applications and plans a new customer may choose (MainDB 84).</summary>
        Task<ApiResponse<List<SignupApplication>>> SignupCatalogue();
        /// <summary>A support ticket for a set-up that did not finish, by its creator.</summary>
        Task<ApiResponse<bool>> SetupHelp(int companyId, int userId);
    }
}
