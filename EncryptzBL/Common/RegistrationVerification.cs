using EncryptzBL.DTO_s;

namespace EncryptzBL.Common
{
    /// <summary>
    /// Which codes prove a new account. With SMS verification off (RegistrationMobileOtp false) the
    /// e-mail code is required, as before. With it on, a verified e-mail OR a verified mobile is enough;
    /// a code that is given must be right. The OtpIds returned are consumed with the account (script 60).
    /// </summary>
    public static class RegistrationVerification
    {
        public const string NeedOne = "Verify your e-mail or mobile number before continuing";

        public readonly record struct Result(int? EmailOtpId, int? MobileOtpId, string? MobileE164, string? Error);

        public static async Task<Result> Check(
            IAccountEmailOtpService emailOtp, IAccountMobileOtpService mobileOtp,
            string email, string? emailCode, string mobile, string? mobileCode)
        {
            var mobileOn = await mobileOtp.IsRequired();
            var emailGiven = !string.IsNullOrWhiteSpace(emailCode);
            var mobileGiven = mobileOn && !string.IsNullOrWhiteSpace(mobileCode);

            if (mobileOn && !emailGiven && !mobileGiven)
                return new Result(null, null, null, NeedOne);

            int? emailOtpId = null;
            if (emailGiven || !mobileOn)
            {
                var verified = await emailOtp.VerifyRegistrationCode(email, emailCode ?? string.Empty);
                if (!verified.Success)
                    return new Result(null, null, null, verified.Message);
                emailOtpId = verified.Data;
            }

            if (!mobileGiven)
                return new Result(emailOtpId, null, null, null);

            var verifiedMobile = await mobileOtp.VerifyRegistrationCode(mobile, mobileCode!);
            return verifiedMobile.Success
                ? new Result(emailOtpId, verifiedMobile.Data.OtpId, verifiedMobile.Data.E164, null)
                : new Result(null, null, null, verifiedMobile.Message);
        }
    }
}
