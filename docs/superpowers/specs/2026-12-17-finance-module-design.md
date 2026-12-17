# Finance module (Accounting Phase 1): design

Date: 2026-12-17. Branch: `feature/accounting-phase-1`.
Inputs: the conversation of 2026-12-17 and the Munim study (`docs/requirements/Munim-Study.html`, sections 14 and 15).

## 1. Intent

Encryptz ERP gets a **Finance** application that competes with Tally and Munim.

- It must feel like Tally to an accountant: everything is a voucher, the Tally keys work, the whole module can be driven from the keyboard, and any entry can be edited or deleted at any time.
- Its screens must be much easier than Tally's: clearer layout, live balances, drill-down everywhere.
- It must stay fast on large data, work on desktop, tablet and 390px phones, and keep a full audit trail.
- It is part of the ERP, not a separate product. It shares the existing masters and adds the documents the ERP lacks, starting with the **Sales Invoice**, which does not exist today. Existing pages may be changed where Finance needs it.

Success: a Tally user moves a business over (masters, opening balances and bill-wise outstanding imported from Tally) and runs daily accounting, GST and stock from Finance with no reason to go back to Tally.

## 2. Goals

1. Double-entry accounting with Tally-style groups, ledgers and vouchers.
2. GST: HSN/SAC, CGST/SGST/IGST/cess per line, reverse charge, place of supply, GSTR-1 and GSTR-3B with JSON/Excel export.
3. Inventory: branch → godown stock, weighted average **and** FIFO costing, batch/expiry, serial numbers, negative-stock setting, BOM/manufacturing (stock journal), job work (DC Out / DC In), branch transfer with in-transit stock.
4. Four-level structure: **Tenant (one DB) → Branch → Cost Centre → Project**, with project-wise, cost-centre-wise, branch-wise and consolidated statements.
5. Edit and delete any voucher at any time, like Tally, with a full versioned audit.
6. Full keyboard operation with Tally's keys.
7. Performance targets (section 9).
8. Tally import (XML and Excel): masters, opening balances, bill-wise outstanding.
9. Banking: bank reconciliation (statement import and manual tick), cheque number/date/status.
10. TDS on payments (26Q report), cost centres, salesman on invoice, reverse charge, UPI QR on the printed invoice.
11. Roles (Owner, Accountant, Billing clerk, Viewer) with per-user overrides; optional approval for POs and other vouchers above an amount (off by default).

## 3. Non-goals for Phase 1 (planned for Phase 2)

e-Invoice and e-Way bill (fields are created now), multi-currency, budgets, cheque printing, WhatsApp reminders, import of past vouchers from Tally, payroll (a separate module), project budgets and milestone billing (the future Projects application).

## 4. Anti-goals: a failure even if it "works"

- Reports disagree with each other or with the dashboard (Munim problem 12).
- A return, edit or cancel silently removes an existing receipt/payment allocation (Munim lesson 1).
- A report takes many seconds or freezes the browser on a big tenant.
- An accountant has to reach for the mouse in a voucher.
- A change by a user cannot be traced (who, when, old value, new value).
- A live tenant (NNV) sees a change in behaviour before Finance is switched on for it.

## 5. Constraints

- One tenant = one database (ProjectDB). Every business row carries `CompanyId`, `ProjectId` (tenancy constant, TenantScopeId) and `LocationId` (branch), and every query filters on them (row-level security already uses ProjectId + LocationId).
- Stack: SQL Server stored procedures, .NET API (EncryptzAPI / EncryptzBL), Angular UI (encryptzUI).
- Scripts are additive and safe to re-run. Finance is off by default per tenant.
- Theme: navy #1b4a7a, sidebar #0f2d4a, red #d42b2b; no gradients, glass or blobs; full-width pages.
- Project rules in `CLAUDE.md` apply to every task (analysis and "go", mocks, tests, dev DB, both docs, browser verification).

