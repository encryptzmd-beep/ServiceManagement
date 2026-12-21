# Page 13: Ledger report (account statement)

TODO: F2.11 Report: Ledger. TDS moved to Phase 2 (2026-12-21).
Mock: `docs/mockups/finance-ledger-report.html`.
Where: Finance › Reports › **Ledger** (`/finance/reports/ledger`; also from the Ledgers list and the voucher side panel: "Open ledger").

The Ledger report shows every entry of one ledger in a period, with the opening balance, a running balance after each entry, the totals and the closing balance. For a bill-wise party it also shows the bills: what is pending, what is overdue and which vouchers settled them. It is the base of the party statement, the cash book and the bank book later.

## Features

### Choosing what to see
- **Ledger** (required): the ledger picker of the vouchers (type to search, alias and group shown). **PgUp / PgDn** go to the previous / next ledger in name order, keeping the period.
- **Period** chips: Today, This month, This FY (default), From – To. The From date never goes before the books start.
- **Branch**: the user's current branch. A user with more than one branch can choose **All branches** (each row then shows its branch).
- **Cost centre / Project**: shown only for a ledger tracked by cost centre or project; "All" by default. With one chosen, the opening comes from the opening split of that cost centre / project and only its entries are listed.
- **Narration** on / off (off by default; on, each row shows the voucher narration and the line narration under the particulars).

### What is shown
- A summary strip: **Opening**, **Debit** (period), **Credit** (period), **Closing**, with Dr / Cr.
- The rows, oldest first (date, then voucher number in its series order): Date · Number · Type (Journal, Contra, Receipt, Payment) · Particulars · Debit · Credit · Balance (Dr / Cr after the row).
  - **Particulars** = the other side of the voucher: the other ledger's name; "Ravi Traders + 2 more" when there are several; for a Receipt / Payment the instrument ("NEFT FDRLN…", "CHQ 458812"); for a bill-wise party the bills settled ("Against INV-0412").
  - The first row is **Opening balance**; the last rows are the period **Total** and the **Closing balance**.
- Cancelled vouchers have no effect and are not listed.
- A party ledger shows its bill-wise **Overdue** in the strip.

### Bill-wise tab (a bill-wise party only)
Ref no · Date · Due · Overdue days · Original · Settled · Pending · Settled by (voucher numbers, each opens the voucher). "Show settled" on / off (off: only pending). Advances and New refs are listed with their type.

### Drill, change and add: Tally keys
A key bar on the right lists every key (hidden on a phone). The voucher opens on its own page with a navy bar "‹ Ledger: <name>"; **Esc** (or Save) comes back to the same ledger, period, branch and row, and the report reloads.
- **Enter** (or click) on a row: the voucher opens in change mode (Tally Alter). Without the Edit right, or a cancelled voucher, it opens to view.
- **Ctrl+Enter**: change the ledger itself (Finance Ledgers form in a popup, as Alt+C on a voucher).
- **F4 Contra, F5 Payment, F6 Receipt, F7 Journal**: a new voucher with this ledger already filled: a cash / bank ledger in "Received in" / "Paid from" (Receipt, Payment) or line 1 (Contra, Journal); a party on the "Received from / Paid to" line or line 1. Date: the last date of the period (today when the period runs to today). F8 Sales and F9 Purchase are shown grey until those pages are built. Each key only with the Create right of that voucher type.
- **Alt+I** insert: as above, dated on the selected row's date. **Alt+2** duplicate: a copy of the selected voucher as a new one (today's date, new number, no bills ticked).
- **Alt+D** cancel the selected voucher (asks the reason, as on the voucher page). **Alt+P** print. **Alt+F5** Detailed on / off: under each row, the other lines of the voucher with their amounts and the narration (Tally Detailed). **Alt+F2** period.
- After Save the new or changed row is selected and marked for a moment.
- ↑ ↓ move between rows, PgUp / PgDn change the ledger, Ctrl+F finds in the rows (number, particulars, amount), Excel.

