using System.Security.Cryptography;

namespace EncryptzBL.Common.Tenant
{
    /// <summary>
    /// The code in a company's customer links (/customer/public-complaint?c=, /customer/login?c=).
    /// Random, so no link can be changed into another company's: the tenant keys run in order.
    /// </summary>
    public static class PublicLinkRules
    {
        /// <summary>The header the public complaint page sends its code in.</summary>
        public const string Header = "X-Link-Code";

        public const int Length = 16;   // 62^16 ≈ 2^95

        private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

        public const string NotValid = "This link is not valid. Ask your service provider for their link.";

        public static string NewCode()
        {
            var chars = new char[Length];
            for (var i = 0; i < Length; i++)
                chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
            return new string(chars);
        }

        /// <summary>Letters and digits only, 12 to 32 long: anything else is not looked up.</summary>
        public static bool IsWellFormed(string? code)
            => !string.IsNullOrEmpty(code) && code.Length is >= 12 and <= 32 && code.All(char.IsAsciiLetterOrDigit);

        /// <summary>
        /// The name an anonymous page may show for a mobile number that is already a customer:
        /// the first letter of each word, so the person knows it is them and nobody else learns the name.
        /// </summary>
        public static string MaskName(string? name)
        {
            var words = (name ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            return string.Join(' ', words.Select(w => w[0] + "****"));   // a fixed mask: not even the length is given away
        }
    }
}
