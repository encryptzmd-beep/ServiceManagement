# Page 41: Stock Journal

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-stock-journal.html`, without BOM).
Where: Finance › Inventory › Stock Journal (`/finance/inventory/stock-journal`; `?open=new` or `?open=<voucher>`, `&back=` returns). Alt+F7 opens a new one.

## Decisions

- Two sides: **Used** goes out of one godown, **Made** comes into one godown of the same branch (voucher type 13, series SJ). Saving changes the stock at once. Nothing is posted.
- Cost of what is made = used goods at their cost + extra costs. A typed "Cost each" (by-product, scrap) is taken off first; the rest is shared by quantity. The paise always add up.
- Used only: what for is chosen (Own use, Wastage, Free sample, Other). For the first three the page says that the GST credit may have to be reversed.
- Made only: the cost is typed, or extra costs are given.
- The same item cannot be on both sides. "In transit" and job workers' godowns are not offered.
- Only what is in the godown on the date is offered on the used side; base unit only; one serial number for each piece, new ones on the made side.
- More than there is: the negative stock setting (Allow, Warn, Block) decides.
- Not on a future date, before the books start, or on or before the books lock.
- Edit keeps the number; Cancel needs a reason. Both are refused when a made serial number has left.
- When the cost of a used item changes later (a purchase corrected), the made item is costed again, and what is made from it too. Journals that feed each other in a circle are worked out a limited number of times.
- On a day the order is inward, stock journal, godown transfer, outward, sales return, physical stock.
- Costs only with Finance Stock Value. Someone without it can save; typed costs and extra costs already there stay. The printed slip never has a cost.
- BOM is a page of its own, later; "Fill from BOM" is added here then.

## Tables and procedures (ProjectDB 106, MainDB 128)

- New: `fin.StockJournal`, `fin.StockJournalLine`, `fin.StockJournalSerial`, `fin.StockJournalExtra`; `fin.fn_StockJournalPurpose`, `fin.fn_StockJournalMade`, `fin.fn_StockJournalInValue`; `fin.sp_StockJournal_Items / _Save / _Get / _List / _Cancel`.
- Again: `fin.sp_StockCost_Load`, `fin.sp_StockCost_Apply` (made goods follow the used ones), `fin.sp_StockItemLedger` (made / used, order of the day).
- MainDB 128: menu right Finance Stock Journal.
- API `api/finance/stock-journals` (list, `/new`, `/stock`, `/items`, `/{id}`, `/{id}/history`, save, `/{id}/cancel`).

## Tests

- `EncryptzTests/StockJournalTests.cs` (rules, rights, scripts; end to end on LocalDB: cost chain, purchase corrected later, circle, refusals, cancel), `finance-stock-journal-component.spec.ts` (rules and page), the menu spec (Alt+F7).