## 6. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | **One voucher model for all types (Tally style).** Common header, item, charge, ledger-posting, stock and bill-allocation tables; voucher types are configuration. | One posting engine, one audit, one edit path, one report engine. Header columns are a superset, so some stay empty for some types. |
| B | A table set per document (SalesInvoice, PurchaseBill, ...) each posting into a GL table. | Simpler single forms, but edit/audit/recalculate/allocation logic repeats per type; bugs multiply with types. |
| C | Event sourcing. | Audit is natural, but it does not fit the stored-procedure stack, reports are harder, the team does not know it. |

The user chose A ("I also prefer Tally").

## 7. Decisions taken in the conversation

| # | Decision |
|---|---|
| D1 | Finance is part of the ERP. Customers become parties (customer and/or vendor). ProductMaster and spare parts become stock items. Existing pages change where needed. A **Finance** application tab with menu groups: Masters, Vouchers, Banking, Inventory, GST, Reports, Settings. |
| D2 | The Sales Invoice is new and built in Finance. Sales Order and Despatch get **Make Invoice**; Pending Invoices opens the new invoice screen. Service ticket payments (ComplaintPayments) post as Receipt vouchers. |
| D3 | GST fully in Phase 1 (see goals); e-Invoice / e-Way bill in Phase 2 with fields created now. |
| D4 | Inventory fully in Phase 1: branch + godown, in-transit transfer, weighted average and FIFO, serial, batch/expiry, negative stock Allow/Warn/Block, BOM/stock journal, job work. |
| D5 | Edit like Tally: no period lock. Any user with the **Edit posted vouchers** permission may edit or delete any date. Editing a voucher in a month whose GST return is marked filed shows a warning and lists the change under **GST amendments**. A deleted voucher's full copy stays in the audit; its number is never reused (gaps shown in a report). Per-user **back-dated days** limit (Tally security), unlimited by default. |
| D6 | Keyboard: Tally keys. F4 Contra, F5 Payment, F6 Receipt, F7 Journal, F8 Sales, F9 Purchase, Ctrl+F8 Credit Note, Ctrl+F9 Debit Note, Alt+C create master inline, Ctrl+A save, Esc back, Alt+D delete, Alt+2 duplicate, F2 date, Alt+F2 period, Ctrl+Enter alter master. |
| D7 | Tally import in Phase 1: masters, opening balances, bill-wise outstanding (XML and Excel). |
| D8 | Phase 1 scope table: BRS (import + manual), cheque details, cost centres, TDS, approvals (off by default), UPI QR, salesman, reverse charge, roles: yes. Cheque printing, TCS, multi-currency, budgets, WhatsApp: Phase 2. Payroll: not Finance. |
| D9 | Structure **Tenant → Branch → Cost Centre → Project**. Branch = existing `Locations`. On onboarding the tenant gets branch **HO**, cost centre **General**, project **General**. Existing tenants get one default cost centre + project per existing branch by script. |
| D10 | A voucher needs a project when the tenant has more than one; with one it is filled silently. One picker: choosing the project fills cost centre and branch ("HO › Service › ABC Hospital AMC"). The project is chosen on the header and copied to every line; journal and expense lines may override it per line (split a rent bill over projects). Every posting row stores BranchId, CostCentreId, FinProjectId. |
| D11 | Project-wise Trial Balance, P&L, Balance Sheet, ledger, daybook and stock; also cost-centre-wise, branch-wise and consolidated. Stock is held at branch → godown; material issued to a project is that project's cost. |
| D13 | Existing ERP Sales Order and Despatch stay where they are (no second Sales Order in Finance). Tenant setting **Stock reduces on: Invoice (default) / Despatch**. With Despatch, an invoice made from a despatch does not reduce stock again; a direct invoice always does. Once Finance is on, `fin.StockMove` is the only stock truth; `SpareParts.StockQuantity` is updated from it for the old screens. |
| D14 | Project-wise P&L is complete. Only the **branch-wise** Balance Sheet must balance (automatic inter-branch entries). A project / cost-centre Balance Sheet shows the postings tagged to it, with the untagged rest as one line "Common". |
| D15 | Finance starts from a **books start date**; nothing before it is converted. Openings: stock (item × godown × batch × serial, qty and rate), parties bill-wise with due dates, every other ledger Dr/Cr. Openings must balance or the difference goes to Suspense with a dashboard warning. |
| D16 | Branches may have different GSTINs. GSTR-1 / 3B are per GSTIN. A transfer between branches of different GSTINs is a tax invoice: CGST+SGST within a state, **IGST** across states (decided by place of supply, the same rule as sales). Same GSTIN: delivery challan. |
| D17 | Finance goes live for tenants only after accounting, stock, GST and reports are all ready (end of M5); before that only on dev/test tenants. |
| D18 | Several number series per voucher type (prefix, suffix, branch, FY reset), e.g. `HO/B2B/0001`, `HO/RT/0001`. Several item serial numbers per invoice line. |
| D19 | A customer is **one ledger for the whole tenant**; outstanding can be seen branch-wise. Vendors exist only as Finance ledgers (Sundry Creditors). |
| D20 | Finance is switched on/off for the **whole tenant**. Users of a branch without a Finance subscription do not see the Finance menu; consolidated reports still include that branch's figures. |
| D21 | GSTR-2A / GSTR-2B reconciliation (portal JSON import, match with purchases, ITC eligible to 3B) and **TCS** (sales, 27EQ) are Phase 1. |
| D22 | Every report and list works like Excel: column on/off and reorder, sort, per-column filters, totals follow the filter, saved per user. |
| D23 | **Renumbering** like Tally: a Renumber screen per series with drag and drop of any voucher and insert in between (Ctrl+I); numbers re-assigned in order; old → new number in the audit; warning in GST-filed months. This replaces the "never reuse a number" rule for deliberate renumbering; plain deletes still leave a gap until a renumber is run. |
| D24 | Voucher type conversion (single, from the register, bulk) between compatible types keeps postings, amounts, allocations and dimensions unchanged (AVM-03/12/14/25). Duplicate to dates and recurring entries with preview, warnings and batch undo (AVM-33). Every run carries a BatchId. |
| D25 | Numbering and reordering (AVM section C): numbering method per type and series; renumbering ON/OFF per series; insert, drag and drop, move to number, date resequence; every rearrangement is a draft session with impact preview → Finalize, Undo before finalize; new numbers continue from the last finalized number; cross-series numbering on conversion. Table fin.RenumberSession + fin.RenumberStep. |
| D26 | Chronological validation (AVM section D): a higher number must not have an earlier date within a series; errors in red and an error filter; finalize blocked while errors remain; rectification drafts saved and resumable; finalize & sequence lock up to a date/number (Owner unlock, audited). Table fin.SequenceLock. |
| D27 | Any party ledger can be used on both sides: sales to a supplier and purchase from a customer. Party role Customer / Supplier / Both decides only the default group and pickers ordering; set-off journal for receivable vs payable. |
| D28 | Receipt/Payment settle against invoices/bills **and** returns (credit/debit notes) and advances. When a settled document is edited down, cancelled or deleted, the payment/receipt is untouched; its allocation is reduced or removed and the excess becomes On Account, listed in an Unadjusted report and a Gateway warning for the accountant to clear. |
| D29 | AVM section B: advanced operations (renumber, lock/unlock, conversion, bulk, duplicate, recurring, batch undo, GST-month edit, delete) are separate permissions, Owner-only by default (AVM-04). Settings and permissions are per business = per tenant DB (AVM-30). |
| D12 | Header totals and line fields are typed columns (not EAV/JSON). Batch and serial are child tables of the item line. Charges are their own table. Voucher-type column layout is configuration. Tenant custom fields via a definition + value table. |