### Print and Excel
- Print in the tenant letterhead (never the screen): ledger name, group, branch, period, the rows with running balance, totals and closing; party address and GSTIN under the name for a party (a statement of account to send).
- Excel: the same rows with numbers as numbers.

### Phone (390px)
The choosers stack; the strip shows Opening and Closing; each row is a card (date, number, particulars, amount with Dr / Cr, balance); the bill-wise tab lists cards with pending and overdue.

### Rights (Settings › Roles › Finance Ledger Report)
View only (the other ticks are not used). The owner always has it. A user sees only the branches he may open.

### Built differently (2026-12-21)
- Branch: the report is of the branch chosen at the top of the screen, like the voucher pages (a voucher opens only in its own branch). All branches together and the cost centre / project filter come later, with Trial Balance.
- The index is IX_fin_Posting_LedgerDate on (CompanyId, LocationId, LedgerId, PostDate); one row per voucher (a ledger on two lines of one voucher shows both amounts on one row).
- Ctrl+Enter opens the ledger in Masters › Ledgers (browser Back returns).

### Not in this page
Bank reconciliation view (with banking), interest calculation, e-mailing the statement, ledger in a foreign currency, Daybook / Trial Balance / Cash and Bank book (next pages; they reuse this report's engine), the Excel-like column chooser and saved views (F2.9, later).

## Table design (ProjectDB 76, additive, safe to re-run)

No new table. One index and two procedures:
- Index `IX_fin_Posting_LedgerDate` on fin.Posting (CompanyId, LedgerId, PostDate, LocationId) INCLUDE (Debit, Credit, VoucherId, CostCentreId, FinProjectId), for All branches and the cost centre / project filter (the existing index starts with LocationId after LedgerId).
- `fin.sp_Report_Ledger` (@CompanyId, @LocationId NULL = all branches the API allows, @LedgerId, @From, @To, @CostCentreId, @FinProjectId, @Narration):
  1. the ledger (name, group, nature, bill-wise, tracked by, party address / GSTIN);
  2. the opening at @From: fin.LedgerOpening (or fin.OpeningSplit with a cost centre / project) + postings before @From, month totals from fin.LedgerMonthBalance for whole months and fin.Posting for the days of the month (no cost centre / project filter: month totals; with one: postings);
  3. the rows: one per voucher line of the ledger in the period (postings joined to the voucher; status saved only), with the other side, instrument, allocation text, narration, and the running balance (SUM OVER, ordered by date, series sequence, voucher id, line).
  Rows are paged by 500 on the server (the opening of a page is the balance after the previous page), so a ledger with years of entries opens quickly.
- `fin.sp_Report_LedgerBills` (@CompanyId, @LocationId, @LedgerId, @ShowSettled): the bill-wise tab: opening bills, New refs and Advances with original, settled, pending, overdue days and the vouchers that settled them.
- MainDB 99: menu Finance › Reports › Ledger (`/finance/reports/ledger`, View) for Admin and CompanyAdmin, like the voucher menus.

## API
- `GET api/finance/reports/ledger?ledgerId=&from=&to=&branch=current|all&costCentreId=&projectId=&narration=&page=` (Finance Ledger Report View; tenant from the token; All branches only with rights on each branch).
- `GET api/finance/reports/ledger/{ledgerId}/bills?settled=` (same right).

## Tests
- Opening = books opening + entries before From; running balance after each row; closing = opening + Dr − Cr; same totals as fin.LedgerMonthBalance.
- A cancelled voucher is not listed and has no effect; an edited voucher shows its new amount.
- Period across months (month totals + days) gives the same opening as summing every posting.
- Cost centre / project filter: opening from the split, only its rows.
- Branch: another branch's entries are not shown; All branches only for a user with both branches; another tenant's ledger is refused.
- Particulars: the other ledger, "+ n more", instrument, bills settled.
- Bill-wise tab: INV-0412 settled by RV/0001, pending 0; INV-0448 pending with overdue days.
- Paging: 1,200 rows in pages of 500 with the right running balance across pages.
- Rights: without View the menu link is hidden and the API refuses.
