# Page 39: Physical Stock

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-physical-stock.html`).
Where: Finance › Inventory › Physical Stock (`/finance/inventory/physical-stock`, Ctrl+F7; `?open=new` or `?open=<count>`, `?voucher=<voucher>` from the Stock Item Ledger, `&back=` returns).

## Decisions

- A count is of one branch, one godown and one day (the stock at the end of that day). It is saved as often as needed and does not touch the stock. **Adjust stock** (Alt+S) gives it its number (PS series) and writes only the differences.
- An empty line is not counted and not changed; 0 means none there. `=` takes the book quantity.
- A shortage has a reason: Difference, Wastage, Damaged or Used. Extra is always Difference.
- A serial number not ticked goes out, one found comes in; so a line can differ although the quantities agree.
- Extra goods come in at the average cost of the date (else the last known cost); shortages go out at the tenant's costing (Average or FIFO). On a day, the count comes after every other movement.
- Nothing is posted to the ledgers. The Closing Stock page offers the corrected value; the user enters it.
- If the books moved between reading and adjusting, Adjust is refused, the sheet is read again and what is counted stays. A later back-dated voucher shows "Work out again".
- Dated in the future (this financial year): may be saved, adjusted only from that day. The books lock applies.
- Rights: Create starts a count, Edit goes on with it and adjusts, Delete cancels (with a reason; nothing is deleted). Cost and value only with Finance Stock Value.

## Tables and procedures (ProjectDB 104, MainDB 126)

- New: `fin.StockCount`, `fin.StockCountLine`, `fin.StockCountSerial`; `fin.fn_StockCountMoves`, `fin.fn_StockUnitCostOn`; `fin.sp_StockCount_Sheet / _Save / _Get / _List / _Cancel`.
- `fin.sp_StockItemLedger` again: a count is the last movement of its day. `StockCosting` does the same.
- MainDB 126: menu right Finance Physical Stock.
- API `api/finance/stock-counts` (list, `/new`, `/sheet`, `/{id}`, `/voucher/{id}`, `/{id}/history`, save, `/adjust`, `/{id}/cancel`).

## Tests

- `EncryptzTests/StockCountTests.cs` (rules, costing, rights, scripts; end to end on LocalDB), `finance-stock-count-component.spec.ts` (rules and page), the Stock Summary spec (a count opens from the ledger).