## 8. The design

### 8.1 Naming and placement

- All Finance objects live in schema **`fin`** of the tenant database (like `crm` and `consult`).
- The Finance project column is **`FinProjectId`**, so it is never confused with the tenancy `ProjectId`. UI text says "Project".
- Every `fin` business table carries `CompanyId`, `ProjectId`, `LocationId` like the rest of the tenant DB (for RLS) plus the Finance dimensions where they apply.
- Money `DECIMAL(18,2)`, quantity `DECIMAL(18,4)`, rate `DECIMAL(18,4)`, cost `DECIMAL(19,6)`.

### 8.2 Organisation

```
dbo.Locations (branch)  + GSTIN, state code, address for invoices (new columns)
fin.CostCentre          CostCentreId, LocationId, Name, Code, IsDefault, IsActive
fin.Project             FinProjectId, CostCentreId, Name, Code, Customer (optional), Start/End, IsDefault, IsActive
fin.FinancialYear       FY start/end per tenant (books start date)
```

### 8.3 Masters

```
fin.AccountGroup     Tally's 28 primary groups (fixed, seeded) + user sub-groups; Nature (Asset/Liability/Income/Expense), IsRevenue, AffectsGrossProfit, BS side
fin.Ledger           LedgerId, GroupId, Name, Alias, IsBillWise, CreditDays, CreditLimit + LimitMode (Warn/Block),
                     GSTIN, RegistrationType, StateCode, PAN, TDS section, Bank details, IsCostCentreApplicable,
                     CustomerId (link to dbo.Customers when the ledger is a customer/vendor), IsSystem, IsActive
fin.LedgerOpening    Ledger × Branch opening Dr/Cr (locked after save, editable with permission)
fin.OpeningBill      bill-wise openings (allowed at go-live)
fin.Address          several ship-to addresses per party
fin.Item             ItemId, links ProductMaster/SpareParts, Unit, AltUnit + conversion, HSN, GST rate, cess,
                     CostingMethod (Avg/FIFO), TrackBatch, TrackExpiry, TrackSerial, ReorderLevel, MRP, rates
fin.ItemGroup, fin.Unit (seeded with unique UQC codes), fin.Godown (per branch, one default), fin.PriceList
fin.TaxRate / fin.HsnMaster, fin.TdsSection
fin.Salesman
fin.CustomField + fin.CustomValue (tenant custom fields on masters and vouchers)
```

