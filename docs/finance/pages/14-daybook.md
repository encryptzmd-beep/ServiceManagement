# Page 14: Daybook

TODO: F2.10 Report: Daybook.
Mock: `docs/mockups/finance-daybook.html`.
Where: Finance › Reports › **Daybook** (`/finance/reports/daybook`).

The Daybook lists every voucher of the branch in a period, in the order they happened, whatever the ledger: the accountant's first screen of the day ("what was entered today?"). Like Tally's Day Book, each row is one voucher; Detailed shows its full double entry. The same Tally keys as the Ledger report open, change and add vouchers.

## Features

### Choosing what to see
- **Period** chips: Today (default, like Tally), Yesterday, This month, This FY, From – To. **Alt+F2** jumps to the period; **F2** changes the date of Today (one day).
- **Branch**: the branch chosen at the top of the screen (read-only here, like the Ledger report).
- **Voucher type**: All (default), Journal, Contra, Receipt, Payment (Sales, Purchase and the others join when they are built). Several can be ticked.
- **Show cancelled** on / off (off by default). On: cancelled vouchers are listed greyed out with "Cancelled" and no amount; they never count in the totals.
- **Detailed** (Alt+F5) on / off.

### What is shown
- A strip: **Vouchers** (count), **Debit total**, **Credit total** (always equal; a difference would mean a broken voucher and is shown red), and the count per type (Journal 3 · Contra 1 · Receipt 4 · Payment 2).
- The rows, oldest first (date, then voucher type, series and number): Date · Number · Type · Particulars · Debit amount · Credit amount · Entered by.
  - **Particulars** = the main ledger of the voucher, as Tally: the party (Receipt: "Received from", Payment: "Paid to"), the first Dr ledger of a Journal, the bank / cash receiving in a Contra; "+ 2 more" when more ledgers are on the same side. The instrument (CHQ 458812, NEFT …) under it.
  - **Debit / Credit amount**: the voucher total in the column of the main ledger's side (Tally's Debit Amount / Credit Amount columns).
  - **Entered by**: the user who saved it last, with the time (small, grey).
- With more than one day in the period, a thin **day line** above each day's first voucher (date · vouchers · day total).
- Last row: the period **Total**.
- **Detailed**: under each voucher, every line (Dr / Cr, ledger, amount, bills settled, cost centre / project when not the default) and the narration.

### Drill, change and add: Tally keys (same as the Ledger report)
A key bar on the right (hidden on a phone). The voucher opens on its own page with the navy bar "‹ Daybook: <period>"; **Esc** (or Save) comes back to the same period, filters and row.
- **Enter** (or click): the voucher in change mode; without the Edit right, or a cancelled voucher, it opens to view.
- **F4 Contra, F5 Payment, F6 Receipt, F7 Journal**: a new voucher, dated on the period's last day (today for Today). F8 Sales, F9 Purchase grey until built. Each key only with the Create right of that type.
- **Alt+I** insert: a new voucher of the selected row's type, on that row's date. **Alt+2** duplicate the selected voucher. **Alt+D** cancel it (asks the reason). **Alt+P** print. **Alt+F5** Detailed. **Alt+F2** period. **F2** another day.
- ↑ ↓ move, PgUp / PgDn a page of rows, Ctrl+F finds in the rows (number, particulars, amount, narration), Excel.
- After Save the new or changed row is selected and marked for a moment.

### Print and Excel
- Print in the tenant letterhead: "Day Book", branch, period, the rows (Detailed when it is on), totals per day and for the period.
- Excel: the rows with numbers as numbers; with Detailed, one row per line.

### Phone (390px)
Chips scroll; the strip shows Vouchers and Total; each voucher is a card (number · type, date, particulars, amount Dr / Cr); a day line between days; the key bar is replaced by an "Actions" button (New voucher, Detailed, Show cancelled).

### Rights (Settings › Roles › Finance Daybook)
View only. The owner always has it. Vouchers keep their own rights (Enter opens to view without Edit; F-keys need Create).

### Not in this page
All branches together and the cost centre / project filter (with Trial Balance), the Excel-like column chooser and saved views (F2.9), voucher register per type with bulk print (F2.6), deleted vouchers (F2.7).

## Table design (ProjectDB 77, additive, safe to re-run)

No new table. One index and one procedure:
- Index `IX_fin_Voucher_Daybook` on fin.Voucher (CompanyId, LocationId, VoucherDate) INCLUDE (VoucherTypeId, SeriesId, SeqNo, Status, TotalAmount), created only when no index already starts with these columns.
- `fin.sp_Report_Daybook` (@CompanyId, @LocationId, @From, @To, @Types NVARCHAR (comma list, NULL = all), @ShowCancelled BIT, @Skip, @Take = 500):
  1. head: voucher count, Debit and Credit totals (from fin.Posting of saved vouchers), count per type, branch name;
  2. a page of vouchers in order (date, type, series sequence, id): number, type, status, main ledger and side, "+ n more", instrument, amount, narration, last saved by and when;
  3. the lines of those vouchers (for Detailed and the print), with ledger, Dr / Cr, amount, cost centre / project;
  4. their bill allocations (ref, type, amount).
- MainDB 100: menu Finance › Reports › Daybook (`/finance/reports/daybook`, View) for Admin and CompanyAdmin, like the Ledger report.

## API
- `GET api/finance/reports/daybook?from=&to=&types=&cancelled=&page=` (Finance Daybook View; tenant and branch from the token; From before To; at most 1 year).

## Tests
- Every saved voucher of the branch in the period is listed once, in order; another branch's and another tenant's are not.
- Debit total = Credit total = sum of postings of the period; cancelled vouchers listed only with Show cancelled and never in the totals.
- Type filter; count per type; paging over 500 rows with the same totals.
- Particulars: party of a Receipt / Payment, first Dr of a Journal, "+ n more", instrument.
- Keys: Enter opens the voucher with the Daybook back bar; Esc returns to the same row; F5 opens a new Payment on the period's last day; Alt+D cancels and the row goes (or greys with Show cancelled).
- Rights: without View the menu is hidden and the API refuses.

### Built differently (2026-12-21)
- No new index: IX_fin_Voucher_Date (CompanyId, LocationId, VoucherDate) from script 72 already serves the report, so IX_fin_Voucher_Daybook was not created.
- On a cancelled voucher, Cancel (Alt+D) is greyed out and Enter opens the voucher view only.
- On a phone the Detailed lines show under each voucher as Dr/Cr chip, ledger and amount.
