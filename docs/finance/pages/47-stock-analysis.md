# Page 47: Stock Analysis

Approved: 2026-12-29 ("mock approved, go" on the mock `docs/mockups/finance-stock-analysis.html`).
Where: Finance › Reports › Stock Analysis (`/finance/reports/stock-analysis`; `?v=reorder` or `?v=ageing` opens a tab; the filters are kept in the address).

## Decisions

- One page with three tabs: Movement, Reorder, Ageing. The godown summary is Stock Summary › Godowns (page 37) and is not built again.
- Went out = sold less returned, used, and sent to other branches. A move between godowns is not counted. Fast: the stock lasts up to 30 days at the pace of the period; Normal up to 90; Slow more; Not moving: nothing went out.
- The period does not start before the first stock of the branch; the page then says from when.
- Reorder level: may be set for each branch. Empty = the level on the item; 0 = never. A change is in the Audit Trail of the item.
- To order = level − in stock − on order − on the way from other branches, at least the minimum order quantity. Orders waiting for approval count as on order.
- Last supplier and rate: of the last bill, else Goods Received, else order; less the discount, per base unit.
- Purchase Order button: one order for each supplier, opened filled in but not saved. The quantity is in the purchase unit, up to whole boxes.
- Ageing: first in, first out. A sales return, goods taken back and goods found in a count do not make the stock new. Items below zero are told apart, not aged.
- Values are at the cost of Stock Summary, so the totals are the same; they need Finance Stock Value. The last rate needs Finance Stock Value or View on Finance Purchase Order.

## Data (ProjectDB 115, MainDB 134)

- New: table `fin.ItemBranchLevel`, index `IX_fin_StockMove_Day`, `fin.fn_StockOn`, `fin.fn_StockWentOut`, `fin.sp_StockAnalysis_Movement`, `fin.sp_StockAnalysis_Reorder`, `fin.sp_StockAnalysis_Ageing`, `fin.sp_ItemBranchLevel_Set`, `fin.sp_ItemBranchLevel_Get`.
- MainDB 134: menu right Finance Stock Analysis (View opens, Edit sets the level of the branch).
- API `api/finance/stock-report/movement`, `/reorder`, `/ageing`, `PUT /reorder/{itemId}/level`.
- Purchase Order opens with `?open=new&supplier=<id>&lines=<item:qty:rate,…>`; its stock card shows the level of the branch.

## Tests

- `EncryptzTests/StockAnalysisTests.cs`, `finance-stock-analysis-component.spec.ts`, `finance-order-component.spec.ts`, `finance-stock-summary-component.spec.ts`.
