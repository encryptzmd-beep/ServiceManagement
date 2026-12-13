using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using System;
using System.Collections.Generic;
using System.Text;

namespace EncryptzBL.Infrastructure.User.Modules
{
    public interface IAuthService
    {
        Task<ApiResponse<string>> GenerateOtp(string mobileNumber);
        Task<ApiResponse<LoginResponseDto>> ValidateOtp(string mobileNumber, string otpCode);
        Task<ApiResponse<LoginResponseDto>> Login(string email, string password);
        Task<ApiResponse<string>> SendRegistrationEmailOtp(string email, bool customerPortal = false);
        Task<ApiResponse<string>> VerifyRegistrationEmailOtp(string email, string code);
        Task<ApiResponse<RegistrationOptionsDto>> GetRegistrationOptions();
        /// <summary>Is the e-mail or the mobile number already on an account? (before any code is sent)</summary>
        Task<ApiResponse<RegistrationCheckResultDto>> CheckRegistration(RegistrationCheckDto dto);
        Task<ApiResponse<string>> SendRegistrationMobileOtp(string mobile, bool customerPortal = false);
        Task<ApiResponse<string>> VerifyRegistrationMobileOtp(string mobile, string code);
        Task<ApiResponse> Register(RegisterDto dto);
        Task<ApiResponse<string>> ForgotPasswordAsync(ForgotPasswordRequestDto dto);
        Task<ApiResponse<string>> ResetPasswordAsync(ResetPasswordRequestDto dto);
        Task<ApiResponse<string>> ChangePasswordAsync(ChangePasswordRequestDto dto);
        Task<List<MenuDto>> GetMenusByRole(int roleId);
        // management
        Task<ApiResponse<MyProfileDto>> GetMyProfile(int userId, int companyId);
        /// <summary>The signed-in person's mobile and whether it still has to be verified (MainDB 63).</summary>
        Task<ApiResponse<MobileStatusDto>> GetMyMobileStatus(int userId);
        /// <summary>Sends the SMS code to the signed-in person's own mobile.</summary>
        Task<ApiResponse<string>> SendMyMobileCode(int userId, int? companyId = null);
        /// <summary>Checks the SMS code and records the person's mobile as verified.</summary>
        Task<ApiResponse<MobileStatusDto>> VerifyMyMobile(int userId, string code);
        Task<ApiResponse<MyProfileDto>> UpdateMyProfile(int userId, int companyId, UpdateMyProfileDto dto);
        Task<ApiResponse<string>> ChangeMyPassword(int userId, ChangeMyPasswordDto dto);
        Task<ApiResponse<List<UserDto>>> GetUsers(int companyId);
        Task<ApiResponse<object>> SaveUser(SaveUserRequest req, int companyId, int savedBy);
        Task<ApiResponse<List<RoleDto>>> GetRoles();
        Task<ApiResponse<object>> SaveRole(SaveRoleRequest req);
        /// <summary>Deletes a role nobody uses (built-in roles and roles in use are refused).</summary>
        Task<ApiResponse<object>> DeleteRole(int roleId);
        Task<ApiResponse<List<MenuAccessDto>>> GetMenuAccess(int roleId);
        Task<ApiResponse<string>> SaveMenuAccessBulk(SaveMenuAccessBulkRequest req);
        Task<ApiResponse<ExtendedLoginResponseDto>> SelfRegister(SelfRegisterDto dto);
        Task<ApiResponse<ExtendedLoginResponseDto>> LoginWithCompanies(string email, string password);
        /// <summary>"Continue with Google": signs in a known Google account, else says what to fill in to create one.</summary>
        Task<ApiResponse<GoogleSignInResultDto>> GoogleSignIn(string credential);
        /// <summary>Creates an account from a Google account (mobile required, SMS code when on) and signs it in.</summary>
        Task<ApiResponse<ExtendedLoginResponseDto>> GoogleRegister(GoogleRegisterDto dto);
        /// <param name="support">A support session (MainDB 55): its claims go into the token, which ends with the access; the user's own session row is left alone.</param>
        Task<ApiResponse<LoginResponseDto>> SelectCompany(int userId, int companyId, EncryptzBL.Common.Platform.SupportSession? support = null);
        Task<ApiResponse<List<CompanyResponseDto>>> GetUserCompanies(int userId);
        /// <summary>The user ids of the active members of a company (never shown, only used to leave them out).</summary>
        Task<List<int>> GetCompanyMemberUserIds(int companyId);

