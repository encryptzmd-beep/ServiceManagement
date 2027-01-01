namespace EncryptzBL.Common
{
    /// <summary>
    /// A customer the office added registers on the customer portal with the same mobile (ProjectDB 127).
    /// Only the SMS code of that mobile proves it is theirs; an e-mail code alone never opens an existing customer.
    /// </summary>
    public static class CustomerClaimRules
    {
        // the states of dbo.sp_Customer_ClaimAccount
        public const string None = "None", HasAccount = "HasAccount", EmailTaken = "EmailTaken", Office = "Office", Ready = "Ready";
        /// <summary>The SMS code of the mobile is still to be given.</summary>
        public const string NeedMobileCode = "NeedMobileCode";
        /// <summary>SMS codes are switched off, so the mobile cannot be proved here.</summary>
        public const string NoSms = "NoSms";

        /// <summary>What the page is told; until the SMS code was right it is the same for every customer.</summary>
        public static string StateFor(string found, bool smsOn, bool mobileProved)
            => mobileProved ? found : smsOn ? NeedMobileCode : NoSms;

        public static string MessageOf(string state) => state switch
        {
            NeedMobileCode => "You are already a customer here. Enter the SMS code sent to this mobile",
            HasAccount => "This mobile has an account already. Sign in, or use Forgot password",
            EmailTaken => "This e-mail is already used by another account here. Use another e-mail",
            Ready => "Your account is ready",
            _ => "You are already a customer here. Sign in, or ask the office to add your e-mail and then use Forgot password"
        };

        /// <summary>a•••@example.com</summary>
        public static string MaskEmail(string? email)
        {
            var at = email?.LastIndexOf('@') ?? -1;
            return at < 1 ? string.Empty : email![0] + "•••" + email[at..];
        }

        /// <summary>For a customer who did not choose a password: a random one nobody knows.</summary>
        public static string UnknownPassword()
            => Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
    }
}
