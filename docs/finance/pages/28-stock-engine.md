# Page 28: Stock engine (F3.6)

Approved: 2026-12-23 ("go" on the analysis). No screen of its own; no mock (no layout change).
Where: under every screen that moves stock. Today only Opening Balances › Stock writes stock; Purchase, Sales, Delivery Note, Receipt Note and Stock Journal will call the same engine.

## Features

- One place for every stock quantity: `fin.StockMove`, one row per stock line (branch, godown, item, batch, expiry, date, qty in or out in the base unit, rate, value).
- A source (the openings of a branch, or a voucher) always replaces all its lines: an edit never adds twice.
- The openings of a branch are its first lines, dated the books start; saving the openings writes them again (inside the same transaction).
- Negative stock: the item's own choice, else the setting Stock.Negative (default Warn).
  - Allow: nothing. Warn: saved, with one warning per short godown and batch. Block: refused (THROW 51010).
  - Checked on the day-end balance of every day from the first date touched, so a back-dated sale cannot leave a later one short.
  - Message: "Not enough stock of {item} [(batch B)] in {godown} on dd-MM-yyyy: short by N {unit}."
- Serial numbers: in stock at most once per tenant and item; out only when in stock, and only from the godown it is in; one serial per piece.
- Batches: required for batch items, cleared for others; expiry only for expiry items.
- Month balances (`fin.StockMonthBalance`) rewritten for the months touched; the Items Stock column reads them.
- Cost queue (`fin.CostRecalcQueue`): the earliest date touched per item and branch; the costing worker (F4.1, Average / FIFO) drains it later. An out's value stays empty until costed.
- One write at a time per tenant (application lock), so two saves cannot both pass the stock check.

## Tables and procedures (ProjectDB 93)

- New: fin.StockMove, fin.StockMoveSerial, fin.StockMonthBalance, fin.CostRecalcQueue.
- fin.sp_Stock_Write (@CompanyId, @SourceKind 0 openings / 1 voucher, @SourceId, @Moves JSON, @Warnings OUT).
- fin.sp_Stock_SyncOpenings; fin.sp_StockOpening_Recompute again (also syncs); fin.sp_Stock_OnHand; fin.sp_Item_List again (Stock from the month balances).
- The script writes the moves of the openings already saved; safe to re-run.

## API / C#

- `StockRules` (checks without the database, negative mode, warnings), `FinanceStockService.Write / OnHand`.
- GET api/finance/items/{id}/stock?locationId=&godownId=&asOn= : stock by branch, godown and batch, and the serial numbers in stock.
- Stock opening save: a 51010 refusal is shown as the message.

## Tests

- EncryptzTests/StockEngineTests.cs: rules, JSON, script only adds; on LocalDB: openings as moves, item list, Warn then Block, back-dated refusal, lower opening refused, serials (not in stock, already in stock, wrong godown, count), wrong godown, service item, other tenant, re-run.
