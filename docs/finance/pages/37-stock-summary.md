# Page 37: Stock Summary and Stock Item Ledger (F3.17, first part of F4.1)

Approved: 2026-12-27 ("go" on the analysis and the mock `docs/mockups/finance-stock-summary.html`, with the costing in this page).
Where: Finance › Reports › Stock Summary (`/finance/reports/stock-summary`; `?item=` = the item's ledger).

## Decisions

- Cost per item and branch, not per godown or batch: a godown's or batch's stock is its quantity at that cost, and the parts add up to the item's value.
- Outward movements get their cost from `StockCosting` (Average or FIFO). A sales return comes back at its sale's cost, a purchase return goes out at its bill's cost; stock sold before it came in takes the last known cost, corrected by the purchase that covers it. A quantity of 0 is worth 0.
- Order on one day: inward, outward, sales returns.
- An item is costed over its whole history each time; only movements whose cost changed are written. Nothing is written when stock moved meanwhile (stamp checked under the stock lock); the item stays queued.
- Opening the report costs what waits (5 seconds at most); the rest shows "Stock values are updating". The background run is off until PlatformSettings FinanceStockCosting = 1.
- The opening stock is Opening even when it is dated inside the period.
- With one godown only the closing stock has a value.
- Cost needs its own right (Finance Stock Value); without it the API sends no value.
- No posting: the P&L and the Balance Sheet use the closing stock the user enters (page 38), where this value is offered.

## Tables and procedures (ProjectDB 102, MainDB 124)

- New: `fin.StockCostState` (method last used per item and branch).
- `fin.sp_StockCost_Pending / _Load / _Apply`; `fin.sp_Grv_Revalue` again: a bill that changes a GRV's value now queues its items.
- `fin.sp_StockSummary` (month balances for whole months, movements for the days at the ends), `fin.sp_StockItemLedger`.
- MainDB 124: menu rights Finance Stock Summary and Finance Stock Value; setting FinanceStockCosting = 0.
- API `api/finance/stock-report/summary` and `/items/{id}`.

## Tests

- `EncryptzTests/StockSummaryTests.cs` (cost rules, any mix adds up, rights, scripts; on LocalDB: periods, ledger = summary, dearer bill, FIFO switch, tenants) and `finance-stock-summary-component.spec.ts`.
