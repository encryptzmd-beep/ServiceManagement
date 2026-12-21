# Page 16: Cash book / Bank book

TODO: F2.13 Report: Cash book / Bank book.
Mock: `docs/mockups/finance-cash-bank-book.html`.
Where: Finance › Reports › **Cash / Bank book** (`/finance/reports/cash-bank`).

Every cash and bank ledger of the branch on one screen (Tally Cash/Bank Books). A cash or bank ledger is one under a group of kind Bank (Bank Accounts, Bank OD A/c and their sub-groups) or Cash (Cash-in-Hand and its sub-groups).

## Features

### List (first screen)
- Period chips: Today, This month, This FY (default), From – To. The From date never goes before the books start. Branch: the branch chosen at the top of the screen.
- Strip: Opening, Money in (Dr), Money out (Cr), Closing of all the ledgers together; **Cash below zero**: how many cash ledgers went below zero on some day in the period.
- Rows: group (Bank Accounts, Bank OD A/c, Cash-in-Hand, a tenant's own sub-group) with its total, then its ledgers by name: Opening · Money in (Dr) · Money out (Cr) · Closing (Dr / Cr). A grand Total.
- A cash ledger whose day-end balance went below zero in the period shows a red mark "below zero on <first date> (−amount)" (the lowest day-end balance).
- Ledgers with no opening and no entries are hidden; "Show zero balances" lists them.

### Month-wise summary (Enter on a ledger; Tally Monthly Summary)
- Opening balance, then every month of the period: Money in, Money out, Closing balance at month end; months with no entries in grey; Total.
- A part month at the start or end of the period counts only the days in the period.
- PgUp / PgDn: previous / next cash or bank ledger.
- Enter on a month: the existing Ledger report for that month (from the 1st, or the period start, to the month end or period end) with the back bar "‹ Cash / Bank book: <ledger>"; Esc there returns to the same month row.

### Keys
- Enter open, Esc / Backspace up one level, ↑ ↓ move, Alt+F2 period, Ctrl+F find, Alt+P print, Excel.
- F4 Contra, F5 Payment, F6 Receipt: a new voucher with the selected ledger filled ("Paid from" / "Received in" / line 1), as from the Ledger report. F7 Journal. Each with the Create right of that voucher type.

### Print and Excel
Print in the tenant letterhead: the list (or the month summary of one ledger) with branch and period. Excel with numbers as numbers.

### Phone (390px)
Chips stack; the strip shows Opening and Closing; each ledger and month is a card (name, in / out, closing).

### Rights (Settings › Roles › Finance Cash Bank Book)
View only. Without it the menu item is hidden and the API refuses. The owner always has it.

### Built differently (2026-12-21)
- Groups are listed as top rows (Bank OD A/c sits under Loans, which is not a cash / bank group); a tenant's own sub-group shows under its group.
- Enter on a group row does nothing (only ledgers open); the list is always detailed.
- Coming back from a voucher uses the URL parameter `at` (the ledger); from the Ledger report `l` and `m` (the ledger and the month).
- Find (Ctrl+F) keeps the group of each ledger it matches.

### Not in this page
Bank reconciliation (cleared / uncleared, bank statement), cheque register, cash flow statement, All branches together.

## Table design (ProjectDB 79, additive, safe to re-run)

No new table. One procedure:
- `fin.sp_Report_CashBank` (@CompanyId, @LocationId, @From, @To, @LedgerId NULL, @ShowZero BIT = 0):
  1. head: books start, From (clamped), To, branch name;
  2. groups of kind 2 / 3 and their sub-groups;
  3. with @LedgerId NULL: per cash / bank ledger: Opening, Debit, Credit, and for a Cash-kind ledger the lowest day-end balance in the period and its first date (from fin.Posting grouped by day, running sum over days);
     with @LedgerId: the ledger's opening at From and one row per month of the period (Debit, Credit) from fin.LedgerMonthBalance for whole months and fin.Posting for part months.
  Opening = fin.LedgerOpening + month balances before From + postings of the part month before From (same as the Ledger report and Trial Balance).
- MainDB 102: menu Finance › Reports › Cash / Bank book (`/finance/reports/cash-bank`, View) for Admin and CompanyAdmin, like the other reports.

## API
- `GET api/finance/reports/cash-bank?from=&to=&zero=` (list).
- `GET api/finance/reports/cash-bank/{ledgerId}/months?from=&to=` (month summary; refused for a ledger that is not cash / bank or of another tenant).

## Tests
- List: each ledger's opening / Dr / Cr / closing equals the Ledger report's; group and grand totals add up; only cash / bank kinds listed; a tenant's own sub-group under Bank Accounts is included.
- Below zero: a cash ledger paid out more than it held on a day shows that date and the lowest balance; a bank ledger never shows the mark.
- Month summary: Σ months = period Dr / Cr; last closing = list closing; part months at both ends.
- Cancelled vouchers have no effect; another branch's entries are not counted; another tenant gets nothing.
- Rights: without View the menu link is hidden and the API refuses.