Seeded system ledgers: Cash, Cash Sales (walk-in), Cash Purchase, Sales, Purchase, Round Off, Input/Output CGST, SGST, IGST, Cess, TDS Payable, Suspense (opening difference), Profit & Loss A/c, Stock-in-hand.

Existing `dbo.Customers` stay as they are; a Finance ledger is created on demand (or by a one-time sync when Finance is switched on) and linked by `CustomerId`. The customer portal, tickets and sales keep working on `dbo.Customers` unchanged.

### 8.4 Vouchers (approach A)

```
fin.VoucherType        Sales, Purchase, Receipt, Payment, Journal, Contra, Credit Note, Debit Note,
                       Sales Order, Purchase Order, Delivery Note (DC), Receipt Note (GRN),
                       Stock Journal, Physical Stock, Branch Transfer Out/In, Job Work Out/In, Quotation link, Proforma
                       Flags: HasItems, StockEffect (In/Out/Both/None), PostsLedger, DefaultLedgerId, NeedsApproval
fin.VoucherTypeColumn  which grid columns, order, required (tenant column chooser)
fin.VoucherSeries      SeriesId, VoucherTypeId, LocationId, Prefix, Suffix, NextNo, FY reset, IsDefault
fin.Voucher            header: type, series, number, date, branch, cost centre, project, party, reference no/date,
                       place of supply, reverse charge, salesman, due date,
                       Gross, Discount, Taxable, Tax, Charges, RoundOff, Net (stored totals),
                       Narration, Status (Draft/Posted/Cancelled/PendingApproval), SourceVoucherId (direct parent),
                       Version, RowVersion, Created/Modified by and on
fin.VoucherItem        LineNo, Item, Description, Godown, Qty, FreeQty, Unit, Rate, Disc%, DiscAmt, Taxable,
                       GstRate, CGST, SGST, IGST, Cess, Amount, LedgerId, FinProjectId override, SourceLineId, PendingQty
fin.VoucherItemBatch   BatchNo, Mfg, Expiry, Qty, MRP
fin.VoucherItemSerial  SerialNo, WarrantyUpto
fin.VoucherCharge      ledger, amount, GST, before/after tax, apportion to items
fin.VoucherLedgerEntry for vouchers without items (Receipt, Payment, Journal, Contra) and the user-entered lines of others:
                       Ledger, Dr/Cr, Amount, cost centre / project override, cheque no/date/status, instrument, TDS
fin.VoucherGst         HSN-wise summary for GSTR
fin.VoucherExtra       e-way/transport/vehicle/e-invoice IRN (Phase 2 fields, 1:1)
```

