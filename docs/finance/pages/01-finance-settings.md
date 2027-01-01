# Page 1: Finance Settings

TODO: F0.2, F0.3, F0.4, F0.4b, F0.14. Mock: `docs/mockups/finance-settings.html`.
Menu: Finance › Settings › Finance Settings. Who: Owner (others read-only or hidden by permission).

## Features

Left tab list (keyboard: Alt+1 … Alt+7, Ctrl+A save, Esc back). Each tab saves on its own; every change is audited (who, when, old → new).

1. **General**
   - Finance on/off (default off). Switching on is done in the Switch-on wizard (M7); here only Owner may switch off, with a warning.
   - Books start date, financial year (Apr–Mar default), list of years.
   - Decimal places: quantity (0–4), rate (2–4).
   - Invoice rounding: none / nearest 0.50 / nearest 1.
   - Voucher date default: today / last used date.
2. **Branches & GST**
   - One row per existing branch (Locations): GSTIN, legal name, trade name, state (auto from GSTIN), registration type (Regular / Composition / Unregistered), invoice address, PIN.
   - GSTIN format and checksum check; state code from the first two digits.
   - Head office marker (one branch).
3. **Cost centres & projects**
   - Tree: Branch › Cost centre › Project, with add, rename, deactivate.
   - Defaults (General / General) are marked and cannot be deactivated while they are the only one.
   - Project: code, name, optional customer (any active party ledger, searched as you type; ProjectDB 65), start / end date, status (Active / Closed).
   - Counts shown: with one project in the tenant, voucher screens hide the picker.
4. **Inventory**
   - Stock reduces on: Invoice (default) / Despatch.
   - Negative stock: Allow / Warn (default) / Block.
   - Default costing: Weighted average (default) / FIFO (items can override).
   - Track batches, expiry, serials: allowed (switched on per item).
5. **Parties & credit**
   - Credit limit: Warn (default) / Block.
   - Default credit days for new customers / suppliers.
   - Overdue warning on invoice: on/off.
6. **Numbering** (AVM-05, AVM-06, AVM-07)
   - Number parts built visually: prefix text, separator (/ - . none), branch code on/off, financial year format (27-28 / 2027-28 / 2728 / none), month on/off, digits (3–6), suffix text; parts reordered by drag and drop.
   - A grid of series per voucher type and branch: name, start no, restart (yearly / monthly / never), method (Automatic / Automatic with manual override / Manual), renumbering ON/OFF, prevent duplicates, default.
   - Live preview of the next number (`INV/HO/2728/0001`); the longest possible number over 16 characters blocks Save.
   - A series that restarts without the year (or month) in its number keeps its look in the period it began in (`fin.VoucherSeries.PlainOn`); in every other period the missing part is added by itself (`SI/27-28/0001`; `2728` when 27-28 would pass 16). The page shows the first number of the next period, with a warning when even that is over 16. A number typed by hand is passed over (ProjectDB 134).
   - Start number: a higher one moves the counter of the running year (month) forward at once, a lower one never moves it back and counts from the next period. The numbers left out get a reason in Voucher Number Gaps (ProjectDB 135).
   - Add series: any number per voucher type and branch (e.g. Sales: B2B, Retail, Export, Service, Counter 1, Counter 2), each with its own number sequence.
   - Default series per branch, and optionally per user (counter staff always bill in their own series).
   - On the Sales Invoice the series is chosen in the header (Alt+S cycles series); the number follows that series.
   - Back-dated entry is governed by user permissions (page "Users & permissions"), shown here as a note.
7. **Approvals & printing**
   - Approvals on/off; rules for Purchase Order, Purchase, Payment and Journal: an amount from X needs approval by role Y. Off = no voucher waits (the switch counts since ProjectDB 137; see page 59).
   - UPI ID and payee name for the QR on invoices; print template per voucher type (from the print template list).

Phone (390px): tab list becomes a dropdown at the top; forms stack in one column; the numbering grid becomes cards; the tree becomes an indented list.

## Table design

All tables in the tenant DB, schema `fin`, with `CompanyId INT NOT NULL`, `ProjectId INT NOT NULL` (tenancy constant), the RLS policy, and `CreatedBy, CreatedAt, ModifiedBy, ModifiedAt`. Script: `ProjectDB/62_Finance_Foundation.sql` (additive, re-runnable).

