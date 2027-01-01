using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of a salesman that need no database: name, code, mobile, e-mail, the branch it stays in,
    /// and the audit text. Shared by the API and the tests.
    /// </summary>
    public static class SalesmanRules
    {
        public const int NameMax = 60, CodeMax = 10, EmailMax = 120;

        private static readonly Regex CodeShape = new(@"^[A-Z0-9][A-Z0-9./\-]*$", RegexOptions.CultureInvariant);
        private static readonly Regex MobileShape = new(@"^[0-9]{10}$", RegexOptions.CultureInvariant);
        private static readonly Regex EmailShape = new(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant);

        /// <summary>Trims, upper-cases the code, keeps only the digits of the mobile; null when it may be saved, else the reason.</summary>
        public static string? Prepare(SalesmanDto dto)
        {
            dto.Name = (dto.Name ?? "").Trim();
            dto.Code = string.IsNullOrWhiteSpace(dto.Code) ? null : dto.Code.Trim().ToUpperInvariant();
            dto.Mobile = string.IsNullOrWhiteSpace(dto.Mobile) ? null : Regex.Replace(dto.Mobile, @"[\s\-]", "");
            dto.Email = string.IsNullOrWhiteSpace(dto.Email) ? null : dto.Email.Trim();
            if (dto.UserId is not > 0) dto.UserId = null;

            if (dto.LocationId <= 0) return "Choose the branch.";
            if (dto.Name.Length == 0) return "Enter the salesman's name.";
            if (dto.Name.Length > NameMax) return $"The name is at most {NameMax} characters.";
            if (dto.Code != null && dto.Code.Length > CodeMax) return $"The code is at most {CodeMax} characters.";
            if (dto.Code != null && !CodeShape.IsMatch(dto.Code)) return "The code has letters and digits, with . / or - (no spaces).";
            if (dto.Mobile != null && !MobileShape.IsMatch(dto.Mobile)) return "Enter a 10-digit mobile number.";
            if (dto.Email != null && (dto.Email.Length > EmailMax || !EmailShape.IsMatch(dto.Email))) return "Enter a valid e-mail address.";
            return null;
        }

        /// <summary>A salesman stays in its branch.</summary>
        public static string? ChangeProblem(SalesmanDto old, SalesmanDto dto)
            => old.LocationId != dto.LocationId ? "A salesman stays in the branch." : null;

        public static string Changes(SalesmanDto? old, SalesmanDto dto) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Name", old?.Name, dto.Name),
            ("Code", old?.Code, dto.Code),
            ("Mobile", old?.Mobile, dto.Mobile),
            ("E-mail", old?.Email, dto.Email),
            ("ERP user", old?.UserName, dto.UserName),
            ("Active", old?.IsActive, dto.IsActive),
        });
    }
}
