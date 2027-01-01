# Page 18: Balance Sheet (F5.2, branch view)

Finance › Reports › Balance Sheet (`/finance/reports/balance-sheet`). Mock: `docs/mockups/finance-balance-sheet.html`.

## Features

### What is shown
- The Balance Sheet of the branch chosen at the top, as at the last day of the period (This month, This FY (default), From – To; Alt+F2).
- **Horizontal** (Tally): Capital and Liabilities on the left, Assets on the right, both with the same Total. **Vertical** (Ctrl+V, always on a phone): Capital and Liabilities with their total, then Assets with theirs.
- Top groups of nature Liability (Capital Account, Loans, Current Liabilities, Branch / Divisions, Suspense A/c and the tenant's own) on the left; nature Asset (Fixed Assets, Investments, Current Assets, Misc. Expenses) on the right, in the groups' order. A group with no balance is left out.
- Amounts are the closing balances as at the date: openings entered plus every posting up to the date. An amount on the "wrong" side (a liability group with a debit balance) shows in brackets.
- **Profit & Loss A/c** line on the left: Opening Balance (the profit from the books start to the day before the period) + Current Period (the Nett Profit of the period, the same figure as the Profit & Loss page). A loss is in brackets and red.
- **Difference in opening balances** (red, on the side that is short) when the openings entered do not agree, as in the Trial Balance.
- Strip: Own funds (capital + profit), Loans and current liabilities, Current assets, Working capital (current assets − current liabilities), Current ratio. Phone: Total and Working capital.
- Stock (since page 38): Stock-in-Hand = the closing stock entered by the user (page 38); without an entry, the Stock-in-Hand ledgers' balance (the same as the Profit & Loss closing stock).

### Detailed and drill (Tally keys)
- Alt+F5 Detailed: one level of sub-groups and ledgers under each group in the inner column; the Profit & Loss A/c shows Opening Balance and Current Period.
- Arrows move up and down a side, left / right across. Enter on a group: its Group Summary (Opening, Debit, Credit, Closing of each sub-group and ledger). Enter on a sub-group opens it in place; Enter on a ledger opens its Ledger report (back bar "Balance Sheet"). Enter on Profit & Loss A/c opens the Profit & Loss page for the same period. Esc / Backspace goes up one level.
- F4 Contra, F5 Payment, F6 Receipt, F7 Journal: a new voucher; back here after Save. Ctrl+F find (marks matches, selects the first).

### Print and Excel
- Print: what is on screen in the tenant letterhead with branch and date: horizontal (landscape), vertical, or the open Group Summary. Excel: the vertical form.

### Phone (390px)
- Always vertical; strip shows Total and Working capital; no sideways scrolling.

### Rights (Settings › Roles › Finance Balance Sheet)
- View opens it. Opening a ledger needs View on Ledger Report; the Profit & Loss line needs View on Profit Loss; a new voucher needs Create on its page.

### Built differently (2026-12-21)
- The Profit & Loss A/c ledger (SystemKey PROFIT_LOSS) is not listed under Reserves & Surplus: its balance on the first day is part of the line's Opening, its entries in the period show as "Transferred".
- The Current Period profit is taken from the Profit & Loss build itself (the API runs fin.sp_Report_ProfitLoss), so the two pages can never disagree.
- The difference line is the whole gap between the sides; when it is not the openings' difference, a red note says how much comes from entries on Stock-in-Hand ledgers (counted again as closing stock).
- The Profit & Loss page got a back bar: opened from the Balance Sheet, Esc returns to the Profit & Loss A/c line (URL `at=pl`).
- Strip figures below zero are in brackets and red (a bank OD with money in it makes "Loans and current liabilities" negative).

### Not in this page
All branches together and inter-branch accounts (F5.3), cost centre / project view (F5.5), two dates side by side, schedules (Schedule III form).

## Table design (ProjectDB 81, additive, safe to re-run)

No new table. One procedure:
- `fin.sp_Report_BalanceSheet` (@CompanyId, @LocationId, @From, @To):
  1. head: books start, From (clamped to the books start), To, branch name;
  2. the groups of nature 1 / 2 with ParentGroupId, Nature, LedgerKind, SortOrder;
  3. per ledger of those groups: Opening (balance on From), Debit and Credit of the period, Closing (balance on To): whole months from fin.LedgerMonthBalance, part months from fin.Posting, openings from fin.LedgerOpening;
  4. one row: the profit before From (income and expense ledgers from the books start to From − 1, with the stock change of those days) and the openings' difference (Σ Dr − Σ Cr of fin.LedgerOpening).
- The Current Period profit comes from the Profit & Loss build (`fin.sp_Report_ProfitLoss`), so both pages always show the same Nett Profit.
- MainDB 104: menu Finance › Reports › Balance Sheet (`/finance/reports/balance-sheet`, View) for Admin and CompanyAdmin.

## API
- `GET api/finance/reports/balance-sheet?from=&to=` → head, Liabilities and Assets sides (groups with sub-groups and ledgers), Profit & Loss A/c (opening, current), difference, strip figures.

## Tests
- Liabilities + Profit & Loss A/c (+ difference) = Assets on every period; a branch with balanced openings has no difference.
- Each ledger's closing = the Trial Balance's closing of the same ledger and period.
- Current Period = the Profit & Loss page's Nett Profit; Opening Balance = the profit of the earlier days (FY 2027-28 carries FY 2026-27).
- Openings that do not agree: the difference shows on the short side and the totals still match.
- A part month at both ends; cancelled vouchers have no effect; another branch and another tenant get nothing.
- Rights: without View the menu link is hidden and the API refuses.
