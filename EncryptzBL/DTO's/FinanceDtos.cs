using EncryptzBL.Common.Tenant;
using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Finance Settings (page 1): ProjectDB/62_Finance_Foundation.sql
    // =========================================================================

    /// <summary>Who is asking: only the owner (company admin) changes Finance Settings.</summary>
    public class FinanceMeDto
    {
        public int UserId { get; set; }
        public bool IsOwner { get; set; }
        public bool Enabled { get; set; }
        /// <summary>What the caller may do on Finance › Groups and Finance › Ledgers (MainDB 88). The save checks the same.</summary>
        public FinanceMenuRightsDto Groups { get; set; } = new();
        public FinanceMenuRightsDto Ledgers { get; set; } = new();
        /// <summary>Finance › Opening Balances (MainDB 89): Edit saves openings, split rows and party bills.</summary>
        public FinanceMenuRightsDto Openings { get; set; } = new();
        /// <summary>Finance › Units (MainDB 91): Create adds a unit, Edit changes or deactivates one.</summary>
        public FinanceMenuRightsDto Units { get; set; } = new();
        /// <summary>Finance › Godowns (MainDB 92): Create adds a godown, Edit changes, makes default or deactivates one.</summary>
        public FinanceMenuRightsDto Godowns { get; set; } = new();
        /// <summary>Finance › Salesman (MainDB 93): Create adds a salesman, Edit changes or deactivates one.</summary>
        public FinanceMenuRightsDto Salesman { get; set; } = new();
        /// <summary>Finance › Audit Trail (MainDB 94): View opens the page. The menu link is hidden without it.</summary>
        public FinanceMenuRightsDto AuditTrail { get; set; } = new();
        /// <summary>Finance › Journal (MainDB 95): View, Create, Edit, and Delete = cancel a journal.</summary>
        public FinanceMenuRightsDto Journal { get; set; } = new();
        /// <summary>Finance › Contra (MainDB 96): View, Create, Edit, and Delete = cancel a contra.</summary>
        public FinanceMenuRightsDto Contra { get; set; } = new();
        /// <summary>Finance › Receipt (MainDB 97): View, Create, Edit, and Delete = cancel a receipt.</summary>
        public FinanceMenuRightsDto Receipt { get; set; } = new();
        /// <summary>Finance › Payment (MainDB 98): View, Create, Edit, and Delete = cancel a payment.</summary>
        public FinanceMenuRightsDto Payment { get; set; } = new();
        /// <summary>Finance › Ledger Report (MainDB 99): View opens the report.</summary>
        public FinanceMenuRightsDto LedgerReport { get; set; } = new();
        /// <summary>Finance › Daybook (MainDB 100): View opens the report.</summary>
        public FinanceMenuRightsDto Daybook { get; set; } = new();
        /// <summary>Finance › Trial Balance (MainDB 101): View opens the report.</summary>
        public FinanceMenuRightsDto TrialBalance { get; set; } = new();
        /// <summary>Finance › Cash / Bank book (MainDB 102): View opens the report.</summary>
        public FinanceMenuRightsDto CashBank { get; set; } = new();
        /// <summary>Finance › Profit &amp; Loss (MainDB 103): View opens the report.</summary>
        public FinanceMenuRightsDto ProfitLoss { get; set; } = new();
        /// <summary>Finance › Balance Sheet (MainDB 104): View opens the report.</summary>
        public FinanceMenuRightsDto BalanceSheet { get; set; } = new();
        public FinanceMenuRightsDto VoucherRegister { get; set; } = new();
        /// <summary>Finance › Outstanding (MainDB 106): View opens the report.</summary>
        public FinanceMenuRightsDto Outstanding { get; set; } = new();
        /// <summary>Finance › Accounts (MainDB 107): View opens Group Summary and Group Vouchers.</summary>
        public FinanceMenuRightsDto Accounts { get; set; } = new();
        /// <summary>Finance › Credit Note (MainDB 108): View, Create, Edit, and Delete = cancel a credit note.</summary>
        public FinanceMenuRightsDto CreditNote { get; set; } = new();
        /// <summary>Finance › Debit Note (MainDB 108): View, Create, Edit, and Delete = cancel a debit note.</summary>
        public FinanceMenuRightsDto DebitNote { get; set; } = new();
        /// <summary>Finance › Recurring (MainDB 108): View the schedules and batches, Create a schedule or a duplicate run, Edit change / post, Delete undo a batch.</summary>
        public FinanceMenuRightsDto Recurring { get; set; } = new();
        /// <summary>Finance › HSN / SAC (MainDB 109): View the list; on an own list Create adds a code, Edit changes one or takes standard changes. Switching the list is for the owner.</summary>
        public FinanceMenuRightsDto Hsn { get; set; } = new();
        public FinanceMenuRightsDto Items { get; set; } = new();
        public FinanceMenuRightsDto ItemGroups { get; set; } = new();
        public FinanceMenuRightsDto PriceLists { get; set; } = new();
        public FinanceMenuRightsDto BooksLock { get; set; } = new();
        /// <summary>Finance › Purchase Order (MainDB 115).</summary>
        public FinanceMenuRightsDto PurchaseOrder { get; set; } = new();
        /// <summary>Finance › Goods Received (MainDB 116).</summary>
        public FinanceMenuRightsDto GoodsReceived { get; set; } = new();
        /// <summary>Finance › Purchase (MainDB 117).</summary>
        public FinanceMenuRightsDto Purchase { get; set; } = new();
        /// <summary>Finance › Purchase Return (MainDB 118).</summary>
        public FinanceMenuRightsDto PurchaseReturn { get; set; } = new();
        /// <summary>Finance › Sales Invoice (MainDB 119).</summary>
        public FinanceMenuRightsDto SalesInvoice { get; set; } = new();
        /// <summary>Finance › Delivery Note (MainDB 120).</summary>
        public FinanceMenuRightsDto DeliveryNote { get; set; } = new();
        /// <summary>Finance › Sales Return (MainDB 122).</summary>
        public FinanceMenuRightsDto SalesReturn { get; set; } = new();
        /// <summary>Finance › Reports › Sales Register (MainDB 123).</summary>
        public FinanceMenuRightsDto SalesRegister { get; set; } = new();
        /// <summary>Finance › Reports › Purchase Register (MainDB 123).</summary>
        public FinanceMenuRightsDto PurchaseRegister { get; set; } = new();
        /// <summary>Finance › Reports › Stock Summary (MainDB 124).</summary>
        public FinanceMenuRightsDto StockSummary { get; set; } = new();
        /// <summary>What stock costs, on the Stock Summary (MainDB 124); without it only quantities are sent.</summary>
        public FinanceMenuRightsDto StockValue { get; set; } = new();
        /// <summary>Finance › Inventory › Closing Stock (MainDB 125).</summary>
        public FinanceMenuRightsDto ClosingStock { get; set; } = new();
        /// <summary>Finance › Inventory › Physical Stock (MainDB 126): Edit also adjusts the stock.</summary>
        public FinanceMenuRightsDto PhysicalStock { get; set; } = new();
        public FinanceMenuRightsDto GodownTransfer { get; set; } = new();
        public FinanceMenuRightsDto StockJournal { get; set; } = new();
        public FinanceMenuRightsDto Bom { get; set; } = new();
        public FinanceMenuRightsDto BranchTransfer { get; set; } = new();
        public FinanceMenuRightsDto JobWork { get; set; } = new();
        /// <summary>Finance › Inventory › Project Material (MainDB 136).</summary>
        public FinanceMenuRightsDto ProjectMaterial { get; set; } = new();
        /// <summary>Finance › Reports › Project Statement (MainDB 137).</summary>
        public FinanceMenuRightsDto ProjectStatement { get; set; } = new();
        /// <summary>Finance › GST & TDS › GSTR-1 (MainDB 138): View the return and its files, Edit a shipping bill.</summary>
        public FinanceMenuRightsDto Gstr1 { get; set; } = new();
        public FinanceMenuRightsDto Gstr3b { get; set; } = new();
        /// <summary>Filed Returns (MainDB 140): edit marks a return filed or a change reported.</summary>
        public FinanceMenuRightsDto GstFiled { get; set; } = new();
        /// <summary>HSN Summary (MainDB 141).</summary>
        public FinanceMenuRightsDto HsnSummary { get; set; } = new();
        /// <summary>GSTR-2B Reconciliation (MainDB 142): create imports a file, edit matches and accepts.</summary>
        public FinanceMenuRightsDto Gstr2b { get; set; } = new();
        /// <summary>Bank Reconciliation (MainDB 143): create imports a statement, edit clears, matches and changes templates.</summary>
        public FinanceMenuRightsDto BankRec { get; set; } = new();
        /// <summary>Cheque Register (MainDB 144): create enters a bounce, delete undoes one.</summary>
        public FinanceMenuRightsDto Cheques { get; set; } = new();
        /// <summary>Voucher Number Gaps (MainDB 145): create writes a reason.</summary>
        public FinanceMenuRightsDto NumberGaps { get; set; } = new();
        /// <summary>Finance › Reports › Batch / Expiry (MainDB 132).</summary>
        public FinanceMenuRightsDto BatchExpiry { get; set; } = new();
        /// <summary>Finance › Reports › Serial Tracking (MainDB 133).</summary>
        public FinanceMenuRightsDto SerialTracking { get; set; } = new();
        /// <summary>Finance › Reports › Stock Analysis (MainDB 134): View opens it, Edit sets the reorder level of a branch.</summary>
        public FinanceMenuRightsDto StockAnalysis { get; set; } = new();
        /// <summary>Finance › Reports › Gross Profit (MainDB 135).</summary>
        public FinanceMenuRightsDto GrossProfit { get; set; } = new();
        /// <summary>Books lock (ProjectDB 91): no voucher dated on or before this day is added, changed or cancelled. Null = no lock.</summary>
        public DateTime? LockedUpTo { get; set; }
        /// <summary>How Finance looks for this person (MainDB 121, kept against the person): navy, teal, light or dark.</summary>
        public string Theme { get; set; } = FinanceThemeRules.Default;
    }

    /// <summary>PUT api/finance/me/theme</summary>
    public class FinanceThemeDto
    {
        public string? Theme { get; set; }
    }

    /// <summary>The Finance themes a person may choose (MainDB 121, key Finance.Theme).</summary>
    public static class FinanceThemeRules
    {
        public const string Key = "Finance.Theme";
        public const string Default = "navy";
        public static readonly string[] All = { "navy", "teal", "light", "dark" };

        /// <summary>A known theme in lower case, or null when the value is not one of them.</summary>
        public static string? Parse(string? value)
        {
            var v = value?.Trim().ToLowerInvariant();
            return v != null && Array.IndexOf(All, v) >= 0 ? v : null;
        }

        /// <summary>What a stored value shows: an unknown or missing value shows the default.</summary>
        public static string OrDefault(string? stored) => Parse(stored) ?? Default;
    }

    /// <summary>Open (View), add (Create) and change or deactivate (Edit) on one Finance page.</summary>
    public class FinanceMenuRightsDto
    {
        public bool View { get; set; }
        public bool Create { get; set; }
        public bool Edit { get; set; }
        /// <summary>The fourth tick (Delete in Users &amp; Roles): on vouchers it cancels.</summary>
        public bool Delete { get; set; }

        /// <summary>As MenuRightFilter decides: a page outside the plan is closed; the tenant admin may do all; else the ticks.</summary>
        public static FinanceMenuRightsDto Of(global::EncryptzBL.Infrastructure.User.Modules.UserMenuRights rights, string path)
        {
            var key = MenuRightRules.NormalizePath(path);
            if (rights.OutsidePlan.Contains(key)) return new();
            if (rights.FullAccess) return new() { View = true, Create = true, Edit = true, Delete = true };
            rights.Rows.TryGetValue(key, out var row);
            return new() { View = MenuRightRules.Has(row, MenuRightKind.View), Create = MenuRightRules.Has(row, MenuRightKind.Create), Edit = MenuRightRules.Has(row, MenuRightKind.Edit), Delete = MenuRightRules.Has(row, MenuRightKind.Delete) };
        }
    }

    public class FinanceSettingsDto
    {
        /// <summary>Key → value, e.g. "Stock.Negative" → "Warn".</summary>
        public Dictionary<string, string> Values { get; set; } = new();
        public List<FinancialYearDto> Years { get; set; } = new();
        public string? LastChangedBy { get; set; }
        public DateTime? LastChangedAt { get; set; }
    }

    /// <summary>The settings of one tab to save (only keys that are sent are changed).</summary>
    public class FinanceSettingsSaveDto
    {
        public Dictionary<string, string> Values { get; set; } = new();
    }

    public class FinancialYearDto
    {
        public int FinYearId { get; set; }
        public string Name { get; set; } = string.Empty;
        public DateTime StartDate { get; set; }
        public DateTime EndDate { get; set; }
        public bool IsBooksStartYear { get; set; }
    }

    public class FinanceBranchDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        /// <summary>Short code used in voucher numbers (HO, CLT); dbo.Locations.LocationCode.</summary>
        public string? LocationCode { get; set; }
        public bool IsActive { get; set; }
        public bool IsHeadOffice { get; set; }
        public string? GSTIN { get; set; }
        /// <summary>1 Regular, 2 Composition, 3 Unregistered.</summary>
        public int? GstRegType { get; set; }
        public string? LegalName { get; set; }
        public string? TradeName { get; set; }
        public string? StateCode { get; set; }
        public string? InvoiceAddress { get; set; }
        public string? InvoicePin { get; set; }
        /// <summary>The LUT / bond for exports and SEZ without IGST (ProjectDB 92): the one valid today, else the latest.
        /// A save with a new Valid from adds a period; the same Valid from changes it. Empty ARN = no change.</summary>
        public string? LutArn { get; set; }
        public DateTime? LutFrom { get; set; }
        public DateTime? LutTo { get; set; }
    }

    /// <summary>What a print shows of the branch it is of (dbo.Locations).</summary>
    public class PrintBranchDto
    {
        public string LocationName { get; set; } = "";
        public bool IsHeadOffice { get; set; }
        public string? LegalName { get; set; }
        public string? GSTIN { get; set; }
        public int? GstRegType { get; set; }
        public string? InvoiceAddress { get; set; }
        public string? InvoicePin { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
    }

    /// <summary>A row of fin.BranchLut.</summary>
    public class BranchLutDto
    {
        public int LutId { get; set; }
        public int LocationId { get; set; }
        public string Arn { get; set; } = "";
        public DateTime ValidFrom { get; set; }
        public DateTime ValidTo { get; set; }
    }

    public class CostCentreDto
    {
        public int CostCentreId { get; set; }
        public int LocationId { get; set; }
        public string? Code { get; set; }
        public string Name { get; set; } = string.Empty;
        public bool IsDefault { get; set; }
        public bool IsActive { get; set; } = true;
    }

    public class FinProjectDto
    {
        public int FinProjectId { get; set; }
        public int CostCentreId { get; set; }
        public int LocationId { get; set; }
        public string? Code { get; set; }
        public string Name { get; set; } = string.Empty;
        public int? CustomerLedgerId { get; set; }
        /// <summary>The customer ledger's name (read only; ProjectDB 65).</summary>
        public string? CustomerName { get; set; }
        public DateTime? StartDate { get; set; }
        public DateTime? EndDate { get; set; }
        /// <summary>1 Active, 2 Closed.</summary>
        public int Status { get; set; } = 1;
        public bool IsDefault { get; set; }
        public bool IsActive { get; set; } = true;
    }

    public class FinanceStructureDto
    {
        public List<FinanceBranchDto> Branches { get; set; } = new();
        public List<CostCentreDto> CostCentres { get; set; } = new();
        public List<FinProjectDto> Projects { get; set; } = new();
    }

    public class VoucherSeriesDto
    {
        public int SeriesId { get; set; }
        public int VoucherTypeId { get; set; }
        public string VoucherTypeName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        public string? LocationCode { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? PrefixText { get; set; }
        public string? SuffixText { get; set; }
        public string? Separator { get; set; }
        public bool IncludeBranch { get; set; }
        /// <summary>0 none, 1 27-28, 2 2027-28, 3 2728.</summary>
        public int FyFormat { get; set; }
        public bool IncludeMonth { get; set; }
        public string PartOrder { get; set; } = "P,B,Y,M,N,S";
        public int Digits { get; set; } = 4;
        public int StartNo { get; set; } = 1;
        /// <summary>0 never, 1 yearly, 2 monthly.</summary>
        public int RestartOn { get; set; } = 1;
        /// <summary>A day of the period whose numbers keep their look; in any other period the year (month) is added when it is not in the number.</summary>
        public DateTime? PlainOn { get; set; }
        /// <summary>1 automatic, 2 automatic + manual override, 3 manual.</summary>
        public int Method { get; set; } = 1;
        public bool RenumberOn { get; set; } = true;
        public bool PreventDuplicate { get; set; } = true;
        public string? AllowedRoleIds { get; set; }
        public bool IsDefault { get; set; }
        public bool IsActive { get; set; } = true;
        public int LastNo { get; set; }
        /// <summary>Filled by the API: the next number as it will look today.</summary>
        public string NextNumber { get; set; } = string.Empty;
    }

    public class UserSeriesDefaultDto
    {
        public int UserId { get; set; }
        public int VoucherTypeId { get; set; }
        public int LocationId { get; set; }
        public int? SeriesId { get; set; }
        public string? FullName { get; set; }
    }

    public class VoucherSeriesListDto
    {
        public List<VoucherSeriesDto> Series { get; set; } = new();
        public List<UserSeriesDefaultDto> UserDefaults { get; set; } = new();
        public List<VoucherTypeDto> Types { get; set; } = new();
        public List<FinanceUserDto> Users { get; set; } = new();
        public List<FinanceRoleDto> Roles { get; set; } = new();
    }

    public class FinanceUserDto
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = string.Empty;
    }

    public class FinanceRoleDto
    {
        public int RoleId { get; set; }
        public string RoleName { get; set; } = string.Empty;
    }

    public class VoucherTypeDto
    {
        public int VoucherTypeId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string ShortCode { get; set; } = string.Empty;
    }

    /// <summary>The number a series would give, and whether it fits the GST limit.</summary>
    public class SeriesPreviewDto
    {
        public string NextNumber { get; set; } = string.Empty;
        public int Length { get; set; }
        public int LongestLength { get; set; }
        public int MaxLength { get; set; }
        public string? Problem { get; set; }
    }

    public class ApprovalRuleDto
    {
        public int ApprovalRuleId { get; set; }
        public int VoucherTypeId { get; set; }
        public string VoucherTypeName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public decimal MinAmount { get; set; }
        public int ApproverRoleId { get; set; }
        public bool IsActive { get; set; } = true;
    }

    public class FinanceAuditDto
    {
        public long AuditId { get; set; }
        public string EntityName { get; set; } = string.Empty;
        public int EntityId { get; set; }
        public string Action { get; set; } = string.Empty;
        /// <summary>JSON [{ "field", "old", "new" }].</summary>
        public string Changes { get; set; } = "[]";
        public string? UserName { get; set; }
        public DateTime At { get; set; }
    }
}
