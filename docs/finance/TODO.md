# Finance module: master task list

Spec: `docs/superpowers/specs/2026-12-17-finance-module-design.md` (decisions D1–D20).
Branch: `feature/accounting-phase-1`.

## How this list is used

- **Page by page only (user rule):** before any screen is built, its feature list, table design and mock (desktop, tablet, 390px) are shown and approved. One page at a time.
- Every task follows the project flow in `CLAUDE.md`: analysis → "go" (and mock approval for a screen) → build → tests → dev DB → docs (schema workbook + System-Workflow.html) → browser check (desktop + 390px where listed) → report.
- When a milestone starts, its code-level plan is written to `docs/superpowers/plans/YYYY-MM-DD-finance-mN-<name>.md`, and the tasks below are linked to it.
- Status marks, updated by Claude as work moves:
  - `[ ]` not started
  - `[~]` in progress
  - `[m]` mock approved
  - `[x]` done (only after the browser check passed, with the date)
- **Side menu collapsed by default** (user rule): icon rail with the main groups only; clicking an icon opens its sub-menu beside it (Munim-style flyout) with "+" quick create; Esc or opening a page closes it; "»" pins the full menu, remembered per user.
- **Fixed toolbar on every page** (user rule, reuse the shared `transaction-toolbar` of Sales Order / Quotation): New (Alt+N), Edit (Alt+E), Save (Ctrl+A), Print (Alt+P), Cancel/Delete (Alt+D), Previous (PgUp), Next (PgDn), Find (Ctrl+F); buttons not relevant to the page or mode are disabled; mode shown (New / Viewing / Editing).
- Every screen must have: Tally keys (D6), full keyboard operation, the project picker (D10), branch/cost-centre/project filters on reports, audit (8.5), permissions (8.9), and the theme.
- 📱 = must work at 390px.
- Go-live for real tenants only after M7 (D17).

## Progress

| Milestone | Tasks | Done | Partly done |
|---|---|---|---|
| M0 Foundation | 15 | 5 | 9 |
| M1 Masters | 18 | 14 | 3 |
| M2 Accounting vouchers + core reports | 19 | 10 | 4 |
| M3 Inventory masters, Purchase/Sales cycle, GST | 20 | 16 | 1 |
| M4 Inventory vouchers + costing | 12 | 11 | 1 |
| M5 Statements, GST returns, TDS, banking | 18 | 16 | 1 |
| M6 ERP integration | 8 | 0 | 0 |
| M7 Tally import (go-live point) | 7 | 0 | 0 |
| M8 Performance, phone pass, hardening | 8 | 0 | 0 |

---

## Issues from the deep test (28-12-2026)

Steps and expected results, by the same numbers: `docs/finance/TESTING-2026-12-28.md`. Fix the High ones first.

### High

- [x] **Issue 1.** Sales Invoice from a Delivery Note: GST charged twice when the item rate includes GST (59.00, not 50.00). _(fixed 2026-12-29, ProjectDB 109)_
- [x] **Issue 2.** Prints: seller GSTIN missing on the tax invoice and Credit Note; every branch prints the Koratty address. _(fixed 2026-12-29)_
- [x] **Issue 3.** View-only role cannot open Sales Invoice, Purchase, Receipt, Journal, Delivery Note, Goods Received ("Could not load Finance"); check the other voucher pages too. _(fixed 2026-12-29)_
- [x] **Issue 4.** Credit / Debit Notes without goods do not open from Daybook, Ledger, Group Vouchers (came with `cfd4ddc`). _(fixed 2026-12-29)_
- [x] **Issue 5.** Saves fail when several people save at once: one lock order for stock and financial year in all save procedures. _(fixed 2026-12-29, ProjectDB 110)_

### Medium

- [x] **Issue 6.** GST rate box on the voucher line for an item whose HSN has two rates (Sales Invoice, Purchase).
- [x] **Issue 7.** Items: an HSN typed but not picked is lost without a message. _(fixed 2026-12-29)_
- [x] **Issue 8.** Salesman and Godowns pages open on the header branch, not always Koratty. _(fixed 2026-12-29)_
- [x] **Issue 9.** Sales Return from two invoices: take each invoice's own lines off it; check Purchase Return for the same. _(fixed 2026-12-29, ProjectDB 111)_
- [x] **Issue 10.** Warning or refusal when an item, godown or customer with stock or a balance is deactivated. _(fixed 2026-12-29, ProjectDB 111)_
- [x] **Issue 11.** Ledger report, Bills tab: show "On account". _(fixed 2026-12-29, ProjectDB 111)_
- [x] **Issue 12.** Daybook: Enter opens a Purchase Order. _(fixed 2026-12-29)_
- [x] **Issue 13.** Esc and the "back to the report" bar on Purchase, Sales Invoice, Goods Received, Delivery Note. _(fixed 2026-12-29)_
- [x] **Issue 14.** F8 Sales and F9 Purchase in the reports and the Voucher Register. _(fixed 2026-12-29)_
- [x] **Issue 15.** Daybook: filter by every voucher type. _(fixed 2026-12-29)_
- [x] **Issue 16.** 📱 Sales Invoice: readable line form at 390px; the same on a new Delivery Note (seen 2026-12-29).

### Low

- [x] **Issue 17.** Find button does nothing in 13 places. _(fixed 2026-12-29)_
- [x] **Issue 18.** Sales Invoice list: status "To receive" with 0.00 for a customer who is not bill-wise. _(fixed 2026-12-29)_
- [x] **Issue 19.** Stock Summary: count a batch below zero as negative stock. _(fixed 2026-12-29)_
- [x] **Issue 20.** Daybook: keep the opened row selected after coming back from stock and transfer vouchers. _(fixed 2026-12-29)_
- [x] **Issue 21.** Sales Invoice: customer balance at the side is old after saving. _(fixed 2026-12-29)_
- [x] **Issue 22.** Old texts on Godowns, Items and Books Lock. _(fixed 2026-12-29)_
- [x] **Issue 23.** Purchase cancel message says the stock is taken out when it came in on a GRV. _(fixed 2026-12-29, ProjectDB 111)_
- [x] **Issue 24.** "HSN rate is not verified yet" shown after almost every save. _(fixed 2026-12-29)_
- [x] **Issue 25.** Outstanding table is cut at 1,536px. _(fixed 2026-12-29)_
- [x] **Issue 26.** Sales / Purchase Register prints: name the branch. _(fixed 2026-12-29)_
- [x] **Issue 27.** Ledger Excel file name has a time in it. _(fixed 2026-12-29)_
- [x] **Issue 28.** Sales Return through the API: an invoice line without the "rate includes GST" mark is credited 18% too much. _(fixed 2026-12-29, ProjectDB 111)_

### Still to test

- [ ] Changing Finance Settings, approvals, recurring vouchers at night.
- [ ] On the screens: BOM, price list, opening balance, receiving a branch transfer, saving a Purchase Return.
- [ ] Content of the Excel files; Teal, Light and Dark themes; average and FIFO cost worked out by hand.

## M0 Foundation

### Database and engine
- [~] **F0.1 Schema `fin` + tenancy columns.** _(2027-01-01: schema and tenant / branch columns are on the tables; open: row-level security on the `fin` tables (with F8.5) and folding the scripts into `New_Tenant_Database.sql`)_ Create schema `fin`. Pattern for every table: `CompanyId`, `ProjectId` (tenancy constant), `LocationId`, plus RLS. Script `ProjectDB/62_Finance_Foundation.sql` (additive, re-runnable). Fold it into `New_Tenant_Database.sql`.
- [x] **F0.2 Organisation tables.** _(done 2026-12-18)_ `fin.CostCentre`, `fin.Project` (`FinProjectId`), `fin.FinancialYear`. New `dbo.Locations` columns: GSTIN, StateCode, invoice address, IsHeadOffice.
- [x] **F0.3 Defaults on onboarding.** _(done 2026-12-18)_ New tenants get HO branch, General cost centre and General project (tenant provisioning). For existing tenants, a script adds one default cost centre and project per existing branch. Existing data is not changed (D9).
- [x] **F0.4 Finance settings table + API.** _(done 2026-12-18)_ `fin.Setting` (key/value, typed). Keys:
  - Finance on/off (default off)
  - books start date
  - stock reduces on Invoice/Despatch (D13)
  - negative stock Allow/Warn/Block
  - credit limit Warn/Block
  - default costing Avg/FIFO
  - approvals on/off
  - UPI ID
