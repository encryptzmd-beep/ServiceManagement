using EncryptzBL.DTO_s;

namespace EncryptzBL.Common
{
    public interface IAccountEmailOtpService
    {
        Task<ApiResponse<string>> SendRegistrationCode(string email, bool customerPortal = false);
        Task<ApiResponse<int>> VerifyRegistrationCode(string email, string code);
        Task<bool> ConsumeRegistrationCode(int otpId, string email);
    }
}
