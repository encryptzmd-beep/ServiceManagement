# Page 2: Account Groups & Ledgers

TODO: Account groups seed, Groups screen, System ledgers seed, Ledger create/alter, Party works both ways, Ledger list.
Mock: `docs/mockups/finance-groups-ledgers.html`.
Menu: Finance › Masters › Ledgers (Alt+L) and Finance › Masters › Groups. Who: Owner and Accountant (create / alter / deactivate); everyone with Finance can view.

## Features

### Ledgers (list)
- One grid of all ledgers: name, group, type (Party / Bank / Cash / Tax / Sales / Purchase / Expense / Income / Other), GSTIN, closing balance (Dr/Cr; 0.00 until vouchers exist), status.
- Group filter (tree dropdown), type chips (All · Parties · Bank & cash · Tax · Income · Expense), search on name, alias, GSTIN, mobile.
- Keyboard: ↑ ↓ move, Enter opens, Alt+N new, Ctrl+F find; PgUp / PgDn move between ledgers when one is open.
- Excel-like columns (on/off, sort, filter) come with the shared grid later; this page has sort on every column now.
- Export to Excel.
- 📱 Cards: name, group, balance.

### Ledger (create / alter): one form, fields follow the group
- Always: name (unique per tenant), alias, group (picker shows the tree path, e.g. Current Liabilities › Sundry Creditors), notes, active.
- **Party** (group under Sundry Debtors or Sundry Creditors): role Customer / Supplier / Both (a supplier can also be sold to); a "GST registered" tick (off: no GST card, only the state in the address card; on: GSTIN with check-digit check, registration Regular / Composition / SEZ, state and PAN from the GSTIN); the group box is a search over the group path (↑ ↓ Enter); contact person, mobile, e-mail; billing address + PIN; bill-wise on (default for parties), credit days, credit limit with Warn / Block (default from Finance Settings); ship-to addresses (any number).
- **Bank** (Bank Accounts / Bank OD): bank name, account number, IFSC, branch.
- **Tax** (Duties & Taxes): tax type CGST / SGST / IGST / Cess / TDS / TCS / Other; side Both (default), Output or Input. No rate (2026-12-19): GST comes from the item, TDS / TCS from the section.
- **Others** (sales, purchase, income, expense, assets, liabilities): only the common fields.
- **Opening balance** per branch: amount and Dr / Cr, as on the books start date (edited here until vouchers exist; bill-wise party openings are entered in the Opening Balances page).
- Right panel: live closing balance, last 5 vouchers (empty until vouchers exist), History (audit, field old → new).
- System ledgers (Cash, Round Off, GST ledgers …) can be renamed but not deleted or moved out of their group.
- A ledger is deactivated, never deleted. Deleting a ledger without vouchers comes with the vouchers (it needs the voucher check).
- Existing ERP customers are not copied now (that happens when Finance is switched on: separate task).

### Groups
- Tree of Tally's 28 groups (15 primary + 13 sub-groups) plus the tenant's own sub-groups, with the nature (Asset, Liability, Income, Expense) and the ledger count.
- Add a sub-group under any group: it takes the parent's nature and type. Rename, move to another parent (same nature only), deactivate when empty.
- The 28 seeded groups cannot be renamed, moved or deactivated.

### Keys
Alt+N new · Alt+E edit · Ctrl+A save · Alt+D deactivate · Esc discard · PgUp / PgDn previous / next ledger · Ctrl+F find · Alt+G group picker inside the form.

## Table design

Tenant database, schema `fin`, every table with `CompanyId`, audit columns (CreatedBy/At, ModifiedBy/At). Script `ProjectDB/63_Finance_Ledgers.sql` (additive, re-runnable).

### fin.AccountGroup

| Column | Type | Note |
|---|---|---|
| GroupId | INT IDENTITY PK | |
| SystemNo | TINYINT NULL | 1–28: which standard group (fixed meaning, unique per tenant); NULL = own sub-group |
| ParentGroupId | INT NULL | NULL = primary group |
| Name | NVARCHAR(100) | unique per tenant |
| Nature | TINYINT | 1 Asset, 2 Liability, 3 Income, 4 Expense |
| LedgerKind | TINYINT | the form its ledgers get: 0 Other, 1 Party, 2 Bank, 3 Cash, 4 Tax, 5 Sales, 6 Purchase, 7 Stock |
| AffectsGrossProfit | BIT | direct income/expense, sales, purchase (Trading account) |
| IsSystem | BIT | the 28 seeded groups |
| SortOrder | SMALLINT | Balance Sheet / P&L order |
| IsActive | BIT | |
| Index | (CompanyId, ParentGroupId) | tree |