**Postings (generated on save, never typed):**

```
fin.Posting            one row per ledger effect: VoucherId, Date, LedgerId, Dr, Cr,
                       LocationId, CostCentreId, FinProjectId   (the only source for every accounting report)
fin.StockMove          one row per stock effect: Item, Godown, Batch, Date, InQty, OutQty, Rate, Value (cost)
fin.BillRef            bill-wise: New Ref / Against Ref / Advance / On Account, amount, due date
fin.BillAllocation     receipt/payment/note ↔ bill links
fin.LedgerMonthBalance Ledger × Branch × CostCentre × Project × Month: Dr, Cr (maintained in the save transaction)
fin.StockMonthBalance  Item × Godown × Month: qty, value
```

**Save / edit / delete** (one stored procedure per action, one SQL transaction):
1. Check permission, back-dated days, credit limit, negative stock, approval rule.
2. On edit: write the full old voucher (header + lines + postings) as JSON to `fin.VoucherAudit` with version number, user, time, action, IP.
3. Write header and lines; delete old `Posting`/`StockMove`/`BillRef` rows of the voucher and generate new ones.
4. Adjust `LedgerMonthBalance` / `StockMonthBalance` by the difference.
5. If stock dates/qty/rates changed: insert a row into `fin.CostRecalcQueue (ItemId, GodownId, FromDate)`.
6. Allocations are kept on edit; outstanding is always computed from links (never stored as "open/closed" alone).
7. Delete = audit copy + soft delete; the number is not reused.
8. Optimistic concurrency with `RowVersion`: a second user editing the same voucher gets "changed by X, reload".

**Costing:** a background worker (hosted service in the API) takes the queue, recalculates average or FIFO cost from the date forward per item/godown, rewrites `StockMove.Value` and the COGS/stock postings, and updates the month balances. Screens show "Stock values updating" while the queue has rows for the tenant. Outward stock is always valued at cost.

### 8.5 Audit

- `fin.VoucherAudit` (JSON snapshot per version), `fin.MasterAudit` (field-level old/new for masters), both with user, time, action, IP, device.
- Audit screen: voucher history with a field-by-field compare of any two versions; master history; deleted vouchers list with restore view.
- Only real actions are logged (print is logged only when printed).

### 8.6 Reports

All accounting reports read `fin.Posting` and `fin.LedgerMonthBalance`; all stock reports read `fin.StockMove` and `fin.StockMonthBalance`. The dashboard uses the same procedures. Filters on every report: period, branch, cost centre, project (or consolidated).

