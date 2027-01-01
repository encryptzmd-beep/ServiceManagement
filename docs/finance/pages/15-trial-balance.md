# Page 15: Trial Balance

TODO: F2.12 Report: Trial Balance.
Mock: `docs/mockups/finance-trial-balance.html`.
Where: Finance › Reports › **Trial Balance** (`/finance/reports/trial-balance`).

The Trial Balance lists the closing balance of every group and ledger of the branch on a date, debit and credit side by side. The two totals must be equal; when the opening balances entered do not tally, the gap is shown as its own row, "Difference in opening balances", as Tally does. From any group the user goes down to its sub-groups and ledgers, from a ledger to its Ledger report, and from there to the voucher.

## Features

### Choosing what to see
- **Period** chips: This month, This FY (default), From – To (Alt+F2). The closing is on the To date; the opening is on the From date.
- **Branch**: the branch chosen at the top of the screen (as the Ledger report and Daybook).
- **Detailed** (Alt+F5, off by default): off shows the top groups only (Tally's condensed view); on shows every sub-group and ledger under its group, indented.
- **Opening and period** (Ctrl+B, off by default): off shows two columns, Closing Debit / Closing Credit; on shows Opening · Period Debit · Period Credit · Closing, each balance with Dr / Cr.
- **Show zero balances** (off by default): ledgers whose opening, period and closing are all zero are hidden.

### What is shown
- A summary strip: **Debit total**, **Credit total**, **Difference in opening balances** (red, shown only when not zero), **Ledgers** shown.
- Rows in the order of the groups (Capital, Loans, Current Liabilities, … as in Masters › Groups), groups in bold, ledgers under them.
- The last rows: **Difference in opening balances** (only when not zero, on the side that makes the totals equal) and **Grand Total**.
- Income and expense ledgers start every financial year at zero: what they had in earlier years is counted in the opening of **Profit & Loss A/c** (as Tally).
- Cancelled vouchers have no effect.

### Drill and keys (Tally)
- **Enter** on a group: opens that group (its sub-groups and ledgers); a crumb "Trial Balance › Current Assets" on top; **Esc** or **Backspace** goes up one level.
- **Enter** on a ledger: the Ledger report of that ledger for the same period and branch, with a navy back bar "‹ Trial Balance"; Esc comes back to the same row.
- **F4 Contra, F5 Payment, F6 Receipt, F7 Journal**: a new voucher dated on the To date (today when the period runs to today). The report reloads after Save.
- **Alt+F5** Detailed, **Ctrl+B** Opening and period, **Alt+F2** period, **Alt+P** print, **Ctrl+F** find a group or ledger, ↑ ↓ move, PgUp / PgDn by 15 rows.

### Print and Excel
- Print in the tenant letterhead (never the screen): "Trial Balance", branch, "as on <To>" or the period, the rows as on screen (Detailed or not, with or without opening and period), the Difference row and Grand Total.
- Excel: the same columns, group rows bold, ledgers indented, plus a Group column.

### Phone (390px)
- The chips and toggles wrap; each row shows the name and the closing (Dr / Cr); "Opening and period" shows the four amounts under the name.

### Rights
- Menu right `/finance/reports/trial-balance` (View) shows the page and its API. A new-voucher key works only with the Create right of that voucher type. Drill to a ledger needs the Ledger report right (without it the ledger row does not open).

## Table design

No new table, no new index.
- Openings from `fin.LedgerOpening`; whole months from `fin.LedgerMonthBalance` (PK CompanyId, LocationId, LedgerId, Ym); the days of a part month from `fin.Posting` through `IX_fin_Posting_LedgerDate`. Under 2 s for a year of a branch.
- Procedure `fin.sp_Report_TrialBalance (@CompanyId, @LocationId, @From, @To)`:
  1. head: books start, FY start of @From, branch name;
  2. groups: GroupId, ParentGroupId, Name, Nature, SortOrder;
  3. ledgers: LedgerId, Name, GroupId, Opening (Dr +, Cr −), Debit, Credit (period), only ledgers with any amount (all when asked).
- The tree, group totals and the difference are added in the API; the totals are checked: Σ Debit of the period = Σ Credit of the period.
- MainDB script: menu `/finance/reports/trial-balance` "Finance Trial Balance" under Finance › Reports.

## Tests
- Grand totals equal; difference = Σ openings Dr − Σ openings Cr; group total = sum of its ledgers and sub-groups.
- Period debit total = Daybook debit total for the same period; ledger closing = Ledger report closing.
- A cancelled voucher changes nothing; another tenant or branch sees nothing.
- Income / expense of an earlier year move into Profit & Loss A/c opening.
- Part month (From 15th) = whole month from postings; the same result as from postings alone.

### Built differently (2026-12-21)
- The procedure reads the debit and credit of each ledger before three dates (FY start, From, the day after To), each from the month totals plus the postings of that date's own month; the period is the difference. Same result as from the postings alone, tested.
- Drill to a ledger sends the period as From – To; the Ledger report got a navy back bar ("Trial Balance › <group>: <period>"), and Esc there comes back to the same ledger row.
- Inside an opened group the condensed view lists its sub-groups and ledgers (one level); Detailed lists the whole branch under it.
- A find (Ctrl+F) searches the whole tree, not only the rows on screen.
