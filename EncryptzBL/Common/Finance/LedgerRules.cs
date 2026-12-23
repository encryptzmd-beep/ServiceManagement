using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>The form a ledger gets from its group (fin.AccountGroup.LedgerKind).</summary>
    public static class LedgerKind
    {
        public const int Other = 0, Party = 1, Bank = 2, Cash = 3, Tax = 4, Sales = 5, Purchase = 6, Stock = 7;
    }

    /// <summary>
    /// The rules of a ledger that need no database: which fields its group allows, the checks of
    /// GSTIN, PAN, IFSC, mobile and PIN, and the clean-up before it is saved. Shared by the API and the tests.
    /// </summary>
    public static class LedgerRules
    {
        private static readonly Regex PanShape = new(@"^[A-Z]{5}[0-9]{4}[A-Z]$", RegexOptions.CultureInvariant);
        private static readonly Regex IfscShape = new(@"^[A-Z]{4}0[A-Z0-9]{6}$", RegexOptions.CultureInvariant);
        private static readonly Regex AccountShape = new(@"^[A-Z0-9]{6,30}$", RegexOptions.CultureInvariant);
        private static readonly Regex MobileShape = new(@"^[6-9][0-9]{9}$", RegexOptions.CultureInvariant);
        private static readonly Regex PinShape = new(@"^[1-9][0-9]{5}$", RegexOptions.CultureInvariant);
        private static readonly Regex EmailShape = new(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant);

        public static readonly int[] TaxTypes = { 1, 2, 3, 4, 5, 6, 9 };

        /// <summary>The PAN inside a GSTIN (characters 3 to 12).</summary>
        public static string? PanOfGstin(string? gstin) => gstin is { Length: 15 } ? gstin.Substring(2, 10) : null;

        /// <summary>10 digits, without spaces, dashes or +91 / 0 in front; null when empty.</summary>
        public static string? CleanMobile(string? mobile)
        {
            var d = Regex.Replace(mobile ?? "", @"[\s\-()]", "");
            if (d.StartsWith("+91")) d = d[3..];
            else if (d.Length == 12 && d.StartsWith("91")) d = d[2..];
            else if (d.Length == 11 && d.StartsWith("0")) d = d[1..];
            return d.Length == 0 ? null : d;
        }

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        private static string? Upper(string? s) => Clean(s)?.ToUpperInvariant().Replace(" ", "");

        /// <summary>
        /// Tidies the ledger for its group's kind (fields of another kind are emptied; the state and PAN come
        /// from the GSTIN) and says what is wrong, or null when it can be saved.
        /// </summary>
        public static string? Prepare(LedgerDto l, int kind)
        {
            l.Name = (l.Name ?? "").Trim();
            if (l.Name.Length == 0) return "Enter the ledger name.";
            if (l.Name.Length > 150) return "The name is at most 150 characters.";
            l.Alias = Clean(l.Alias);
            if (l.Alias?.Length > 100) return "The alias is at most 100 characters.";
            l.Notes = Clean(l.Notes);
            if (l.Notes?.Length > 500) return "The notes are at most 500 characters.";
            if (l.TrackBy is < 0 or > 2) return "Choose Branch only, Cost centre or Project.";

            if (kind != LedgerKind.Party)
            {
                l.PartyRole = null; l.GSTIN = null; l.GstRegType = null; l.StateCode = null; l.PAN = null;
                l.ContactPerson = null; l.Mobile = null; l.Email = null; l.Address = null; l.Pin = null;
                l.IsBillWise = false; l.CreditDays = null; l.CreditLimit = null; l.CreditLimitMode = null; l.PriceListId = null; l.PriceListName = null;
                l.GstSupplyType = null; l.GstTds = false; l.Country = null;
                l.Addresses = new();
            }
            if (kind != LedgerKind.Bank) { l.BankName = null; l.AccountNo = null; l.Ifsc = null; l.BankBranch = null; }
            if (kind != LedgerKind.Tax) { l.TaxType = null; l.TaxSide = null; l.TaxRate = null; }

            if (kind == LedgerKind.Party && PartyProblem(l) is { } party) return party;
            if (kind == LedgerKind.Bank && BankProblem(l) is { } bank) return bank;
            if (kind == LedgerKind.Tax && TaxProblem(l) is { } tax) return tax;

            foreach (var o in l.Openings)
            {
                o.DrCr = (o.DrCr ?? "").Trim().ToUpperInvariant();
                if (o.Amount < 0) return "An opening balance cannot be negative; choose Dr or Cr.";
                if (o.Amount > 999_999_999_999m) return "The opening balance is too large.";
                if (decimal.Round(o.Amount, 2) != o.Amount) return "The opening balance has at most 2 decimals.";
                if (o.DrCr is not ("D" or "C")) return "Choose Dr or Cr for the opening balance.";
            }
            if (l.Openings.GroupBy(o => o.LocationId).Any(g => g.Count() > 1)) return "One opening balance per branch.";
            return null;
        }

        private static string? PartyProblem(LedgerDto l)
        {
            if (l.PartyRole is not (1 or 2 or 3)) return "Choose Customer, Supplier or Both.";

            l.GSTIN = Upper(l.GSTIN);
            l.GstRegType ??= l.GSTIN == null ? 3 : 1;
            if (l.GstRegType is < 1 or > 7) return "Choose the GST registration.";
            // an unregistered party outside India is an overseas party
            if (l.GstRegType is 3 or 4 && Clean(l.StateCode) == Outside) l.GstRegType = Overseas;
            if (l.GstRegType is 3 or 4 or Overseas) l.GSTIN = null;
            else if (l.GSTIN == null) return l.GstRegType == Uin ? "Enter the UIN of the UIN holder." : "Enter the GSTIN of a registered party.";
            if (l.GstRegType == Uin)
            {
                if (!UinShape.IsMatch(l.GSTIN!)) return "A UIN has 15 letters and digits.";
            }
            else if (l.GSTIN != null && FinanceRules.GstinProblem(l.GSTIN) is { } bad) return bad;

            if (l.GstRegType == Overseas)
            {
                l.StateCode = Outside; l.PAN = null;
                l.Country = Clean(l.Country);
                if (l.Country == null) return "Enter the country of a party outside India.";
                if (l.Country.Length > 60) return "The country is at most 60 characters.";
            }
            else
            {
                l.Country = null;
                l.StateCode = FinanceRules.StateOfGstin(l.GSTIN) ?? Clean(l.StateCode);
                if (l.StateCode != null && !FinanceRules.States.ContainsKey(l.StateCode)) return "Choose the state.";
            }
            // how sales to the party are taxed (the GST engine refuses a voucher whose type does not fit; the ledger says it first)
            if (l.GstSupplyType is null or 1) l.GstSupplyType = null;
            else if (l.GstSupplyType is < 2 or > 7) return "Choose how sales to this party are taxed.";
            else if (GstEngine.SupplyProblem((byte)l.GstSupplyType, (byte)l.GstRegType, GstEngine.RegRegular) is { } supplyProblem) return supplyProblem;
            if (l.GstRegType == Overseas && l.GstSupplyType == null) return GstEngine.SupplyProblem(GstEngine.SupplyNormal, Overseas, GstEngine.RegRegular);
            if (l.GstTds && l.GstRegType != 1) return "Only a regular GST-registered party (Government, local body, PSU) deducts GST TDS.";
            l.PAN = l.GstRegType is Uin or Overseas ? null : PanOfGstin(l.GSTIN) ?? Upper(l.PAN);
            if (l.PAN != null && !PanShape.IsMatch(l.PAN)) return "This is not a PAN (e.g. AAFCK5678M).";

            l.ContactPerson = Clean(l.ContactPerson);
            if (l.ContactPerson?.Length > 100) return "The contact person is at most 100 characters.";
            l.Mobile = CleanMobile(l.Mobile);
            if (l.Mobile != null && !MobileShape.IsMatch(l.Mobile)) return "Enter a 10-digit mobile number.";
            l.Email = Clean(l.Email);
            if (l.Email != null && (l.Email.Length > 150 || !EmailShape.IsMatch(l.Email))) return "Enter a correct e-mail address.";
            l.Address = Clean(l.Address);
            if (l.Address?.Length > 500) return "The address is at most 500 characters.";
            l.Pin = Clean(l.Pin);
            if (l.Pin != null && !PinShape.IsMatch(l.Pin)) return "The PIN code has 6 digits.";

            if (l.CreditDays is < 0 or > 365) return "Credit days must be 0 to 365.";
            if (l.CreditLimit < 0) return "The credit limit cannot be negative.";
            if (l.CreditLimit > 999_999_999_999m) return "The credit limit is too large.";
            if (l.CreditLimitMode is not (null or 1 or 2)) return "Choose Warn or Block for the credit limit.";

            foreach (var a in l.Addresses)
            {
                a.Label = (a.Label ?? "").Trim();
                a.Address = (a.Address ?? "").Trim();
                if (a.Label.Length == 0 || a.Address.Length == 0) return "Give every ship-to address a name and the address.";
                if (a.Label.Length > 60 || a.Address.Length > 500) return "A ship-to name or address is too long.";
                a.Pin = Clean(a.Pin);
                if (a.Pin != null && !PinShape.IsMatch(a.Pin)) return $"{a.Label}: the PIN code has 6 digits.";
                a.GSTIN = Upper(a.GSTIN);
                if (a.GSTIN != null && FinanceRules.GstinProblem(a.GSTIN) is { } g) return $"{a.Label}: {g}";
                a.StateCode = FinanceRules.StateOfGstin(a.GSTIN) ?? Clean(a.StateCode);
                if (a.StateCode != null && !FinanceRules.States.ContainsKey(a.StateCode)) return $"{a.Label}: choose the state.";
            }
            if (l.Addresses.Count(a => a.IsDefault) > 1) return "Only one ship-to address can be the default.";
            if (l.Addresses.Select(a => a.Label.ToLowerInvariant()).Distinct().Count() != l.Addresses.Count)
                return "Two ship-to addresses have the same name.";
            return null;
        }

        private static string? BankProblem(LedgerDto l)
        {
            l.BankName = Clean(l.BankName);
            l.BankBranch = Clean(l.BankBranch);
            if (l.BankName?.Length > 100 || l.BankBranch?.Length > 100) return "The bank or branch name is too long.";
            l.AccountNo = Upper(l.AccountNo);
            if (l.AccountNo != null && !AccountShape.IsMatch(l.AccountNo)) return "The account number is 6 to 30 letters or digits.";
            l.Ifsc = Upper(l.Ifsc);
            if (l.Ifsc != null && !IfscShape.IsMatch(l.Ifsc)) return "This is not an IFSC (e.g. FDRL0001452).";
            return null;
        }

        private static string? TaxProblem(LedgerDto l)
        {
            if (l.TaxType == null || !TaxTypes.Contains(l.TaxType.Value)) return "Choose the tax type.";
            // 1 Output (sales), 2 Input (purchases), 3 Both: one ledger for both, as in Tally
            l.TaxSide ??= 3;
            if (l.TaxSide is not (1 or 2 or 3)) return "Choose Output, Input or Both.";
            // no rate on the ledger: GST comes from the item, TDS / TCS from its section
            l.TaxRate = null;
            return null;
        }

        /// <summary>A system ledger may be renamed, but keeps its group, and a tax one its tax type and side.</summary>
        public static string? SystemProblem(LedgerDto? old, LedgerDto dto)
        {
            if (old is not { IsSystem: true }) return null;
            if (old.GroupId != dto.GroupId) return "A system ledger stays in its group.";
            if (old.TaxType != null && (old.TaxType != dto.TaxType || old.TaxSide != dto.TaxSide))
                return "The tax type and side of a system ledger cannot be changed.";
            return null;
        }

        /// <summary>
        /// A customer's ledger (F1.7): mobile, e-mail, address, PIN, GSTIN, state and PAN come from the customer and are
        /// kept as stored whatever the form sends; the link stays; the group stays a party group. The name and the
        /// accounting fields are the user's. Null when it may be saved.
        /// </summary>
        public static string? CustomerLinkProblem(LedgerDto? old, LedgerDto dto, int newKind)
        {
            if (old?.CustomerId is not int customer) { dto.CustomerId = null; return null; }
            if (newKind != LedgerKind.Party) return "A customer's ledger stays under a party group such as Sundry Debtors.";
            dto.CustomerId = customer;
            dto.Mobile = old.Mobile; dto.Email = old.Email; dto.Address = old.Address; dto.Pin = old.Pin;
            dto.GSTIN = old.GSTIN?.Trim(); dto.StateCode = old.StateCode?.Trim(); dto.PAN = old.PAN?.Trim();
            if (dto.GSTIN != null && FinanceRules.GstinProblem(dto.GSTIN) is { } bad)
                return $"The customer's GSTIN is not right ({bad.TrimEnd('.')}). Correct it in Customers, then save the ledger.";
            // the registration follows the customer's GSTIN: registered kinds need one, unregistered ones have none
            var registered = dto.GstRegType is 1 or 2 or 5;
            if (dto.GSTIN != null && !registered) dto.GstRegType = old.GstRegType is 1 or 2 or 5 ? old.GstRegType : 1;
            if (dto.GSTIN == null && registered) dto.GstRegType = old.GstRegType is 3 or 4 ? old.GstRegType : 3;
            return null;
        }

        private static string? SupplyText(LedgerDto? l)
            => l?.GstSupplyType is >= 2 and <= 7 ? GstEngine.SupplyNames[(byte)l.GstSupplyType] : l == null ? null : "Normal";

        /// <summary>The openings of a bill-wise party or of a split ledger come from Opening Balances, not the form.</summary>
        public static bool OpeningIsComputed(LedgerDto l) => l.IsBillWise || l.TrackBy > 0;

        /// <summary>Bill-wise and Track by stay as they are while opening bills or split rows depend on them.</summary>
        public static string? DetailProblem(LedgerDto old, LedgerDto dto, int bills, int splits)
        {
            if (bills > 0 && !dto.IsBillWise) return "This party has opening bills. Remove them in Opening Balances before turning bill-wise off.";
            if (bills > 0 && dto.TrackBy != old.TrackBy) return "This party has opening bills. Remove them in Opening Balances before changing Track by.";
            if (splits > 0 && dto.TrackBy != old.TrackBy) return "This ledger has opening split rows. Remove them in Opening Balances before changing Track by.";
            if (splits > 0 && dto.IsBillWise) return "This ledger has opening split rows. Remove them in Opening Balances before making it bill-wise.";
            return null;
        }

        /// <summary>GST registrations added by ProjectDB 92, and the state code of a party outside India.</summary>
        public const int Uin = 6, Overseas = 7;
        public const string Outside = "96";
        private static readonly System.Text.RegularExpressions.Regex UinShape = new("^[0-9A-Z]{15}$");

        /// <summary>The audit text (old -> new) of a ledger; old is null for a new one.</summary>
        public static string Changes(LedgerDto? o, LedgerDto n) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Name", o?.Name, n.Name), ("Alias", o?.Alias, n.Alias), ("Group", o?.GroupId, n.GroupId),
            ("Role", o?.PartyRole, n.PartyRole), ("GSTIN", o?.GSTIN?.Trim(), n.GSTIN), ("Registration", o?.GstRegType, n.GstRegType),
            ("State", o?.StateCode?.Trim(), n.StateCode), ("PAN", o?.PAN?.Trim(), n.PAN), ("Contact", o?.ContactPerson, n.ContactPerson),
            ("Mobile", o?.Mobile, n.Mobile), ("E-mail", o?.Email, n.Email), ("Address", o?.Address, n.Address), ("PIN", o?.Pin, n.Pin),
            ("Bill-wise", o?.IsBillWise, n.IsBillWise), ("Credit days", o?.CreditDays, n.CreditDays),
            ("Credit limit", o?.CreditLimit, n.CreditLimit), ("Credit limit check", o?.CreditLimitMode, n.CreditLimitMode), ("Price list", o?.PriceListName, n.PriceListName),
            ("Sales to this party", SupplyText(o), SupplyText(n)), ("GST TDS", o?.GstTds, n.GstTds), ("Country", o?.Country, n.Country),
            ("Bank", o?.BankName, n.BankName), ("Account number", o?.AccountNo, n.AccountNo), ("IFSC", o?.Ifsc?.Trim(), n.Ifsc),
            ("Bank branch", o?.BankBranch, n.BankBranch), ("Tax type", o?.TaxType, n.TaxType), ("Tax side", o?.TaxSide, n.TaxSide),
            ("Rate", o?.TaxRate, n.TaxRate), ("Track by", TrackByText(o), TrackByText(n)), ("Notes", o?.Notes, n.Notes), ("Active", o?.IsActive, n.IsActive),
            ("Opening", OpeningText(o), OpeningText(n)), ("Ship-to", AddressText(o), AddressText(n)),
        });

        private static string? OpeningText(LedgerDto? l) => l == null ? null : string.Join("; ", l.Openings
            .Where(x => x.Amount > 0).OrderBy(x => x.LocationId)
            .Select(x => $"{x.LocationId}: {x.Amount.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture)} {(x.DrCr == "C" ? "Cr" : "Dr")}"));

        private static string? TrackByText(LedgerDto? l) => l == null ? null : l.TrackBy switch { 1 => "Cost centre", 2 => "Project", _ => "Branch only" };

        private static string? AddressText(LedgerDto? l) => l == null ? null : string.Join("; ", l.Addresses
            .OrderBy(a => a.Label).Select(a => $"{a.Label}: {a.Address}{(a.Pin == null ? "" : " " + a.Pin)}"));
    }
}