### dbo.Locations (new columns, all NULL-able, nothing existing changes)

| Column | Type | Note |
|---|---|---|
| GSTIN | CHAR(15) NULL | unique per tenant when set |
| GstRegType | TINYINT NULL | 1 Regular, 2 Composition, 3 Unregistered |
| LegalName | NVARCHAR(200) NULL | |
| TradeName | NVARCHAR(200) NULL | |
| StateCode | CHAR(2) NULL | from GSTIN or chosen |
| InvoiceAddress | NVARCHAR(500) NULL | |
| InvoicePin | VARCHAR(10) NULL | |
| IsHeadOffice | BIT NOT NULL DEFAULT 0 | one per tenant (filtered unique index) |
| (existing) LocationCode | | the short branch code used in voucher numbers (HO, CLT); at most 5 for Finance (checked by the API), unique per tenant; edited in Branches & GST. No new column. |

### fin.Setting

| Column | Type | Note |
|---|---|---|
| SettingId | INT IDENTITY PK | |
| LocationId | INT NOT NULL DEFAULT 0 | 0 = whole tenant; a branch id = branch override |
| SettingKey | VARCHAR(60) NOT NULL | e.g. `Finance.Enabled`, `Books.StartDate`, `Stock.ReduceOn`, `Stock.Negative`, `Stock.Costing`, `Party.CreditLimitMode`, `Party.DefaultCreditDays`, `Approval.Enabled`, `Print.UpiId`, `Print.UpiName`, `Qty.Decimals`, `Rate.Decimals`, `Invoice.Rounding`, `Voucher.DateDefault` |
| SettingValue | NVARCHAR(400) NOT NULL | typed by the API |
| Unique | (CompanyId, LocationId, SettingKey) | |

Read once per request and cached in the API per tenant (cleared on save).

### fin.FinancialYear

| Column | Type | Note |
|---|---|---|
| FinYearId | INT IDENTITY PK | |
| Name | VARCHAR(9) | `2026-27` |
| StartDate / EndDate | DATE | no overlap (checked in proc) |
| IsBooksStartYear | BIT | |

### fin.CostCentre

| Column | Type | Note |
|---|---|---|
| CostCentreId | INT IDENTITY PK | |
| LocationId | INT NOT NULL | branch, FK dbo.Locations |
| Code | VARCHAR(20) NULL | |
| Name | NVARCHAR(100) NOT NULL | unique per branch |
| IsDefault | BIT NOT NULL | one per branch |
| IsActive | BIT NOT NULL DEFAULT 1 | |
| Index | (CompanyId, LocationId, IsActive) | |

### fin.Project

| Column | Type | Note |
|---|---|---|
| FinProjectId | INT IDENTITY PK | name avoids the tenancy `ProjectId` |
| CostCentreId | INT NOT NULL | FK |
| LocationId | INT NOT NULL | copied from the cost centre so reports filter without a join |
| Code | VARCHAR(20) NULL | |
| Name | NVARCHAR(150) NOT NULL | unique per cost centre |
| CustomerLedgerId | INT NULL | linked later (M1) |
| StartDate / EndDate | DATE NULL | |
| Status | TINYINT | 1 Active, 2 Closed (closed: no new vouchers, warning) |
| IsDefault | BIT NOT NULL | one per cost centre |
| IsActive | BIT NOT NULL DEFAULT 1 | |
| Index | (CompanyId, IsActive) INCLUDE (Name, CostCentreId, LocationId) | fast picker |

### fin.VoucherType (seeded; screens come later, needed now for numbering)

| Column | Type | Note |
|---|---|---|
| VoucherTypeId | SMALLINT PK | fixed ids: 1 Sales, 2 Purchase, 3 Receipt, 4 Payment, 5 Journal, 6 Contra, 7 Credit Note, 8 Debit Note, 9 Sales Order, 10 Purchase Order, 11 Delivery Note, 12 Receipt Note, 13 Stock Journal, 14 Physical Stock, 15 Branch Transfer Out, 16 Branch Transfer In, 17 Job Work Out, 18 Job Work In, 19 Proforma, 20 Godown Transfer |
| Name, ShortCode | | `SI`, `PI`, `RV`… |
| HasItems, StockEffect, PostsLedger, IsGstDocument | BIT / TINYINT | |