- [~] **F0.4b Numbering configuration (AVM-05, AVM-07).** Per voucher type and series: method Automatic / Automatic with manual override / Manual / None; prefix, suffix, width, start number, restart (yearly/monthly/never), branch; renumbering ON/OFF (AVM-06); prevent duplicates. Back-dated creation only for users with the back-date permission and within their back-dated days (AVM-07). Screen inside Finance Settings › Numbering.
- [~] **F0.5 Voucher core tables.** _(first part 2026-12-20, ProjectDB 72: `Voucher`, `VoucherLedgerEntry`, `Posting`, `LedgerMonthBalance`, `VoucherAudit`; item, batch, serial, charge, GST, stock and bill tables come with the inventory and party vouchers)_
  - Voucher and its parts: `fin.VoucherType`, `VoucherTypeColumn`, `VoucherSeries`, `Voucher`, `VoucherItem`, `VoucherItemBatch`, `VoucherItemSerial`, `VoucherCharge`, `VoucherLedgerEntry`, `VoucherGst`, `VoucherExtra`.
  - Generated rows: `Posting`, `StockMove`, `BillRef`, `BillAllocation`, `LedgerMonthBalance`, `StockMonthBalance`, `CostRecalcQueue`.
  - Indexes as in spec 8.7.
- [~] **F0.6 Posting engine procs.** _(2026-12-20: `sp_Voucher_Save` (create / edit, RowVersion check, series number never reused, FY created on demand, month-balance deltas) and `sp_Voucher_Cancel`, tested on a real database; delete is not offered: a voucher is cancelled, its number kept)_ `fin.sp_Voucher_Save` (create/edit), `fin.sp_Voucher_Delete`, `fin.sp_Voucher_Cancel`. All in one transaction (spec 8.4 steps 1–8). Includes the RowVersion concurrency check, the number series (never reused) and the month-balance deltas.
  - Tests: save, edit, delete, concurrency, balance always Dr = Cr, numbers never reused.
- [~] **F0.7 Audit core.** _(2026-12-20: `fin.VoucherAudit` JSON snapshot per version (C / U / X) with user, time, IP; device later)_ `fin.VoucherAudit` (JSON snapshot per version), `fin.MasterAudit` (field old/new). Written from the save procs. Records user, time, IP, device.
- [x] **F0.8 API skeleton.** _(in use by every Finance page: a voucher is refused while Finance is off, tenant and branch come from the token)_ `FinanceController` group, `IFinanceService`, DTOs. A Finance-on guard: when Finance is off, the API answers "not enabled". Tenant + branch scope is checked on every call.

### Application, menus, permissions (MainDB)
- [~] **F0.9 Finance application + menus.** _(2027-01-01: application and menus are built; plan and branch subscription gating still to be checked)_ MainDB script: Finance application. Menu groups:
  - Gateway
  - Masters
  - Vouchers
  - Banking
  - Inventory
  - GST
  - Reports
  - Audit
  - Settings
  - Plan feature flag, branch subscription gating (D20)
- [~] **F0.10 Roles and action permissions.** _(2027-01-01: View / Create / Edit / Delete per page, checked by the API; open: seeded roles and the separate rights below)_ Seed roles Owner, Accountant, Billing clerk, Viewer. Actions per voucher type: create, edit posted, delete, cancel, print, export, approve, back-date. Masters: create, alter, delete. Per-user overrides. Per-user back-dated days (D5).
  - [x] Masters, first part (2026-12-18): Finance Groups and Finance Ledgers are menus in Settings › Roles (MainDB 88); Create adds, Edit changes / deactivates; the API checks the same ticks (MenuRight); a Finance-only user is mirrored into the tenant database. Finance Settings stays owner-only.
  - Advanced operations are separate permissions, off for every role except Owner (and Accountant where noted) (AVM-04): renumber / insert / drag-drop, finalize and lock sequence, unlock (Owner only), voucher type conversion, bulk conversion, duplicate to dates, recurring schedules, batch undo, edit in a GST-filed month, delete.
  - Every setting and permission belongs to one tenant (one business = one database), so each business keeps its own configuration independently (AVM-30); numbering and stock settings may also differ per branch where the setting says so.

### Shared UI
- [~] **F0.11 Finance shell + keyboard service.** _(2027-01-01: layout, menu, voucher keys and themes are built; Ctrl+K is Search everything; open: the key help overlay)_ Finance layout and a global key map: F4–F9, Ctrl+F8/F9, Alt+C, Ctrl+A, Esc, Alt+D, Alt+2, F2, Alt+F2, Ctrl+K. A key help overlay (`?`). Focus rules: Esc closes only the topmost popup.
- [~] **F0.12 Shared pickers.** Project picker ("HO › Service › ABC AMC"; hidden when there is only one), ledger picker with live balance, item picker with stock, all with Alt+C inline create. Keyboard-only. _(2026-12-20: Alt+C ledger create popup done on Journal, Godowns, Projects customer, Opening Balances)_
- [ ] **F0.13 Shared grid.** Keyboard grid with virtual scroll and server paging, column chooser, saved views, Excel export, print. 📱 card mode.
- [x] 📱 **F0.14 Screen: Finance Settings.** _(done 2026-12-18)_ Mock → build. Tabs:
  - General: on/off, books start, FY
  - Structure: branches + GSTIN, cost centres, projects (tree with add/edit)
  - Inventory: stock reduces on, negative stock, costing
  - Parties: credit limit mode
  - Numbering: series per type and branch
  - Approvals
  - Printing: templates, UPI

## M1 Masters

- [x] 📱 **F1.1 Screen: Gateway (Finance home).** Built 2027-01-01 (page 60, no script). Contents (the search box is a task of its own, below):
  - voucher key list
  - recent vouchers
  - quick figures: cash, bank, receivable, payable (from the same report procs)
  - warnings: opening difference, negative cash, cost recalculation running
- [x] 📱 **F1.1b Search everything** (Ctrl+K: ledgers, items, voucher no, amount, reports). Built 2027-01-01 (page 61, ProjectDB 138, no new right): also serial numbers, GSTIN, mobile, bill and cheque numbers; only the branch chosen and what the person may view; asks before something unsaved is left.
- [x] **F1.2 Account groups seed.** Tally's 28 primary groups: fixed nature, BS side, gross-profit flag. _(done 2026-12-18)_
- [x] 📱 **F1.3 Screen: Groups (list + create/alter).** Tree view, sub-groups, keyboard. Primary groups are not editable. _(done 2026-12-18)_
- [x] **F1.4 System ledgers seed.** _(done 2026-12-18)_
  - Cash, Cash Sales, Cash Purchase, Sales, Purchase
  - Round Off
  - Input/Output CGST, SGST, IGST, Cess
  - TDS Payable
  - Suspense
  - P&L A/c
  - Stock-in-hand
- [~] 📱 **F1.5 Screen: Ledger create/alter.** One form whose fields follow the group nature: _(form done 2026-12-18; still open: TDS section (with TDS masters), cheque range (with banking); Alt+C from pickers done 2026-12-20 (popup over the page); bill-wise openings done 2026-12-19 in Opening Balances)_
  - Party: GSTIN, registration type, state, PAN, bill-wise, credit days, credit limit + mode, ship-to addresses, TDS section
  - Bank: account no, IFSC, branch, cheque range
  - Tax: type, rate
  - Opening balance per branch (bill-wise for parties)
  - Inline from any picker (Alt+C)
  - GSTIN format check and PAN derived from the GSTIN
