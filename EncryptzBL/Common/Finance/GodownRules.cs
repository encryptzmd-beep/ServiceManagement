using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of a godown that need no database: name, type, the job worker's ledger, the address,
    /// what the seeded godowns keep, and the audit text. Shared by the API and the tests.
    /// </summary>
    public static class GodownRules
    {
        public const int NameMax = 60, AddressMax = 250;
        public const int Main = 1, Store = 2, Shop = 3, Production = 4, JobWorker = 5, InTransit = 9;

        public static string KindName(int kind) => kind switch
        {
            Main => "Main", Store => "Store", Shop => "Shop", Production => "Production",
            JobWorker => "Job worker", InTransit => "In transit", _ => kind.ToString(),
        };

        /// <summary>Trims; null when the godown may be saved, else the reason.</summary>
        public static string? Prepare(GodownDto dto)
        {
            dto.Name = (dto.Name ?? "").Trim();
            dto.Address = string.IsNullOrWhiteSpace(dto.Address) ? null : dto.Address.Trim();

            if (dto.LocationId <= 0) return "Choose the branch.";
            if (dto.Name.Length == 0) return "Enter the godown name.";
            if (dto.Name.Length > NameMax) return $"The name is at most {NameMax} characters.";
            if (dto.Kind is < Main or > JobWorker) return "Choose the type of godown.";
            if (dto.Kind == JobWorker && dto.LedgerId is not > 0) return "Pick the job worker's ledger.";
            if (dto.Kind != JobWorker) dto.LedgerId = null;
            if ((dto.Address ?? "").Length > AddressMax) return $"The address is at most {AddressMax} characters.";
            if (dto.IsDefault && !dto.IsActive) return "Make another godown the default first.";
            return null;
        }

        /// <summary>What an existing godown keeps: In transit nothing changes, a godown stays in its branch, the default stays until another takes it.</summary>
        public static string? ChangeProblem(GodownDto old, GodownDto dto)
        {
            if (old.Kind == InTransit) return "In transit is used by branch transfers and cannot be changed.";
            if (old.LocationId != dto.LocationId) return "A godown stays in its branch.";
            if (old.IsDefault && !dto.IsDefault) return "Make another godown the default first.";
            return null;
        }

        public static string Changes(GodownDto? old, GodownDto dto) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Name", old?.Name, dto.Name),
            ("Type", old == null ? null : KindName(old.Kind), KindName(dto.Kind)),
            ("Job worker", old?.LedgerName, dto.LedgerName),
            ("Address", old?.Address, dto.Address),
            ("Default", old?.IsDefault, dto.IsDefault),
            ("Active", old?.IsActive, dto.IsActive),
        });
    }
}
