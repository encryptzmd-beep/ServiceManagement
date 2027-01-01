using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Groups and Ledgers (page 2): ProjectDB/63_Finance_Ledgers.sql
    // =========================================================================

    public class AccountGroupDto
    {
        public int GroupId { get; set; }
        /// <summary>1-28: one of Tally's groups (locked); null: the tenant's own sub-group.</summary>
        public int? SystemNo { get; set; }
        public int? ParentGroupId { get; set; }
        public string Name { get; set; } = string.Empty;
        /// <summary>1 Asset, 2 Liability, 3 Income, 4 Expense.</summary>
        public int Nature { get; set; }
        /// <summary>The form its ledgers get: 0 Other, 1 Party, 2 Bank, 3 Cash, 4 Tax, 5 Sales, 6 Purchase, 7 Stock.</summary>
        public int LedgerKind { get; set; }
        public bool AffectsGrossProfit { get; set; }
        public bool IsSystem { get; set; }
        public int SortOrder { get; set; }
        public bool IsActive { get; set; } = true;
        public int LedgerCount { get; set; }
    }

    /// <summary>The list's filters; the next page starts after <see cref="AfterName"/>.</summary>
    public class LedgerQueryDto
    {
        public string? Search { get; set; }
        public int? GroupId { get; set; }
        /// <summary>party, bank, tax, income, expense.</summary>
        public string? Filter { get; set; }
        public bool Inactive { get; set; }
        public string? AfterName { get; set; }
        public int Take { get; set; } = 200;
    }

    public class LedgerRowDto
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? Alias { get; set; }
        public int GroupId { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public int LedgerKind { get; set; }
        public int Nature { get; set; }
        public int? PartyRole { get; set; }
        public string? GSTIN { get; set; }
        public string? Mobile { get; set; }
        public int? TaxType { get; set; }
        public int? TaxSide { get; set; }
        public decimal? TaxRate { get; set; }
        public bool IsSystem { get; set; }
        public bool IsActive { get; set; }
        /// <summary>Cost centre (1) or project (2) on its voucher lines; 0 = branch only.</summary>
        public int TrackBy { get; set; }
        /// <summary>Dr is plus, Cr is minus: openings plus vouchers (ProjectDB 72).</summary>
        public decimal Balance { get; set; }
    }

    public class LedgerPageDto
    {
        public List<LedgerRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    public class LedgerOpeningDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        public decimal Amount { get; set; }
        /// <summary>D or C.</summary>
        public string DrCr { get; set; } = "D";
        /// <summary>The sum of the party's bills or the ledger's split rows (Opening Balances); not typed on the form.</summary>
        public bool IsComputed { get; set; }
    }

    public class PartyAddressDto
    {
        public int AddressId { get; set; }
        public string Label { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public string? Pin { get; set; }
        public string? StateCode { get; set; }
        public string? GSTIN { get; set; }
        public bool IsDefault { get; set; }
    }

    public class LedgerDto
    {
        public int LedgerId { get; set; }
        /// <summary>The copy that was opened; a save on an older copy is refused.</summary>
        public long? Version { get; set; }
        public int GroupId { get; set; }
        public string? GroupName { get; set; }
        public int LedgerKind { get; set; }
        public int Nature { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? Alias { get; set; }
        /// <summary>Parties: 1 Customer, 2 Supplier, 3 Both.</summary>
        public int? PartyRole { get; set; }
        public string? GSTIN { get; set; }
        /// <summary>1 Regular, 2 Composition, 3 Unregistered, 4 Consumer, 5 SEZ.</summary>
        public int? GstRegType { get; set; }
        public string? StateCode { get; set; }
        public string? PAN { get; set; }
        public string? ContactPerson { get; set; }
        public string? Mobile { get; set; }
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? Pin { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public decimal? CreditLimit { get; set; }
        /// <summary>Null = the Finance Settings default, 1 Warn, 2 Block.</summary>
        public int? CreditLimitMode { get; set; }
        /// <summary>Parties: the price list of the party (page 24, ProjectDB 87); null = the default list, else the item's rate.</summary>
        public int? PriceListId { get; set; }
        public string? PriceListName { get; set; }
        /// <summary>Parties (ProjectDB 92): how sales to them are taxed: null / 1 Normal, 2 Export under LUT, 3 Export with IGST,
        /// 4 SEZ under LUT, 5 SEZ with IGST, 6 Deemed export, 7 Merchant export.</summary>
        public int? GstSupplyType { get; set; }
        /// <summary>The party deducts GST TDS (Government, local body, PSU).</summary>
        public bool GstTds { get; set; }
        /// <summary>An overseas party (registration 7, state 96).</summary>
        public string? Country { get; set; }
        public string? BankName { get; set; }
        public string? AccountNo { get; set; }
        public string? Ifsc { get; set; }
        public string? BankBranch { get; set; }
        /// <summary>1 CGST, 2 SGST, 3 IGST, 4 Cess, 5 TDS, 6 TCS, 9 Other.</summary>
        public int? TaxType { get; set; }
        /// <summary>1 Output (sales), 2 Input (purchases).</summary>
        public int? TaxSide { get; set; }
        public decimal? TaxRate { get; set; }
        /// <summary>Openings (and later voucher lines) by 0 branch only, 1 cost centre, 2 project.</summary>
        public int TrackBy { get; set; }
        /// <summary>dbo.Customers: set by Finance (Create ledgers, or Create ledger on the customer), never by the form.</summary>
        public int? CustomerId { get; set; }
        /// <summary>The linked customer, shown on the form; its contact fields come from the customer.</summary>
        public string? CustomerName { get; set; }
        public string? CustomerMobile { get; set; }
        public bool IsSystem { get; set; }
        public string? SystemKey { get; set; }
        public string? Notes { get; set; }
        public bool IsActive { get; set; } = true;
        public DateTime? CreatedAt { get; set; }
        public DateTime? ModifiedAt { get; set; }
        public List<LedgerOpeningDto> Openings { get; set; } = new();
        public List<PartyAddressDto> Addresses { get; set; } = new();
        /// <summary>Its custom field values (ProjectDB 71). Null on a save: the values are left as they are.</summary>
        public List<CustomValueDto>? CustomValues { get; set; }
        /// <summary>Read only: the balance per branch (openings plus vouchers) and the last vouchers (ProjectDB 72). Not saved.</summary>
        public List<LedgerBranchBalanceDto>? Balances { get; set; }
        public List<LedgerVoucherRowDto>? LastVouchers { get; set; }
    }

    /// <summary>A ledger at one branch: Dr is plus, Cr is minus.</summary>
    public class LedgerBranchBalanceDto
    {
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public decimal Opening { get; set; }
        public decimal Balance { get; set; }
    }

    /// <summary>One of a ledger's last vouchers (its Balance card).</summary>
    public class LedgerVoucherRowDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? LocationName { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
    }

    // =========================================================================
    // Customer ledgers (F1.7): ProjectDB/66_Finance_Customer_Ledgers.sql
    // =========================================================================

    /// <summary>Finance Settings › Parties &amp; credit › Customer ledgers.</summary>
    public class CustomerLedgerSummaryDto
    {
        public int Customers { get; set; }
        public int WithLedger { get; set; }
        /// <summary>Billing customers that Create ledgers would make now.</summary>
        public int Ready { get; set; }
        /// <summary>Billing customers whose name is already a ledger: the user types another.</summary>
        public int NeedName { get; set; }
        /// <summary>Portal / service-only customers: their ledger comes when first used in Finance.</summary>
        public int OnFirstUse { get; set; }
        public List<CustomerLedgerClashDto> Clashes { get; set; } = new();
    }

    public class CustomerLedgerClashDto
    {
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? MobileNumber { get; set; }
        public string? City { get; set; }
        public int TakenByLedgerId { get; set; }
        public string TakenByName { get; set; } = string.Empty;
        /// <summary>customer, supplier or ledger.</summary>
        public string TakenByKind { get; set; } = "ledger";
        public string? TakenByCity { get; set; }
    }

    public class CustomerLedgerCreateDto
    {
        /// <summary>The ledger's name; empty: the customer's name.</summary>
        public string? Name { get; set; }
    }

    /// <summary>The answer of Create ledger. NameTaken: the screen asks for another name.</summary>
    public class CustomerLedgerResultDto
    {
        public int LedgerId { get; set; }
        public bool NameTaken { get; set; }
        public string? TakenBy { get; set; }
    }

    /// <summary>Customers › History: show the Finance tab (Finance on and the user may see Finance ledgers), and may this user create a ledger.</summary>
    public class CustomerFinanceStatusDto
    {
        public bool Visible { get; set; }
        public bool CanCreate { get; set; }
    }

    /// <summary>Customers › History › Finance. Ledger is null while the customer has none.</summary>
    public class CustomerFinanceDto
    {
        public CustomerLedgerInfoDto? Ledger { get; set; }
        public List<CustomerBranchBalanceDto> Branches { get; set; } = new();
    }

    public class CustomerLedgerInfoDto
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string GroupName { get; set; } = string.Empty;
        public int? PartyRole { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public decimal? CreditLimit { get; set; }
        public int? CreditLimitMode { get; set; }
        public bool IsActive { get; set; }
        /// <summary>Dr is plus, Cr is minus: all branches.</summary>
        public decimal Balance { get; set; }
    }

    public class CustomerBranchBalanceDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        /// <summary>Dr is plus, Cr is minus.</summary>
        public decimal Opening { get; set; }
        public decimal Balance { get; set; }
    }
}
