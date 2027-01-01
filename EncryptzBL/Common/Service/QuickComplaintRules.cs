using EncryptzBL.DTO_s.EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Service
{
    /// <summary>
    /// What the public Quick Complaint page asks of a mobile that is not a customer yet: a name, and the code sent
    /// by SMS to that mobile (by e-mail when SMS codes are switched off). A known customer gives no code.
    /// </summary>
    public static class QuickComplaintRules
    {
        public const string NoName = "Enter your full name";
        public const string NeedEmail = "Enter your e-mail address. The code is sent to it";
        public const string NeedSmsCode = "Enter the code sent by SMS to your mobile";
        public const string NeedEmailCode = "Enter the code sent to your e-mail";
        public const string WrongCode = "The code is wrong or no longer valid. Check it, or send a new one";
        public const string EmailTaken = "This e-mail is already used by another account here. Use another e-mail, or leave it empty";
        public const string EmailTakenNoSms = "This e-mail is already used by another account here. Use another e-mail";
        public const string MobileTaken = "This mobile belongs to a login that is not a customer. Use another mobile, or contact the office";

        /// <summary>The first problem of a new customer's request, or null.</summary>
        public static string? Problem(PublicQuickComplaintRequest_Dto dto, bool smsOn)
        {
            if (StaffComplaintRules.NormaliseMobile(dto.MobileNumber) == null) return StaffComplaintRules.BadMobile;
            if (string.IsNullOrWhiteSpace(dto.FullName)) return NoName;
            if (string.IsNullOrWhiteSpace(dto.Subject)) return StaffComplaintRules.NoSubject;
            if (!StaffComplaintRules.IsEmailOrBlank(dto.Email)) return smsOn ? StaffComplaintRules.BadEmail : NeedEmail;
            if (!smsOn && string.IsNullOrWhiteSpace(dto.Email)) return NeedEmail;
            if (string.IsNullOrWhiteSpace(dto.Code)) return smsOn ? NeedSmsCode : NeedEmailCode;
            return null;
        }
    }
}
