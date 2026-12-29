# Page 48: Gross Profit

Approved: 2026-12-29 ("mock approved, go" on the mock `docs/mockups/finance-gross-profit.html`).
Where: Finance › Reports › Gross Profit (`/finance/reports/gross-profit`; `?v=item` or `?v=project` opens a tab; the filters are kept in the address).

## Decisions

- Profit = sales without GST, less returns, less the cost of the goods. The cost is the one of Stock Summary (the stock movement). An invoice from a delivery note takes the note's cost, for the quantity invoiced.
- A service has no cost. A credit or debit note without goods changes only the sales.
- A voucher with goods whose cost is not known is left out of all totals and named; it comes in when the purchase is entered.
- Three tabs with the same total: by invoice, by item, by project.
- Own right, off until ticked. It shows cost and profit without Finance Stock Value.
- Project on Sales Invoice: optional, shown only when the branch has a project besides General; the customer's projects first. A return takes the project of its invoice. Older invoices are "No project".
- Material of a project (page 49, Project Material) is in two columns of By project: Material and After material. Other expenses of a project are not in it.
- Gross profit of Profit & Loss may differ (entered closing stock, direct expenses).

## Data (ProjectDB 116, MainDB 135)

- New: column `fin.Voucher.FinProjectId`, function `fin.fn_GrossProfitLines`, procedures `fin.sp_GrossProfit`, `fin.sp_Voucher_SetProject`. The voucher save procedures are not changed; the project is set after the save, only when there is or was one.
- MainDB 135: menu right Finance Gross Profit (View).
- API `GET api/finance/stock-report/gross-profit`, `/gross-profit/{voucherId}` (lines), `GET` projects on the Sales Invoice API.

## Tests

- `EncryptzTests/GrossProfitTests.cs`, `finance-gross-profit-component.spec.ts`, `finance-sales-invoice-component.spec.ts`.
