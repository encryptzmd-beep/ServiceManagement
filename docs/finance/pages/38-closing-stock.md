# Page 38: Closing Stock, used by the Profit & Loss and the Balance Sheet

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-closing-stock.html`).
Where: Finance › Inventory › Closing Stock (`/finance/inventory/closing-stock`; `?on=` selects a date, `&new=1` starts one, `&back=` returns to the report).

## Decisions

- As in Tally: the user enters the closing stock value; it is not taken from the inventory by itself. No cost of goods sold is posted (user, 2026-12-27).
- One value per branch and date. Closing stock = last entry on or before To; opening stock = last entry before From; none = the Stock-in-Hand ledgers' balance.
- The entry replaces the balance of every Stock-in-Hand ledger (LedgerKind 7), so nothing is counted twice. When the opening is an entry, the profit before the period changes by the same amount, so the Balance Sheet keeps tying.
- The Stock Summary's value on the date is offered (needs Finance Stock Value), with the part whose supplier bill has not come.
- Refused: before the books start, after the current financial year, on or before the books lock, a second entry on a date, an older copy.
- No setting: a tenant's reports change only when somebody enters a value. Trial Balance unchanged.

## Tables and procedures (ProjectDB 103, MainDB 125)

- New: `fin.ClosingStock`; `fin.fn_StockValueOn`; `fin.sp_ClosingStock_List / _Value / _Save / _Delete / _ForPeriod`.
- `fin.sp_MasterAudit_Search` again, naming a closing stock by branch and date (a deleted one too).
- Scripts 80 and 81 are unchanged: `FinanceReportService` puts the entry in (`BuildProfitLoss`, `WithEnteredStock`). A database without script 103 reports as before.
- MainDB 125: menu right Finance Closing Stock.
- API `api/finance/closing-stock` (GET, POST, DELETE) and `/value?asOn=`.

## Tests

- `EncryptzTests/ClosingStockTests.cs` (rules, both reports tie, rights, scripts; on LocalDB: value on a date, periods, lock, stale copy, tenants, audit), `finance-closing-stock-component.spec.ts`, and additions to the Profit & Loss and Balance Sheet specs.
