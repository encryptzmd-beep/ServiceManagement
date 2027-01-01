# Page 19: Voucher Register (F2.6)

Finance › Vouchers › Voucher Register (`/finance/vouchers/register`, Alt+V from the menu). Mock: `docs/mockups/finance-voucher-register.html`.

Every voucher of the branch by type and month (Tally's voucher register): to check what was entered, find a voucher by party, amount or who entered it, spot numbers whose dates are out of order, and print many vouchers at once. The Daybook stays the day-by-day view; the register is the month and number view with filters and bulk print.

## Features

### Choosing what to see
- **Voucher type** chips: All (default), Journal, Contra, Receipt, Payment (Sales, Purchase and the others join when they are built).
- **Period**: This month, This FY (default), From – To (Alt+F2). **Branch**: the one chosen at the top (read only).
- **Show cancelled** off by default: cancelled vouchers are counted apart and never in the totals; on, they are listed greyed with a strike-through amount.

### Month summary (first screen)
- Every month of the period (grey when empty): count per type (All) or count (one type), vouchers, total.
- Strip: Vouchers, Total, Cancelled, **Out of order** (red when not 0), count by type.
- Enter on a month: its vouchers. Esc goes back to the months.

### Vouchers of a month
- Order: series, then number (the number order of each series), as Tally's register.
- Columns: tick box · Date · Number · Type · Particulars (main ledger as in the Daybook, and the other side small under it) · Reference / instrument · Amount · Entered by (name, date and time).
- **Out of order**: a voucher dated earlier than the voucher before it in the same series shows its date in red with "earlier than RV/0002 (18-12)". (Fixing the numbers comes with Renumber, F2.6b / F2.6e.)
- **Filters** (Ctrl+F2): Party / ledger (any line of the voucher), Amount from – to, Status (Saved / Cancelled / Both), Cost centre, Project, Series, Entered by. "Clear filters". The filter count shows on the button.
- Last row: count and total (cancelled left out).
- Ctrl+F find in the rows (number, party, amount, narration, reference).

### Bulk: tick, print, Excel
- Space ticks the selected voucher, Ctrl+A ticks every voucher listed; a navy bar shows "3 vouchers ticked · 72,000.00 · Print all · Excel · Untick all".
- **Print (Alt+P)** with vouchers ticked: one print with each voucher on its own page in the tenant letterhead, exactly as printed from the voucher's own page (receipt / payment wording, amount in words, narration, cancelled mark). At most 200 in one print. Nothing ticked: the list as on screen (landscape).
- **Excel**: the ticked vouchers (or all listed), one row per voucher; with "lines" on, one row per ledger line.

### Drill and keys (as the Daybook)
- Enter opens the voucher on its own page with the navy bar "‹ Voucher Register: December 2026"; Esc or Save comes back to the same month, filters and row.
- F4 Contra, F5 Payment, F6 Receipt, F7 Journal: a new voucher; Alt+2 duplicate; Alt+D cancel (asks the reason). Each only with that voucher's right.

### Phone (390px)
Chips scroll; months as cards; vouchers as cards with a tick box; filters behind a "Filters" button; the bulk bar stays at the top.

### Rights (Settings › Roles › Finance Voucher Register)
View opens the register. Opening, adding, duplicating and cancelling follow each voucher type's own rights.

### Not in this page
Renumber and rectification (F2.6b, F2.6e), voucher type conversion (F2.6c), sales / purchase and inventory vouchers (when built), all branches together.

## Table design (ProjectDB 82, additive, safe to re-run)

No new table or index (IX_fin_Voucher_Order, IX_fin_Voucher_Date, IX_fin_VoucherLedgerEntry_Ledger serve the queries). Two procedures:
- `fin.sp_Voucher_RegisterMonths` (@CompanyId, @LocationId, @From, @To, @Types): per month and type: vouchers, cancelled, total (saved only); out-of-order count.
- `fin.sp_Voucher_Register` (@CompanyId, @LocationId, @From, @To, @Types, @LedgerId, @AmountFrom, @AmountTo, @Status, @CostCentreId, @FinProjectId, @SeriesId, @EnteredBy, @Search, @Skip, @Take): the rows in series / number order with main ledger, other side, reference / instrument, entered by and when, and the previous voucher of the same series (number, date) when this one is dated earlier (worked out over the whole series, not only the rows shown).
- Bulk print reads each voucher with the existing `fin.sp_Voucher_Get` (one API call for up to 200 ids).
- MainDB 105: menu Finance › Vouchers › Voucher Register (`/finance/vouchers/register`, View) for Admin and CompanyAdmin.

## API
- `GET api/finance/vouchers/register/months?from=&to=&types=`
- `GET api/finance/vouchers/register?from=&to=&types=&ledgerId=&amountFrom=&amountTo=&status=&costCentreId=&finProjectId=&seriesId=&enteredBy=&search=&skip=&take=`
- `GET api/finance/vouchers/print?ids=1,2,3` (up to 200; each id checked against the tenant, branch and the type's View right).

## Built differently (2026-12-21)
- A series belongs to one branch, so the out-of-order check reads the branch's vouchers of the series up to the period end (not the whole tenant).
- The API lives in its own controller (FinanceVoucherRegisterController); the types listed are those asked that the caller may view on their own pages; none left means no rows, never all.
- Bulk print refuses the whole print when any id is of another branch or of a type the caller may not view (no silent gaps).
- The voucher print was moved out of the voucher page into a shared function (voucher-print.ts), and the print service got printMany, so a bulk print is exactly the single-voucher print, page after page.
- The months view merges a run of empty months into one grey line ("May – November 2026"); a click on the Total line lists the whole period.
- The find box filters the rows already loaded; the "Number, narration, cheque" filter searches the whole month on the server.
- The page's URL keeps the period, types, month and every filter, so Esc on a voucher comes back to the same list and row.

## Tests
- The months add up to the list; counts and totals leave cancelled out; another branch and tenant get nothing.
- Order is series then number; a voucher dated earlier than its predecessor is marked, also when the predecessor is filtered out.
- Each filter alone and together (ledger on any line, amount range, status, cost centre, project, series, entered by).
- Bulk print: 3 vouchers give 3 pages identical to the single-voucher print; 201 ids are refused; an id of another branch is refused.
- Rights: without View the menu link is hidden and the API refuses; Enter without the type's View does not open.