Phase 1 report list: Trial Balance, P&L, Balance Sheet (fixed sides; loss shown against capital), Cash/Bank book, Ledger, Daybook (full double entry), Group summary, Receivables/Payables bill-wise with ageing, Party statement, Sales/Purchase registers, Stock summary, Stock item ledger, Batch/expiry, Serial tracking, Godown summary, Movement analysis, Reorder, Gross profit by item/invoice, Cost centre / project statements, GSTR-1, GSTR-3B, HSN summary, GST amendments, TDS 26Q, BRS, Cheque register, Voucher number gaps, Audit trail. Drill-down TB → group → ledger → voucher, and back with Esc.

### 8.7 Performance (targets)

- Up to 500,000 vouchers a year per tenant.
- Any report opens in under 2 seconds; voucher save under 300 ms; lists of 10,000+ rows scroll smoothly (virtual scroll, server paging).
- Means: month balance tables, covering indexes on `Posting (LedgerId, Date)` and `(FinProjectId, Date)`, `StockMove (ItemId, GodownId, Date)`, no cursors in posting procs, set-based recalculation, pagination by keyset, reports streamed to Excel on the server.
- A load-test script generates a 500k-voucher tenant on LocalDB and times every report (part of the test suite, run on demand).

### 8.8 UI

- **Voucher shell** (one Angular component): header block (type, number, date, project picker, party with live balance and credit), keyboard grid (Enter moves on, Alt+C creates a master, batch/serial popup on items that track them), charges, totals, narration, attachments, shortcut bar. Each voucher type is a config.
- Gateway page (Tally's "Gateway of Tally" made friendlier): search-everything box (Ctrl+K: ledgers, items, voucher numbers, amounts, reports), key list, recent vouchers.
- Reports: same chrome (period presets, filters, column chooser, saved views, export, print).
- Phone (390px): vouchers become a step form (header, items as cards, totals); reports as cards with drill-down. Not every voucher type must be comfortable on a phone; Sales, Receipt, Payment, Expense and all reports must be.

### 8.8b Settings (per tenant, all off by default unless said)

Finance on/off, books start date, GST registration per branch, negative stock mode, credit limit mode, costing method default, approvals, back-dated days per user, series per branch, number gaps, print templates, UPI ID for QR.

### 8.9 Permissions

Roles Owner, Accountant, Billing clerk, Viewer seeded; per-user overrides. Actions per voucher type: create, edit posted, delete, cancel, print, export, approve, back-date. Masters: create, alter, delete. Reports per group. Branch access reuses existing branch access.

### 8.10 Integration with existing ERP

- Sales Order / Despatch → **Make Invoice** (line-level conversion with pending qty; short-close).
- Pending Invoices → opens the Finance invoice.
- CRM Quotation → Sales Order (exists) → Invoice.
- Service tickets: ComplaintPayments → Receipt voucher; spare parts used on a job → stock issue to the ticket's project.
- Customers screen: a "Finance" tab (ledger balance, statement) when Finance is on.
- MainDB: Finance application, menus, permissions, plan feature flag.

## 9. Delivery order (milestones)

M0 Foundation (schema, settings, structure, defaults, menus, permissions, audit core) → M1 Masters → M2 Accounting vouchers (Journal, Contra, Receipt, Payment) + core reports (Daybook, Ledger, TB) → M3 Inventory masters + Purchase/Sales cycle + GST → M4 Inventory vouchers (stock journal/BOM, physical stock, transfer, job work) + costing worker → M5 Final statements, GST returns, TDS, banking/BRS → M6 ERP integration (Make Invoice, receipts from tickets) → M7 Tally import (**first go-live point, D17: integration and import are needed for a real tenant**) → M8 Performance hardening, load test, phone pass, docs.

The detailed task list is `docs/finance/TODO.md`.

## 10. Left to the builder (calls made, open to correction)

- Exact Tally group list and seeded ledger names (follow TallyPrime defaults).
- Despatch from the ERP posts a Delivery Note stock move only when the setting is Despatch (D13).
- Background worker implementation detail (hosted service with per-tenant queue polling).
- Index tuning after the load test.
- Exact print templates (reuse `38_Print_Template.sql` pattern).
