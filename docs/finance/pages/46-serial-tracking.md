# Page 46: Serial Tracking

Approved: 2026-12-29 ("mock approved, go" on the mock `docs/mockups/finance-serial-tracking.html`, with the months of warranty kept at the sale).
Where: Finance › Reports › Serial Tracking (`/finance/reports/serials`; `?item=<id>&serial=<no>` opens one piece; `c`, `it`, `gd` keep the card and the filters).

## Decisions

- Every piece the branch in use ever had, where it is now: In stock, With customer, At job worker, Back to supplier, To another branch, Used, Not found (stock count), Lost at job worker. No cost is shown, so Finance Stock Value is not needed.
- The state is the last movement in the branch. A piece comes in and goes out in turn; within one day the movements are put in turn, whatever order the vouchers were typed in.
- Warranty: months on the item (Items › Stock and rates, only with Track serial numbers). Empty = the linked product's, 0 = none. It runs from the day of the sale (Sales Invoice, or the Delivery Note that took the goods); its last day is the day before the same date after so many months.
- The months are kept with the sale. A later change on the item does not change them; an edit of the voucher keeps them. Sold before script 114, or while the item had no months: the present months of the item count.
- Find is done by the server (serial number, item, code, party, supplier), 100 pieces at a time. A scan and Enter opens the exact number, or the only one found.
- A move between godowns, or to a job worker and back unused, is one line "Moved" in the history.
- The bill of a Goods Received is told only when its line is on one bill.
- Print and Excel hold the first 5,000 pieces of the filters and say so when there are more.

## Data (ProjectDB 114, MainDB 133)

- New columns: `fin.Item.WarrantyMonths`, `fin.StockMoveSerial.WarrantyMonths`.
- New: `fin.fn_SerialMoves`, `fin.sp_SerialList`, `fin.sp_SerialHistory`, `fin.sp_Item_Warranty`, `fin.sp_Item_SetWarranty`. Changed in place: `fin.sp_Stock_Write`.
- MainDB 133: menu right Finance Serial Tracking (View).
- API `api/finance/stock-report/serials` and `/serials/{itemId}?serial=`.

## Tests

- `EncryptzTests/SerialTrackingTests.cs` (item rule, script, rights; on LocalDB: goods received, transfer, delivery note, edit after the months changed, return, sold again the same day, supplier return, find, parts, other branch and tenant), `finance-serial-tracking-component.spec.ts`, `item-rules.spec.ts`.