### fin.VoucherSeries

| Column | Type | Note |
|---|---|---|
| SeriesId | INT IDENTITY PK | |
| VoucherTypeId | SMALLINT NOT NULL | |
| LocationId | INT NOT NULL | branch |
| Name | NVARCHAR(60) | `B2B`, `Retail` |
| PrefixText | NVARCHAR(10) NULL | e.g. INV |
| SuffixText | NVARCHAR(10) NULL | |
| Separator | NCHAR(1) NULL | '/', '-', '.', or NULL = none |
| IncludeBranch | BIT | uses the branch code (dbo.Locations.LocationCode) |
| FyFormat | TINYINT | 0 none, 1 '27-28', 2 '2027-28', 3 '2728' |
| IncludeMonth | BIT | 'MM' |
| PartOrder | VARCHAR(20) | order of parts, default 'P,B,Y,M,N,S' (Prefix, Branch, Year, Month, Number, Suffix); changed by drag and drop |
| Digits | TINYINT | zero padding 3–6, default 4 |
| StartNo | INT | default 1 |
| RestartOn | TINYINT | 0 never, 1 yearly, 2 monthly |
| Method | TINYINT | 1 Automatic, 2 Automatic + manual override, 3 Manual |
| RenumberOn | BIT | AVM-06 |
| PreventDuplicate | BIT | default 1 |
| IsDefault | BIT | one default per type and branch |
| AllowedRoleIds | VARCHAR(100) NULL | optional: only these roles may use the series |
| IsActive | BIT | |
| GST rule | | a GST document number (prefix + number + suffix) may be at most 16 characters: the series cannot be saved if the longest possible number is over 16 (blocked, not a warning) |

### fin.UserSeriesDefault

| Column | Type | Note |
|---|---|---|
| UserId, VoucherTypeId, LocationId | PK | |
| SeriesId | INT | the user's default series for that type and branch |

### fin.SeriesCounter

| Column | Type | Note |
|---|---|---|
| SeriesId, PeriodKey | PK | PeriodKey = `2026-27` or `2026-12` or `ALL` |
| LastNo | INT | taken with UPDLOCK in the voucher save transaction, so two users never get the same number |

### fin.ApprovalRule

| Column | Type | Note |
|---|---|---|
| ApprovalRuleId | INT IDENTITY PK | |
| VoucherTypeId | SMALLINT | |
| LocationId | INT | 0 = all branches |
| MinAmount | DECIMAL(18,2) | |
| ApproverRoleId | INT | |

### fin.MasterAudit (used by every master page from now on)

| Column | Type | Note |
|---|---|---|
| AuditId | BIGINT IDENTITY PK | |
| EntityName | VARCHAR(40) | `Setting`, `CostCentre`, `Project`, `VoucherSeries`, `Location`… |
| EntityId | INT | |
| Action | CHAR(1) | C, U, D |
| Changes | NVARCHAR(MAX) | JSON list of {field, old, new} |
| UserId, At, Ip | | |
| Index | (EntityName, EntityId, At) | |

### Defaults created

- New tenant (provisioning) and existing tenants (script, once per branch): cost centre **General** (default) and project **General** (default); one default series per voucher type per branch; settings rows with the defaults above; FY of today.
- Nothing is visible to users until Finance is switched on.

## API

`GET/PUT api/finance/settings/{tab}`, `GET/POST/PUT api/finance/structure/cost-centres|projects`, `GET/POST/PUT api/finance/series`, `GET api/finance/series/{id}/preview`. Owner only (tenant administrator, decided from the token); everyone with Finance can read; all scoped by tenant and branch access.

## Tests

- Defaults script runs twice without duplicates; existing tenant data untouched.
- GSTIN validation (format, checksum, state code).
- Only one default cost centre per branch, one default project per cost centre; the last active one cannot be deactivated.
- Series: number preview with tokens; a series whose number can exceed 16 characters is refused; two parallel saves never get the same number.
- Every save writes a MasterAudit row with old → new.
