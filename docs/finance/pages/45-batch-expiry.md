# Page 45: Batch / Expiry

Approved: 2026-12-29 ("go" on the mock `docs/mockups/finance-batch-expiry.html`).
Where: Finance › Reports › Batch / Expiry (`/finance/reports/batches`; `?item=<id>&batch=<no>` opens one batch; `on`, `v=item`, `soon`, `used`, `gr`, `gd`, `c` keep the filters).

## Decisions

- Items with Track batch only, of the branch in use, on any day. Read only, no new table.
- Groups: Expired, Next N days (15 / 30 / 60 / 90), up to 90 days, Later, No expiry date. On its expiry date a batch is still good.
- The expiry of a batch is the last date its vouchers carry; a second date is told.
- Value = quantity at the cost of the item in the branch, split over the godowns and then the batches: the total is the one of Stock Summary.
- Came from: the first voucher that brought the batch into the branch (a sales return only when nothing else did). Godown transfers and goods to and from a job worker are not movements here, as in the Stock Item Ledger.
- Customers: sold on invoices and on delivery notes that took the goods, less sales returns.
- An expired batch on a Sales Invoice or Delivery Note line gives a warning on the line; saving is not refused. A line from a delivery note gives none (the goods are gone).
- Only the last 1,000 movements of a batch are shown; totals and customers count all.

## Procedures (ProjectDB 113, MainDB 132)

- New: `fin.sp_StockBatches`, `fin.sp_StockBatchMoves`. MainDB 132: menu right Finance Batch Expiry (View).
- API `api/finance/stock-report/batches` and `/batches/{itemId}?batch=&on=`.

## Tests

- `EncryptzTests/BatchExpiryTests.cs` (rules, rights, script; on LocalDB: supplier to customer, a past day, used up, total = Stock Summary, other branch and tenant), `finance-batch-expiry-component.spec.ts`.
