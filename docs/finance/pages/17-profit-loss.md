# Page 17: Profit & Loss

TODO: F5.1 Report: Profit & Loss (branch view; cost centre / project / consolidated later).
Mock: `docs/mockups/finance-profit-loss.html`.
Where: Finance › Reports › **Profit & Loss** (`/finance/reports/profit-loss`).

Tally's Profit & Loss A/c for the branch chosen at the top of the screen and a period: the Trading part gives the Gross Profit, the Profit & Loss part the Nett Profit or Nett Loss.

## Features

### What is shown
- Period chips: This month, This FY (default), From – To (Alt+F2). From never before the books start.
- Strip: Sales and direct incomes, Gross Profit, Indirect expenses, Nett Profit (green) or Nett Loss (red), Nett margin (nett profit ÷ sales and direct incomes).
- **Horizontal** (desktop default, as Tally), two sides:
  - Trading, left (Dr): Opening Stock, Purchase Accounts, Direct Expenses, Gross Profit c/o. Right (Cr): Sales Accounts, Direct Incomes, Closing Stock, Gross Loss c/o. Both sides add to the same total.
  - Profit & Loss, left: Gross Loss b/f, Indirect Expenses, Nett Profit. Right: Gross Profit b/f, Indirect Incomes, Nett Loss. Both sides add to the same Total.
- **Vertical** (Ctrl+V; always on a phone): Trading and Profit & Loss one under the other, incomes first, "Less:" lines in brackets.
- Groups are those of nature Income / Expense: the Trading part takes groups that affect gross profit (Sales Accounts, Direct Incomes, Purchase Accounts, Direct Expenses and a tenant's own groups set so), the rest go below. A tenant's own sub-group shows inside its group.
- Amount of a group / ledger = its debit − credit of the period (an income shows its credit balance). A ledger with the "wrong" side (for example a refund bigger than the sales) shows the amount in brackets on its side.
- **Stock**: until inventory is built, Opening Stock = the balance of the Stock-in-Hand ledgers on the first day of the period, Closing Stock = their balance on the last day. When inventory comes (M3), closing stock comes from the stock valuation.
- Cancelled vouchers have no effect. Zero groups and ledgers are hidden.

### Detailed and drill (Tally keys)
- **Alt+F5 Detailed**: the ledgers under each group (amount in an inner column, the group total on the group line).
- **Enter** on a group: Group Summary (its sub-groups and ledgers with debit, credit and amount, a total); **Esc** back. **Enter** on a ledger: its Ledger report for the same period with the bar "‹ Profit & Loss"; Enter there opens a voucher; Esc comes back step by step to the same row.
- ↑ ↓ (and ← → between the two sides), F4–F7 new voucher, Alt+P print, Ctrl+F find, Excel.

### Print and Excel
Print in the tenant letterhead, horizontal (landscape) or vertical as on screen, groups or Detailed. Excel: the vertical form with numbers as numbers.

### Phone (390px)
Vertical only; each line a row with its amount; strip shows Gross Profit and Nett Profit.

### Rights (Settings › Roles › Finance Profit Loss)
View only. Opening a ledger needs View on Finance Ledger Report. The owner always has it.

### Built differently (2026-12-21)
- Find (Ctrl+F) marks the matching groups and ledgers and selects the first one; it does not hide the other lines (the two sides must stay level).
- The phone always shows the vertical form; the strip there shows Gross and Nett Profit only.
- Excel is always the vertical form (one column of amounts is easier to work with than two sides).
- Coming back from a ledger uses `row` (the ledger) and `g` (the open Group Summary); with groups only, the ledger's top group is selected.

### Not in this page
Cost centre / project / consolidated view (with F5.5), comparison of two periods and percentage columns, the Balance Sheet (next page), inventory-based closing stock (M3).

## Table design (ProjectDB 80, additive, safe to re-run)

No new table. One procedure:
- `fin.sp_Report_ProfitLoss` (@CompanyId, @LocationId, @From, @To):
  1. head: books start, From (clamped), To, branch name;
  2. the groups of nature 3 / 4 and the Stock-in-Hand groups (kind 7) with ParentGroupId, Nature, AffectsGrossProfit, LedgerKind, SortOrder;
  3. per ledger of those groups: Debit and Credit of the period (whole months from fin.LedgerMonthBalance, part months from fin.Posting); for stock ledgers: the balance on From (opening entered + everything before) and on To.
- MainDB 103: menu Finance › Reports › Profit & Loss (`/finance/reports/profit-loss`, View) for Admin and CompanyAdmin.

## API
- `GET api/finance/reports/profit-loss?from=&to=` → head, Trading and P&L sides (groups with their ledgers and sub-groups), opening and closing stock, gross and nett figures.

## Tests
- Gross Profit = (sales + direct incomes + closing stock) − (opening stock + purchase + direct expenses); both Trading sides equal.
- Nett Profit = gross profit + indirect incomes − indirect expenses; both P&L sides equal; loss on the other side.
- The sum of every income and expense ledger's period figure = the Trial Balance's for the same period; Nett Profit = − (that sum) + closing stock − opening stock.
- A part month at both ends; a later financial year starts at zero; cancelled vouchers have no effect; another branch and another tenant get nothing.
- Rights: without View the menu link is hidden and the API refuses.