- [~] **F1.5b Party works both ways.** A party ledger has a role Customer / Supplier / Both. Every sales-side voucher (invoice, credit note, receipt, DC, SO) accepts any party ledger, including suppliers (Sundry Creditors); every purchase-side voucher accepts customers too. Selling to a supplier needs no ERP customer record. A party's statement and outstanding show both sides; a set-off journal (receivable vs payable) settles them bill-wise. Tests: sale to a supplier, purchase from a customer, net-off. _(role Customer / Supplier / Both done 2026-12-18; the voucher side comes with the vouchers)_
- [x] 📱 **F1.6 Screen: Ledger list.** Search, group filter, balance column, multi-alter, keyboard open. Export. _(done 2026-12-18; multi-alter comes with the shared grid)_
- [x] **F1.7 Customer → ledger link.** When Finance is switched on: one-time sync of `dbo.Customers` to ledgers under Sundry Debtors (one per customer for the whole tenant, D19). New customers made in the ERP get a ledger on save. Customer screen: new "Finance" tab with balance and statement. _(done 2026-12-19, ProjectDB 66: ledgers for billing customers through Finance Settings › Parties › Create ledgers (owner); others when first used or through Customers › History › Finance › Create ledger; the user types a new name when the name is taken; the customer's contact, GSTIN and PAN follow the customer; Finance tab shows the balance per branch, the statement waits for vouchers)_
- [x] 📱 **F1.8 Screen: Cost centres + projects.** Tree Branch → Cost centre → Project, with create/alter/deactivate. A project's optional customer, start and end dates. A default cannot be deactivated while it is the only one. _(tree done 2026-12-18 in Finance Settings › Cost centres & projects; project customer (party ledger picker, ProjectDB 65) done 2026-12-19)_
- [x] 📱 **F1.9 Units seed (UQC) + screen.** _(done 2026-12-19, ProjectDB 67 + MainDB 91, page doc docs/finance/pages/04-units.md: 18 common units seeded; every unit maps to a GST UQC with a conversion (1 BAG50 = 50 KGS). Decided with the user: no compound units; an item has a base unit, any number of extra units with a conversion, and a reporting unit for GST returns (designed in the page doc, built with the Items page))_
- [x] 📱 **F1.10 Screen: Godowns.** Per branch, default godown, the "In transit" system godown per branch; setting Multiple godowns (off by default); job worker godowns name the party ledger. Page doc `pages/05-godowns.md`. ProjectDB 68, MainDB 92.
- [x] **F1.11 HSN/SAC + GST rate master.** Standard list in the platform console (22,609 codes, CBIC rates seeded as Not verified), rate changes by date, cess, Mark verified, Import Excel; tenants use the standard list (live) or their own list with Standard changes to take or ignore. _(done 2026-12-22, page 22: docs/finance/pages/22-hsn-sac.md; MainDB 109-110, ProjectDB 85)_
- [ ] **F1.12 TDS sections master** (seeded 194C, 194J, 194H, 194I, 194Q…). _(moved to Phase 2, decided 2026-12-21)_
- [x] 📱 **F1.13 Screen: Salesman.** Simple master; optional link to a user. _(done 2026-12-20, ProjectDB 69 + MainDB 93, page doc `pages/06-salesman.md`: salesmen per branch; optional code, mobile, e-mail; optional link to an ERP staff user, once per branch. Targets and commission planned later.)_
- [x] **F1.14 Custom fields.** `fin.CustomField` + `fin.CustomFieldValue` (ProjectDB 71). Finance Settings › Custom fields (owner only), ledgers only for now; the ledger form fills them under More details. Items and voucher types later. See pages/08-custom-fields.md.
- [~] 📱 **F1.15 Screen: Opening balances.** Ledger openings by branch, party bill-wise openings with due dates. Live difference shown; an unbalanced difference goes to Suspense with a dashboard warning (D15). _(page done 2026-12-19 with cost centre / project split (Track by on the ledger); still open: the Gateway warning tile (with the Gateway), Excel import (F7.4); stock openings done with F3.4)_
- [x] **F1.16 Master audit screen.** History per master with field-by-field compare. Built as Finance › Audit › Audit Trail (2026-12-20): every master change newest first, filters, Load more, Excel, Print; owner plus View on Finance Audit Trail (ProjectDB 70, MainDB 94). Page doc: `pages/07-audit-trail.md`.

## M2 Accounting vouchers + core reports

- [~] **F2.1 Voucher shell component.** _(2026-12-20: built with Journal: series, number given on save, date F2, branch, reference, lines, totals, narration with last ones, line narration Alt+L, side balance panel, History, cancel with reason, print with letterhead, conflict Reload, prev / next by number, list with period chips, Find, Excel; still open: party with credit / overdue, charges, attachments, Alt+2 duplicate, GST-filed month warning)_ Mock → build. Header:
  - type and series
  - number and date (F2)
  - project picker
  - party with balance, credit and overdue
  - reference
  Body:
  - grid by type config
  - charges, totals, narration, attachments
  - shortcut bar
  Behaviour:
  - Ctrl+A save, Alt+2 duplicate, Alt+D delete, cancel, print, prev/next in document-number order
  - "changed by X, reload" on a concurrency conflict
  - warning on edits in a GST-filed month (D5)
- [x] 📱 **F2.2 Screen: Receipt (F6).** _(done 2026-12-21, ProjectDB 74, MainDB 97: Received in cash / bank with mode, cheque no, date and drawn on; bill-wise panel with Against ref / New ref / Advance / On account; settled opening bills protected; cheque status comes with Banking)_ Ledger entries, bill-wise allocation grid (Against Ref / New Ref / Advance / On Account), cheque no/date/status, instrument, line-level project override.
- [x] 📱 **F2.3 Screen: Payment (F5).** _(2026-12-21, ProjectDB 75, MainDB 98: Paid from cash / bank with mode, cheque no / UTR and date; bill-wise panel on the Cr side (suppliers' bills, a customer's advance refunded), ADV/PV advances, print with signature lines; TDS on the line moved to Phase 2 with F1.12, decided 2026-12-21)_ Same as Receipt, plus TDS deduction on the line (section, rate, TDS ledger).
- [~] **F2.3b Settlement against invoices and returns.** _(2027-01-01: invoices, bills and returns are bill-wise and settled in Receipt / Payment; the rest of the list below still to be checked point by point)_ _(2026-12-21: the allocation part is built with Receipt: open opening bills, new refs and advances of the party, pending amount, overdue; invoices and returns join when Sales / Purchase vouchers exist)_
  - The Receipt/Payment allocation grid lists the party's open documents on both sides: invoices/bills **and** returns (credit notes, debit notes) and advances, with date, number, due date, original and pending amount.
  - The user ticks documents and amounts; a return reduces what is paid (bill 10,000 − debit note 1,500 = payment 8,500); anything left is On Account.
  - When a bill or invoice is edited to a lower amount, cancelled or deleted after it was settled, the payment/receipt itself is **not changed**: the allocation is cut to the new amount (or removed) and the excess becomes **On Account** on that payment.
  - An "Unadjusted / On account" list (per party, also a Gateway warning) shows these amounts; the accountant clears them later by allocating to another bill, a return or a refund.
  - Audit records the automatic change of allocation with the reason ("P-0012 cancelled").
  - Tests: settle with a debit note, edit bill down after payment, cancel bill after payment, delete bill after payment, re-allocate on-account later.
- [x] **F2.4 Screen: Journal (F7).** _(done 2026-12-20; bill-wise on party lines comes with Receipt / Payment, F2.2 and F2.3b)_ Dr/Cr lines with a running difference and live balances, a project per line, bill-wise on party lines.
- [x] **F2.5 Screen: Contra (F4).** Cash ↔ bank, bank ↔ bank, cheque details. _(done 2026-12-20, ProjectDB 73, MainDB 96: instrument type, cheque no / UTR, date on bank lines; cheque status with bank reconciliation)_
- [x] 📱 **F2.6 Voucher list / register screen.** Per type and all types. Filters: date, branch, cost centre, project, party, amount, status. Chronological by number. Bulk print and export. Built 2026-12-21: ProjectDB 82 (fin.sp_Voucher_RegisterMonths, fin.sp_Voucher_Register), MainDB 105 (menu); page /finance/vouchers/register (Alt+V): months by type → vouchers in series / number order; filters (Ctrl+F2) for party / ledger, amount, status, cost centre, project, series, entered by, text; out-of-order dates in red (over the whole series); Space / Ctrl+A ticks, Alt+P bulk print (one window, each voucher on its own page, max 200), Excel; Enter → voucher → Esc back; doc pages/19-voucher-register.md. Branch: the branch at the top (all branches together comes with F5.3).
- [ ] **F2.6b Screen: Renumber Vouchers (Ctrl+Alt+N) (AVM-06/08/09/10/11/20/21/22/24).**
  - Automatic renumbering ON/OFF per voucher type and series (AVM-06); with OFF numbers never move.
  - Insert a missing voucher between existing ones (Ctrl+I); later numbers shift automatically (AVM-08, AVM-09).
  - Drag and drop a voucher within its series (AVM-10), or type a target sequence number (AVM-11).
  - Chronological resequencing: re-assign numbers in date order for a series and period (AVM-22).
  - Every rearrangement is first a draft session: impact preview lists old → new number for every affected voucher, with warnings (GST-filed month, printed/sent invoices) (AVM-21); Finalize applies it in one transaction; Undo reverses an unfinalized session step by step or all at once (AVM-24).
  - After finalize, new vouchers continue from the latest finalized number (AVM-20).
  - Old → new number in the audit; a voucher can be found by its old number.
  - Tests: insert in the middle, drag up/down, move to number, date resequence, undo before finalize, concurrency with a user saving a new voucher in the same series.
- [ ] **F2.6e Chronological validation and rectification (AVM-15/16/17/18/19/23).**
  - Rule: in a series, a higher number must not have an earlier date (AVM-15).
  - Vouchers out of order shown in red in the register and in the renumber screen, with the reason ("dated 05-Dec, after No 120 dated 08-Dec") (AVM-16).
  - Error filter: show only vouchers with chronological errors, per series and period (AVM-23).
  - Finalize of a renumber session is blocked while errors remain in it (AVM-17).
  - Rectification draft: corrections (date or number changes) kept as a saved draft that can be left and resumed later, by the same or another permitted user; the books are unchanged until finalized (AVM-18).
  - Finalize & lock: after a clean validation, numbers up to a chosen date or number are frozen and renumbering is switched off for that range; only the Owner can unlock, logged in the audit (AVM-19).
  - Tests: detection of every out-of-order case, red marking, finalize blocked, draft resume, lock prevents later moves and inserts in the range.
- [ ] **F2.6c Voucher type conversion (AVM-03, AVM-12, AVM-14, AVM-25).** Change the type of a voucher; source number freed or kept per setting, destination number taken from the target series or placed at a chosen position (AVM-13 cross-series renumbering) (e.g. Payment ↔ Journal ↔ Contra ↔ Receipt; Sales ↔ another sales type/series) from the voucher (Ctrl+T) or directly from the register, one or many selected at once (bulk). A compatibility matrix decides which types convert; ledger postings, amounts, bill allocations, project/cost centre, narration, attachments and custom fields are kept unchanged; a new number in the target series; old type and number in the audit; preview of what changes and a list of vouchers that cannot convert, with the reason. Tests: postings identical before/after, allocations kept, bulk with mixed compatible/incompatible.
- [x] **F2.6d Duplicate and recurring vouchers (AVM-33).** Built 2026-12-21 (page 21, ProjectDB 84, MainDB 108); sales/purchase warnings come with those pages. Duplicate one or many vouchers to selected dates; or schedule a recurring entry (daily/weekly/monthly/yearly, end date or count; e.g. rent, AMC billing). Preview list before posting; warnings (closed party, missing rate, GST-filed month, negative stock, duplicate supplier invoice no). Every run is a batch with one-click batch undo (delete all vouchers of the batch, audit kept). Recurring schedules screen with next run, pause, edit; runs by the background worker.
- [~] **F2.7 Delete and cancel flow.** _(2027-01-01: cancel is built; Finance has no delete, so there is no list of deleted vouchers. To decide: close this task or add delete)_ Cancel keeps the number with a zero effect. Delete keeps an audit copy and never reuses the number. Shown in a "Deleted vouchers" list with a read-only view.
- [~] **F2.8 Voucher history screen.** _(2027-01-01: all versions, each compared with the one before, are in the Audit Trail (F5.14); open: compare any two versions)_ Versions list and a compare of any two versions, field by field.
- [ ] **F2.9 Report chrome component.** Every report and list works like Excel (user point 2): column on/off, drag reorder, sort on any column (multi-sort with Shift), per-column filter (tick-box value list, text contains, number/date range), totals follow the filter; layout saved per user as a view; server-side for large data. Period presets (F2 / Alt+F2), branch / cost centre / project / consolidated filter, column chooser, saved views, Excel/PDF, print, drill-down with Esc back.
- [x] 📱 **F2.10 Report: Daybook.** Full double entry; voucher type filter; drill to voucher. Built 2026-12-21: ProjectDB 77 (fin.sp_Report_Daybook), MainDB 100 (menu); page /finance/reports/daybook; doc pages/14-daybook.md.
- [x] 📱 **F2.11 Report: Ledger.** _(done 2026-12-21, ProjectDB 76, MainDB 99: branch at the top, period chips, running balance, Detailed (Alt+F5), Bills tab with overdue and settled by, statement print and Excel; Tally keys: Enter alter and back to the same row, F4–F7 new voucher for the ledger, Alt+I insert, Alt+2 duplicate, Alt+D cancel, Ctrl+Enter ledger, PgUp / PgDn; still open: All branches and the cost centre / project filter)_ Opening, transactions, running balance, closing. Bill-wise view toggle. Drill to voucher.
- [x] 📱 **F2.12 Report: Trial Balance.** Group / ledger levels, opening / period / closing columns, drill TB → group → ledger → voucher. From month balances, under 2 s. Built 2026-12-21: ProjectDB 78 (fin.sp_Report_TrialBalance), MainDB 101 (menu); page /finance/reports/trial-balance; doc pages/15-trial-balance.md.
- [x] 📱 **F2.13 Report: Cash book / Bank book.** Built 2026-12-21: ProjectDB 79 (fin.sp_Report_CashBank), MainDB 102 (menu); page /finance/reports/cash-bank: every cash and bank ledger with opening, in, out, closing; cash below zero mark; month summary (Tally Monthly Summary) → Ledger report → voucher; F4–F7 with the ledger filled; doc pages/16-cash-bank-book.md.
- [ ] **F2.14 Tests: report reconciliation.** TB total = sum of ledgers = daybook totals, per project and consolidated. One query engine for dashboard and reports.

## M3 Inventory masters, Purchase/Sales cycle, GST

- [x] **F3.1 Item master link.** (done 2026-12-22, page 23: one item per product and spare part, shared values both ways; GST from the HSN list by date, no cess yet) `fin.Item` linked to ProductMaster / SpareParts. Fields:
  - unit and alt unit
  - HSN, GST, cess
  - costing method (Avg/FIFO)
  - batch, expiry, serial flags
  - reorder level, MRP, rates
  Existing product screens get a "Finance" tab when Finance is on.
- [x] 📱 **F3.2 Screen: Item create/alter + item list.** (done 2026-12-22; stock column shows "—" until stock openings; Alt+C from pickers comes with the voucher item pickers) Stock column, group filter, Alt+C from pickers.
- [x] **F3.3 Screen: Item groups / categories, price lists.** (done 2026-12-22; ProjectDB 87, MainDB 112; the sales voucher will take the rate from fin.sp_Price_For)
- [x] 📱 **F3.4 Screen: Stock openings.** Item × godown × batch × serial, qty and rate (D15). (done 2026-12-22 as the Stock tab of Opening Balances; ProjectDB 88, no MainDB script; the rows become the first stock moves with F3.6)
- [~] **F3.5 GST engine.** _(engine done 2026-12-22: EncryptzBL/Common/Finance/GstEngine.cs, POST api/finance/gst/preview, ProjectDB 89 (fin.VoucherGst, fin.Voucher PlaceOfSupply / IsReverseCharge / GstDocKind, fin.Item GstRateChoice), MainDB 113 (dbo.sp_Hsn_RatesOn); Items page rate choice done 2026-12-22 ("GST rate for this item", api/finance/items/gst-options, checked in the browser); still open: posting to the GST ledgers and the browser check with Purchase F3.9)_
  - Place of supply → CGST+SGST or IGST (D16)
  - Registration type of party and branch, reverse charge
  - Tax-inclusive rates, rounding rules
  - HSN summary written to `fin.VoucherGst`
  - Tests for intra/inter-state, RCM, composition, unregistered
- [x] **Books lock (page 26).** One lock date for the tenant; trigger on fin.Voucher refuses add / edit / cancel on or before it; openings closed while the books start inside it; Reopen with a reason; History. (done 2026-12-23; ProjectDB 91, MainDB 114; right Finance Books Lock Edit)
- [x] **GST overrides.** Export with / without LUT, SEZ with / without payment, deemed export, merchant export 0.1%, Govt / UIN with GST TDS, bill-to / ship-to place of supply. (done 2026-12-23; ProjectDB 92; engine, party ledger, branch LUT; the voucher choice comes with the Sales screen; 0.1% and TDS 2% not verified)
- [x] **F3.6 Stock engine.** (done 2026-12-23, ProjectDB 93, page doc 28-stock-engine.md; openings are the first moves; the vouchers call it when they come) StockMove from vouchers. Negative stock Allow/Warn/Block. Batch/serial checks (no duplicate serial in stock, sold serial must be in stock). Cost queue entry on every change.
- [x] 📱 **F3.7 Screen: Purchase Order.** Approval when on. Line-level pending qty, short-close. (done 2026-12-23, ProjectDB 94, MainDB 115, page doc 29-purchase-order.md; received quantities come from the Goods Received and bill lines that point at the order line (fin.VoucherItem.SourceItemId); Alt+R reorder items and the "last 3 purchases" card wait for those pages)
- [x] 📱 **F3.8 Screen: Receipt Note (GRN).** From PO with pending lines; stock in. (done 2026-12-23 as Goods Received (GRV), ProjectDB 95, MainDB 116, page doc 30-goods-received.md; stock through fin.sp_Stock_Write in the same transaction, serial numbers and batches per line, billed state read from bill lines that point at the GRV line; "Make bill" waits for the Purchase bill page)
- [x] 📱 **F3.9 Screen: Purchase (F9).** _(done 2026-12-23, ProjectDB 96, MainDB 117, page doc 31-purchase.md; Make bill on the GRV page; checked in the browser: from GRN/0001 with a charge, from PO/0003 with serials, duplicate bill number, cancel, 390px)_
  - Header: supplier invoice no/date, place of supply, RCM
  - Grid: item, description, godown, qty, free, unit, rate, disc, GST, amount; batch/serial popup on Enter
  - Charges (freight, packing) with GST and apportioning
  - Totals: gross, discount, taxable, tax, charges, round off, net
  - From PO/GRN without double stock
  - Duplicate supplier invoice no warning
- [x] **F3.10 Screen: Debit Note (Ctrl+F9) / Purchase return.** Built as its own page Purchase Return (page 32, ProjectDB 97, MainDB 118). From the bill. Tax and rate copied from the source line, never from the item master. Allocations kept.
- [ ] 📱 **F3.11 Screen: Quotation link + Proforma.** The CRM quotation stays. Proforma in Finance, convertible to an invoice with all party defaults.
- [x] 📱 **F3.12 Screen: Sales Invoice (F8).** New in the ERP (D2). Built as page 33 (ProjectDB 98, MainDB 119): price list rates, batches and serials from stock, charges at the items' GST, credit limit Warn / Block, money received now as a linked receipt.
  - Several series (D18), salesman, ship-to, place of supply, credit limit check
  - Grid as Purchase, serials picked from stock
  - Charges, round off
  - Payment at entry (a linked receipt)
  - Stock reduced per setting (D13)
  - Print with UPI QR
  - e-invoice / e-way fields hidden (Phase 2)
- [x] **F3.13 Screen: Delivery Note (DC).** Stock-out when the setting is Despatch; invoice from DC without a second stock-out. Built as page 34 (ProjectDB 99, MainDB 120): challan or stock out per the setting, kept per DC; Make invoice (Alt+I) and Sales Invoice Alt+O pick DC lines, part invoicing.
- [x] 📱 **F3.14 Screen: Credit Note (Ctrl+F8) / Sales return.** From the invoice, source tax copied, allocations kept, stock back in. Built as page 35, Sales Return (ProjectDB 100, MainDB 122): invoice lines (Alt+O) at the invoice rates, serials sold on the line, stock back at the cost it went out at, taken off the invoice (Alt+B); Sales Invoice Return goods (Alt+U); Credit Note page for notes without items.
- [ ] **F3.15 Print templates.** Invoice (B2B / B2C / export layout), purchase, notes, receipt, payment, DC. Reuse the print template pattern (38_Print_Template.sql). UPI QR on the invoice.
- [x] 📱 **F3.16 Report: Sales register / Purchase register.** Monthly → voucher drill, GST columns. Built as page 36 (ProjectDB 101, MainDB 123): months with net totals (returns with items minus, cancelled never counted), series, Enter on a month lists its documents (Return and RCM tags), Enter on a row opens the document and its Back comes back; Excel, print.
- [x] 📱 **F3.17 Report: Stock summary + Stock item ledger.** Qty and value by group/item/godown/batch, drill to vouchers, at cost. Built as page 37 (ProjectDB 102, MainDB 124), page doc 37-stock-summary.md; checked in the browser 2026-12-27.
- [ ] **F3.18 Tests: the edit-anything journey.** Purchase → sale → payment → edit the purchase rate and qty: stock value, COGS, outstanding and allocations all correct afterwards.

## M4 Inventory vouchers + costing

- [~] **F4.1 Costing worker.** _(first part 2026-12-27 with page 37: cost of every stock movement, Average / FIFO, `StockCosting`, `FinanceStockCostingWorker` (off by default); closing stock in P&L / Balance Sheet done as page 38: entered by the user, ProjectDB 103, MainDB 125; COGS postings not required, user decision 2026-12-27)_ API hosted service that drains `CostRecalcQueue` per tenant. Weighted average and FIFO from the date forward, set-based. Rewrites StockMove values and COGS postings, updates month balances. "Stock values updating" banner. Tests with back-dated edits.
- [x] 📱 **F4.2 Screen: BOM.** Item → components with qty and loss %, by-products at a typed cost, extra costs; Fill from BOM in Stock Journal. Built as page 42 (ProjectDB 107, MainDB 129), page doc 42-bom.md; checked in the browser 2026-12-27.
- [x] 📱 **F4.3 Screen: Stock Journal / Manufacturing.** Used and made goods; the made item takes the cost of the used goods and extra costs; by-products at a typed cost. Built as page 41 (ProjectDB 106, MainDB 128), page doc 41-stock-journal.md. "Fill from BOM" added with page 42.
- [x] 📱 **F4.4 Screen: Physical Stock / stock take.** Counted vs book; wastage and consumed; adjustment of the stock (no ledger posting). Built as page 39 (ProjectDB 104, MainDB 126), page doc 39-physical-stock.md; checked in the browser 2026-12-27.
- [x] 📱 **F4.5 Screen: Godown transfer** (same branch). One From, one To, items by batch and serial number; no value change, no ledger posting. Built as page 40 (ProjectDB 105, MainDB 127), page doc 40-godown-transfer.md.
- [x] 📱 **F4.6 Screen: Branch Transfer Out / In.** Built as page 43 (ProjectDB 108, MainDB 130), page doc 43-branch-transfer.md; checked in the browser 2026-12-27.
  - On the way until the receiving branch receives it
  - Same GSTIN → challan; different GSTIN → tax invoice with CGST+SGST or IGST (D16)
  - Receive with shortage: not sent (the sender takes it back), lost or damaged, still on the way
  - Open for the GST returns (GSTR-1 / 3B): the tax invoices and credit notes between branches; their GST is stored, the Sales and Purchase Registers do not list them
- [x] 📱 **F4.7 Screen: Job Work Out / Job Work In.** Built as page 44 (ProjectDB 112, MainDB 131), page doc 44-job-work.md; checked in the browser 2026-12-29.
- [x] **F4.8 Report: Batch / expiry.** (done 2026-12-29, ProjectDB 113, MainDB 132, page doc 45-batch-expiry.md) Near-expiry, expired, batch-wise stock; one batch with its customers; warning for an expired batch on Sales Invoice and Delivery Note.
- [x] **F4.9 Report: Serial tracking.** (done 2026-12-29, ProjectDB 114, MainDB 133, page doc 46-serial-tracking.md) Serial → purchase, sale, customer, warranty; search by serial; months of warranty on the item, kept with the sale.
- [x] **F4.10 Report: Godown summary, movement analysis, reorder, stock ageing.** (done 2026-12-29, ProjectDB 115, MainDB 134, page doc 47-stock-analysis.md) One page, Stock Analysis; the godown summary is Stock Summary › Godowns; reorder level for each branch.
- [x] **F4.11 Report: Gross profit by invoice / item / project.** (done 2026-12-29, ProjectDB 116, MainDB 135, page doc 48-gross-profit.md)
- [x] **F4.12 Project material.** Issue to a project and take back; project material report. (done 2026-12-29, ProjectDB 117, MainDB 136, page doc 49-project-material.md)

## M5 Final statements, GST returns, TDS, banking

- [x] 📱 **F5.1 Report: Profit & Loss (branch view).** Built 2026-12-21: ProjectDB 80 (fin.sp_Report_ProfitLoss), MainDB 103 (menu); page /finance/reports/profit-loss: Trading (opening / closing stock from Stock-in-Hand ledgers until inventory) → Gross Profit, then indirect → Nett Profit and margin; horizontal / vertical (Ctrl+V, phone); Alt+F5 Detailed; Group Summary → Ledger report → voucher; F4–F7; doc pages/17-profit-loss.md. Still open: by cost centre / project / consolidated (with F5.5), period comparison.
- [x] 📱 **F5.2 Report: Balance Sheet (branch view).** Built 2026-12-21: ProjectDB 81 (fin.sp_Report_BalanceSheet), MainDB 104 (menu); page /finance/reports/balance-sheet: liabilities + Profit & Loss A/c (opening + period Nett Profit from the P&L build) against assets as at the period end; difference in opening balances; strip (own funds, working capital, current ratio); horizontal / vertical (Ctrl+V, phone); Alt+F5 Detailed; Group Summary → Ledger report → voucher; Profit & Loss A/c → P&L page (back bar); doc pages/18-balance-sheet.md. Still open: consolidated with inter-branch entries (F5.3), project view with the "Common" line (D14).
- [~] **F5.3 Inter-branch accounts.** _(branch accounts of goods transfers done with page 43: each branch keeps an account of the other one; money between branches is open)_ Automatic branch control entries so each branch Balance Sheet balances. Test: branch BS totals agree, consolidated agrees.
- [x] 📱 **F5.4 Report: Receivables / Payables.** Bill-wise, ageing buckets, overdue, by branch; party statement print / e-mail. Built 2026-12-21: ProjectDB 83 (fin.sp_Report_Outstanding, fin.sp_Report_GroupVouchers), MainDB 106 (Outstanding menu), 107 (Accounts menu); page /finance/reports/outstanding: Receivables (F6) / Payables (F5) as on a date, ageing by due or bill date, group, overdue only; party → bills → voucher → Esc back; Alt+F5 bill-wise; F6 / F5 in a party's bills a Receipt / Payment for it; Ctrl+L Ledger report; Ctrl+P party statement in the letterhead (print only); Excel. Also Accounts (Ctrl+R) with Group Summary and Group Vouchers, and Registers (the Voucher Register by type). Doc pages/20-outstanding-accounts.md. Still open: statement by e-mail, all branches together (F5.3).
- [x] 📱 **F5.5 Report: Cost centre / Project statement.** Built 2026-12-29 (page 50, ProjectDB 118, MainDB 137): income, goods sold, material, expenses and profit per project and cost centre; statement down to the voucher, months, compare 2 to 5 projects; optional Project on Purchase.
- [x] 📱 **F5.6 GST: GSTR-1.** Built 2026-12-30 (page 51, ProjectDB 119, MainDB 138): per GSTIN with all its branches, month / quarter; B2B, SEZ, B2C Large and Small, exports, nil / exempt, credit notes, HSN, documents issued; checks, JSON, Excel, print; shipping bill. Still open: try the JSON in the GST offline tool; advances and amendments.
- [x] 📱 **F5.7 GST: GSTR-3B.** Built 2026-12-30 (page 52, ProjectDB 120, MainDB 139): per GSTIN with all its branches, month / quarter; tables 3.1, 3.2, 4, 5 with their documents; credit set-off and cash to pay; checks; Other amounts typed for the period; print and Excel. No file for the portal. Credit is from the books: the checks compare it with GSTR-2B (F5.7b).
- [x] 📱 **F5.8 GST: Return filed marker + amendments.** Built 2026-12-30 (page 53, ProjectDB 121, MainDB 140): GSTR-1 and GSTR-3B marked filed per GSTIN, month or quarter, with day and ARN, undo with a reason; Changes after filing (added, changed, cancelled, moved) with where they are reported, and Reported; strip on both returns; a question before a goods document of a filed period is saved or cancelled (D5). Not automatic: amendments are not put in the next GSTR-1 or its JSON.
- [x] 📱 **F5.9 GST: HSN summary report.** Built 2026-12-31 (page 54, ProjectDB 129, MainDB 141): sales and purchases by HSN / SAC code and GST rate, returns taken off, for a month, quarter, year or any dates, per GSTIN or branch; 6 or 4 digits; B2B and B2C apart; documents of a code; codes bought at 0% and with GST. Sales agree with GSTR-1, purchases with GSTR-3B.
- [ ] **F5.10b TCS.** TCS sections master (206C…); TCS on Sales Invoice when party/item is applicable (threshold check); TCS payable ledger; 27EQ report; challan entry.
- [x] 📱 **F5.7b GSTR-2B Reconciliation.** Built 2026-12-31 (page 55, ProjectDB 130, MainDB 142): the portal JSON per GSTIN and month, matched with purchases and purchase returns on GSTIN + number + financial year; different, perhaps the same, only in GSTR-2B, only in the books; match by hand, accept with a reason, not ours, undo; missing purchase opens filled in; a line in the checks of GSTR-3B (amounts of table 4 are not changed). **Before live: try a real GSTR-2B file of the portal** (so far only files made for the test). Not done: GSTR-2A, accept / reject in the IMS of the portal.
- [x] 📱 **F5.11 Bank Reconciliation.** Built 2026-12-31 (page 56, ProjectDB 131, MainDB 143): clear dates by hand; statement import (.xlsx / CSV) with a template per bank made from a sample file; matched by itself on amount + cheque no / UTR, by hand otherwise, several vouchers to one line; payment, receipt or contra from a line; entries from before the books; balances of any day; print and Excel. **Try a real statement of each bank before live** (so far only files made for the test). Not done: PDF statements, bounced cheques (F5.12), bank feeds.
- [x] 📱 **F5.12 Report: Cheque register.** Built 2026-12-31 (page 57, ProjectDB 132, MainDB 144): received and issued, not cleared / post-dated / cleared / bounced; a bounce enters the opposite voucher and the bills are owed again as …/B1 with the old due date; undo; print and Excel. Not done: cheque printing and cheque books, holding a post-dated cheque out of the books until its date.
- [x] 📱 **F5.13 Report: Voucher number gaps.** Built 2026-12-31 (page 58, ProjectDB 133, MainDB 145): per series and year: missing numbers between which vouchers, with a reason a person writes; still to come (a number typed ahead); cancelled numbers with who, when and why. Finance has no delete, so there are no deleted numbers.
- [x] **Voucher numbering bug (found with F5.13)** (fixed 2026-12-31, ProjectDB 134: the year is added by itself in every year but the one the series began in; a typed number is passed over). A series that restarts yearly without the year in the number (JV/0001, the default series) is refused in the new year: "Number … is already used in this series". The same happens when the automatic number reaches one typed by hand, and changing the start number does not help, because the counter exists already. The check is in every save procedure. **Before 1 April 2027.**
- [x] 📱 **F5.14 Screen: Audit trail report.** Built 2027-01-01 (page 7, list Vouchers; ProjectDB 136, no new right): every voucher entered, changed, approved or cancelled with the old and new value of each field, all versions, counts on top; filters by date, type, branch, user, action; Excel, Print.
- [x] 📱 **F5.15 Approvals.** Built 2027-01-01 (page 59, ProjectDB 137, no new right): Purchase Order, Purchase, Payment and Journal at or above the amount of a rule wait for the approver role; the last three stay outside the books (no number, posting or stock) until approved; a change of a posted voucher waits while the books keep the old one; approve, send back with a reason, correct, withdraw; number on the menu. Fixed with it: the Approvals switch of Finance Settings was never read, and rules of other types did nothing. Not done: approval of sales types, several approvers one after the other, a message (e-mail / SMS) to the approver.
- [x] **F5.16 Dashboard figures.** Built 2027-01-01 on the Gateway (page 60): figures from the services of the reports; warnings for negative cash, opening difference, approvals, dues, recurring, reorder, expiry and stock cost. Not done: messages (e-mail / SMS).

## M6 ERP integration

- [ ] **F6.1 Sales Order → Make Invoice.** Line-level conversion with pending qty and short-close; open the new invoice with "Back to source".
- [ ] **F6.2 Despatch → Make Invoice / Delivery Note posting.** Despatch posts stock-out only when the setting is Despatch (D13); its invoice does not reduce stock again.
- [ ] **F6.3 Pending Invoices → opens the Finance invoice.**
- [ ] **F6.4 Service tickets.** ComplaintPayments → Receipt voucher (after the books start date); spare parts used → stock issue to the ticket's project; service charges → invoice.
- [ ] **F6.5 SpareParts.StockQuantity sync** from `fin.StockMove` while Finance is on.
- [ ] **F6.6 Customer screen Finance tab** (balance, statement, outstanding bills).
- [ ] **F6.7 Customer portal check.** Nothing changes for the portal; optionally show invoices later (Phase 2).
- [ ] **F6.8 Regression pass.** Sales Order, Despatch, tickets, CRM and customer portal with Finance off and on; NNV unaffected while off.

## M7 Tally import (go-live point)

- [ ] **F7.1 Tally XML parser.** Groups, ledgers (with GST/party details), stock groups, units, godowns, items, cost centres.
- [ ] **F7.2 Excel templates.** Same masters plus openings; downloadable template; validation report.
- [ ] 📱 **F7.3 Screen: Import wizard.** Upload, map, preview, errors, import, result; re-run safe (match by name/alias).
- [ ] **F7.4 Opening balances import.** Ledgers, bill-wise outstanding with due dates, stock with batches/serials.
- [ ] **F7.5 Import tests** with a real Tally export sample.
- [ ] **F7.6 Switch-on wizard for a tenant.** Books start date → structure → customer sync → import or type openings → check the difference → switch on.
- [ ] **F7.7 Go-live checklist + live deploy script list** (on the user's request only).

## M8 Performance, phone pass, hardening

- [ ] **F8.1 Load-test script.** Builds a 500k-voucher tenant on LocalDB; times every report and the save. Targets: report < 2 s, save < 300 ms.
- [ ] **F8.2 Index and query tuning** from the load test.
- [ ] **F8.3 390px pass** on every 📱 screen; phone step-form for Sales, Receipt, Payment, Expense.
- [ ] **F8.4 Keyboard pass.** Every screen usable without a mouse; key help complete.
- [ ] **F8.5 Security pass.** Tenant/branch scope on every API, permission on every action, RLS on every `fin` table.
- [ ] **F8.6 Full workflow document.** Finance sections in System-Workflow.html with Test checklists (data-app="Finance").
- [ ] **F8.7 Schema workbook** complete for all `fin` tables (notes.json).
- [ ] **F8.8 End-to-end journey.** New tenant → switch on → Tally import → purchase → sale → receipt → edit old purchase → GSTR-1/3B → TB/P&L/BS per project and consolidated all agree.

## Phase 2 (not now)

e-Invoice, e-Way bill, multi-currency, budgets, cheque printing, WhatsApp reminders, import of past Tally vouchers, project budgets and milestone billing, customer portal invoices.

- [ ] **F5.10 TDS (moved here 2026-12-31, was M5).** Needs F1.12 first: nothing deducts TDS yet, so a report would be empty. Order: (1) list of payment codes with rate and limit, code on the supplier ledger, TDS on Purchase and advance Payment, higher rate without PAN; (2) what is payable, challan entry, the quarterly statement by deductee and code.
  - The law changed on 2026-04-01 (Income-tax Act, 2025): Form 140 instead of 26Q, section 393 with payment codes instead of 194C, 194J … (1023 / 1024 contractor, 1027 professional, 1026 technical, 1006 commission, 1009 rent of building, 1031 purchase of goods). Codes and rates seen only on secondary sites: mark them not verified. The columns of Form 140 are still to be found.

## Change log

- 2026-12-17: list created from the approved design.
- 2026-12-17: section B (AVM-04, AVM-30): advanced operations as separate permissions; settings and permissions per business.
- 2026-12-17: settlement against invoices and returns; edits/cancels after payment move the excess to On Account.
- 2026-12-17: sales to suppliers and purchase from customers (party role Customer/Supplier/Both, set-off).
- 2026-12-17: validation and rectification section D (AVM-15..19, 23): chronological check, red marking, error filter, finalize blocked on errors, rectification draft, finalize and sequence lock.
- 2026-12-17: numbering and reordering section C (AVM-05..11, 13, 20..22, 24): numbering methods, renumbering on/off, insert, drag/drop, move to number, date resequence, preview, finalize/undo sessions, cross-series on conversion.
- 2026-12-17: added voucher type conversion (single, from register, bulk), duplication to dates and recurring entries with batch undo (AVM-03/12/14/25/33). AVM-01 = F2.1, AVM-02 = F0.11/F8.4.
- 2026-12-17: added GSTR-2A/2B reconciliation, TCS (Phase 1), Excel-like report columns/sort/filter, renumbering with drag and drop and insert.
- 2026-12-20: voucher shell and Journal (F2.4) built; first part of F0.5, F0.6, F0.7 (ProjectDB 72, MainDB 95). Ledger balances include saved vouchers.
- 2026-12-20: Alt+C creates a ledger from the ledger boxes (Journal, Godowns job worker, Projects customer, Opening Balances): the full ledger form in a popup, Save and use fills the box. UI only.
- 2026-12-20: Contra (F2.5) built on the voucher shell (ProjectDB 73, MainDB 96); voucher toolbar Cancel label shortened.
- 2026-12-21: Credit Note / Debit Note (accounts only), Duplicate to dates and Recurring schedules with batch undo built (page 21, ProjectDB 84, MainDB 108). F3.10 / F3.14 returns with items stay open.
- 2026-12-24: Purchase Return (F3.10) built: Debit Note with items from the supplier's bills or typed, bill rates kept, serials from the bill, stock out at cost in, automatic bill-wise with Alt+B (page 32, ProjectDB 97, MainDB 118).
- 2026-12-24: Sales Invoice (F3.12) built: customer, ship-to, salesman, price list rates with or without GST, batches and serials from stock, charges at the items' GST, stock out on every invoice, credit limit Warn / Block, Received now saves a linked receipt (page 33, ProjectDB 98, MainDB 119).
- 2026-12-24: Delivery Note (F3.13) built: stock out on Despatch or a challan only on Invoice (kept per DC), price list rates without GST, batches and serials from stock, Make invoice and Sales Invoice Alt+O (part invoicing, no second stock out) (page 34, ProjectDB 99, MainDB 120).
- 2026-12-27: page 37 Stock Summary and Stock Item Ledger; first part of the costing worker (cost of every stock movement).
- 2026-12-27: page 38 Closing Stock: the user enters the closing stock value by date; the Profit & Loss and the Balance Sheet use it. COGS postings are not required.
- 2026-12-27: page 39 Physical Stock: counts by godown, saved without touching the stock; Adjust stock writes the differences.
- 2026-12-27: page 40 Godown Transfer: goods from one godown of the branch to another; branch stock and value unchanged.
- 2026-12-27: page 41 Stock Journal: goods used and goods made; the made item takes the cost of the used goods and extra costs, and follows it when it changes. No ledger entry; BOM later.
- 2026-12-27: page 42 BOM: what an item is made of; a stock journal is filled from it for the quantity made. A BOM changes no stock.
- 2026-12-27: page 43 Branch Transfer: goods to another branch by challan or tax invoice, received there with shortage handling; an account of the other branch in each branch.
- 2026-12-28: deep test of pages 1 to 43 on a test copy: 28 issues listed (5 High, 11 Medium, 12 Low), none fixed yet.
- 2026-12-29: issue 1 of the deep test fixed: a delivery note line keeps whether its rate includes GST, and the invoice made from it uses it (ProjectDB 109).
- 2026-12-29: issues 2 to 5 of the deep test fixed: branch address and GSTIN on every print; View-only roles open the voucher pages; notes without goods open from the reports; one lock order for all saves (ProjectDB 110; 1,094 saves by 4 at once, none failed).
- 2026-12-29: issues 7 to 15 and 17 to 28 of the deep test fixed (ProjectDB 111); 6 and 16 change the layout: mocks first.
- 2026-12-29: issues 6 and 16 of the deep test fixed (mock docs/mockups/finance-voucher-line.html approved): GST rate box on the line, phone line form. All 28 issues are fixed.
- 2026-12-29: page 44 Job Work: challan out, goods received with used / back / lost / still there, cost for each and total before saving, pending material report; job worker godowns are off every other page (ProjectDB 112, MainDB 131).
- 2026-12-29: page 45 Batch / Expiry: batches by the days left or by item, one batch with movements and customers, warning for an expired batch on Sales Invoice and Delivery Note (ProjectDB 113, MainDB 132).
- 2026-12-29: page 46 Serial Tracking: where every piece is now, its warranty and its history, scan to open; Warranty (months) on Items, kept with the sale (ProjectDB 114, MainDB 133).
- 2026-12-29: page 47 Stock Analysis: movement, reorder with a level for each branch and a Purchase Order for each supplier, ageing (ProjectDB 115, MainDB 134).
- 2026-12-29: page 48 Gross Profit: by invoice, item and project, below cost, vouchers with an unknown cost left out and named; optional Project on Sales Invoice (ProjectDB 116, MainDB 135).
- 2026-12-29: page 49 Project Material: goods issued to a project and taken back, use by project, Material and After material in Gross Profit (ProjectDB 117, MainDB 136).
- 2026-12-29: page 50 Project Statement: what each project and cost centre earned and cost, compare projects; optional Project on Purchase (ProjectDB 118, MainDB 137).
- 2026-12-30: page 51 GSTR-1: the return of a GSTIN with all its branches, checks, JSON for the portal; GST details kept with the voucher (ProjectDB 119, MainDB 138).
- 2026-12-30: page 52 GSTR-3B: tax on sales, input tax credit and what is to be paid, of a GSTIN with all its branches; input credit type kept with the purchase (ProjectDB 120, MainDB 139).
- 2026-12-30: page 53 Filed Returns: GSTR-1 and GSTR-3B marked as filed, changes after filing and where they are reported, question before saving in a filed period (ProjectDB 121, MainDB 140).
- 2026-12-31: page 54 HSN Summary: sales and purchases by HSN / SAC code and GST rate for any period (ProjectDB 129, MainDB 141).
- 2026-12-30: fix: a voucher whose later voucher was cancelled (sales return, purchase return, invoice of a DC, purchase of a GRV, GRV or purchase of an order) can be changed again (ProjectDB 122, five save procedures).
- 2026-12-31: page 55 GSTR-2B Reconciliation: the JSON of the GST portal compared with the purchases in the books (ProjectDB 130, MainDB 142). TDS moved to the next phase.
- 2026-12-31: page 56 Bank Reconciliation with Statement templates: clear dates, import of the bank statement, matching (ProjectDB 131, MainDB 143).
- 2026-12-31: page 57 Cheque Register: status of every cheque, bounced cheques and their undo (ProjectDB 132, MainDB 144).
- 2026-12-31: page 58 Voucher Number Gaps: missing, still to come and cancelled numbers of every series, with a reason (ProjectDB 133, MainDB 145).
- 2026-12-31: voucher numbering bug fixed: year or month added by itself in a new period, typed numbers passed over (ProjectDB 134).
- 2026-12-31: a start number raised during the year moves the counter forward, with the reason in Voucher Number Gaps; "next" passes over typed numbers (ProjectDB 135). The speed test of the ledger list takes the best of five.
- 2027-01-01: page 7 Audit Trail, the vouchers: who entered, changed, approved or cancelled which voucher, old and new values, all versions (ProjectDB 136).
- 2027-01-01: page 59 Approvals: one list of every voucher that waits; payments, purchases and journals wait outside the books; the switch in Finance Settings works (ProjectDB 137).
- 2027-01-01: page 60 Gateway: the first page of Finance, with figures, warnings, voucher keys and the last vouchers (no script).
- 2027-01-01: this list brought up to date: marks of M0 to M2 checked against the code, progress table counted again. Page 61 Search everything: one box for ledgers, items, serial numbers, vouchers and pages (ProjectDB 138).
- 2027-01-01: page 23 Items: the columns of the list follow its width, so the names are readable on a laptop (no script).