### fin.Ledger

| Column | Type | Note |
|---|---|---|
| LedgerId | INT IDENTITY PK | |
| GroupId | INT NOT NULL | FK fin.AccountGroup |
| Name | NVARCHAR(150) | unique per tenant (filtered on active + inactive) |
| Alias | NVARCHAR(100) NULL | |
| PartyRole | TINYINT NULL | parties: 1 Customer, 2 Supplier, 3 Both |
| GSTIN | CHAR(15) NULL | |
| GstRegType | TINYINT NULL | 1 Regular, 2 Composition, 3 Unregistered, 4 Consumer, 5 SEZ |
| StateCode | CHAR(2) NULL | place of supply |
| PAN | CHAR(10) NULL | |
| ContactPerson, Mobile, Email | NVARCHAR | |
| Address, Pin | NVARCHAR(500), VARCHAR(10) | billing address |
| IsBillWise | BIT | default 1 for parties |
| CreditDays | SMALLINT NULL | |
| CreditLimit | DECIMAL(18,2) NULL | |
| CreditLimitMode | TINYINT NULL | NULL = Finance Settings default, 1 Warn, 2 Block |
| BankName, AccountNo, Ifsc, BankBranch | NVARCHAR | bank ledgers |
| TaxType | TINYINT NULL | 1 CGST, 2 SGST, 3 IGST, 4 Cess, 5 TDS, 6 TCS, 9 Other |
| TaxSide | TINYINT NULL | 1 Output (sales), 2 Input (purchases) |
| TaxRate | DECIMAL(6,3) NULL | not used since 2026-12-19 (kept, scripts only add) |
| CustomerId | INT NULL | link to dbo.Customers (later, when Finance is switched on) |
| IsSystem | BIT | seeded ledgers |
| SystemKey | VARCHAR(30) NULL | fixed code of a seeded ledger (CASH, ROUND_OFF, CGST …) so the engine finds it after a rename |
| Notes | NVARCHAR(500) NULL | |
| IsActive | BIT | |
| RowVer | ROWVERSION | a save on an older copy is refused |
| Indexes | (CompanyId, GroupId) INCLUDE (Name, IsActive); (CompanyId, GSTIN) filtered; (CompanyId, Mobile) filtered | pickers and search |

### fin.LedgerOpening

| Column | Type | Note |
|---|---|---|
| LedgerId, LocationId | PK | one opening per ledger per branch |
| Amount | DECIMAL(18,2) | |
| DrCr | CHAR(1) | D or C |

### fin.PartyAddress

| Column | Type | Note |
|---|---|---|
| AddressId | INT IDENTITY PK | |
| LedgerId | INT | |
| Label | NVARCHAR(60) | e.g. Site 2 |
| Address, Pin, StateCode, GSTIN | | ship-to; GSTIN when the place has its own |
| IsDefault | BIT | |

### Seeded
- 28 groups with fixed ids, nature, kind and gross-profit flag.
- System ledgers: Cash (Cash-in-Hand), Cash Sales and Cash Purchase (walk-in parties), Sales, Purchase, Round Off, Discount Allowed, Discount Received, CGST, SGST, IGST, Cess (one each, side Both), TDS Payable, TCS Payable, Suspense, Profit & Loss A/c, Opening Stock, Closing Stock (Stock-in-Hand).
- All audit through `fin.MasterAudit` (entity Group, Ledger).

## API

`GET api/finance/groups`, `POST api/finance/groups`, `GET api/finance/ledgers?search=&groupId=&filter=&inactive=&afterName=&take=` (keyset paging by name), `GET api/finance/ledgers/{id}`, `POST api/finance/ledgers` (with `version`; a save on an older copy is refused). History: `GET api/finance/audit/Ledger?id=`, `.../audit/Group?id=`. Excel export is done in the browser from the loaded rows.

Address: a ledger opens in the same page, `/finance/masters/ledgers?open=12` (or `?open=new`), so the list stays loaded. Built 2026-12-18.

## Tests

- Seed twice: still 28 groups and the same system ledgers; existing data untouched.
- Name unique per tenant; GSTIN check; PAN taken from the GSTIN; state from the GSTIN.
- A system group cannot be renamed, moved or deactivated; a sub-group cannot move to another nature.
- A system ledger cannot be deleted or moved out of its group.
- Party role Both: the ledger is offered on sales and purchase sides (checked when vouchers come).
- Every save writes a MasterAudit row; a save on an older copy (RowVer) is refused.
- 10,000 ledgers: list and search under 300 ms (keyset paging, index on name).