        // Company -> Module -> Branch scoping
        Task<ApiResponse<List<ModuleDto>>> GetModules(int userId, int companyId);
        /// <summary>
        /// The tenant key of the company's own database, when the user may open the application there
        /// and the database is ready; otherwise the reason it is refused.
        /// </summary>
        Task<ApiResponse<string>> GetApplicationDatabase(int userId, int companyId, string moduleKey);
        Task<ApiResponse<List<PersonalAppDto>>> GetPersonalApps();
        /// <summary>For the deployed UI: the Service module shown as the company's one "project".</summary>
        Task<ApiResponse<List<ProjectDto>>> GetProjects(int userId, int companyId);
        Task<ApiResponse<List<LocationDto>>> GetLocations(int userId, int companyId, string moduleKey);
        Task<ApiResponse<LoginResponseDto>> SetScope(int userId, int companyId, string moduleKey, int locationId, EncryptzBL.Common.Platform.SupportSession? support = null);
        Task<ApiResponse<InvitationResponseDto>> InviteUser(int companyId, string email, string roleInCompany, int invitedBy, string? remarks = null);
        Task<ApiResponse<SelectCompanyResponseDto>> AcceptInvitation(Guid token, int userId);
        Task<ApiResponse<bool>> RejectInvitation(int invitationId, int userId);
        Task<ApiResponse<List<InvitationResponseDto>>> GetPendingInvitations(string email);
        Task<ApiResponse<CheckUserExistsResponseDto>> CheckUserExists(string email);
        Task<ApiResponse<List<CompanyUserResponseDto>>> GetCompanyUsers(int companyId);
        Task<ApiResponse<List<string>>> GetAvailableRoles();

        // Customer Portal Methods
        Task<ApiResponse<List<CustomerTenantProjectDto>>> ResolveCustomerTenant(string companyCode);
        Task<ApiResponse<CustomerLoginResponseDto>> CustomerRegister(CustomerRegisterDto dto);
        Task<ApiResponse<CustomerLoginResponseDto>> CustomerLogin(string email, string password);
        Task<ApiResponse<CustomerDashboardDto>> GetCustomerDashboard(int customerPortalId);
        Task<ApiResponse<List<CompanyUserDetailDto>>> GetCompanyUsersWithDetails(int companyId);
        Task<ApiResponse<bool>> UpdateUserRoleInCompany(int companyId, int userId, string newRole, int updatedBy);
        Task<ApiResponse<bool>> RemoveUserFromCompany(int companyId, int userId, int removedBy);
        Task<ApiResponse<List<InvitationDetailDto>>> GetPendingInvitationsForCompany(int companyId);
        Task<ApiResponse<bool>> CancelInvitation(int invitationId, int cancelledBy, int companyId);
        Task<ApiResponse<JoinRequestDto>> CreateJoinRequest(int userId, int companyId, string requestedRole, string? remarks = null);
        Task<ApiResponse<List<JoinRequestDto>>> GetPendingJoinRequests(int companyId);
        Task<ApiResponse<bool>> ApproveJoinRequest(int requestId, int companyId, int reviewedBy);
        Task<ApiResponse<bool>> RejectJoinRequest(int requestId, int companyId, int reviewedBy, string? reason = null);
        Task<ApiResponse<List<CompanyInfoDto>>> GetAllCompaniesForUser(int userId);
        Task<ApiResponse<List<MyJoinRequestDto>>> GetMyJoinRequests(int userId);
        Task<ApiResponse<bool>> CancelJoinRequest(int requestId, int userId);
        Task<ApiResponse<List<UserDto>>> SearchUsers(string searchTerm);
    }
}
