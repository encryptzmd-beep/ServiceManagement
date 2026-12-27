# Page 40: Godown Transfer

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-godown-transfer.html`).
Where: Finance › Inventory › Godown Transfer (`/finance/inventory/godown-transfer`; `?open=new` or `?open=<voucher>`, `&back=` returns). No shortcut key.

## Decisions

- One From and one To godown for each transfer, both of the same branch. Saving moves the goods at once (voucher type 20, series GT). Nothing is posted.
- "In transit" and job workers' godowns are not offered (Branch Transfer and Job Work use them).
- Only what is in the From godown on the date is offered; base unit only; one line for each item and batch; one ticked serial number for each piece.
- More than there is: the negative stock setting (Allow, Warn, Block) decides.
- Not on a future date, before the books start, or on or before the books lock.
- Edit keeps the number; Cancel needs a reason and puts the goods back. Both are refused when a moved serial number has left the To godown.
- Cost: both movements of a line are worth the goods at their cost after the day's inward (Average, or the oldest layers for FIFO). A transfer never changes the cost of anything else. On a day the order is inward, transfers, outward, sales returns, physical stock.
- Reports: for the whole branch a transfer is neither inward nor outward; with a godown chosen it is, and the ledger names the other godown.
- Cost and value only with Finance Stock Value. The printed slip never has a cost.

## Tables and procedures (ProjectDB 105, MainDB 127)

- New: `fin.GodownTransfer`, `fin.GodownTransferLine`, `fin.GodownTransferSerial`; `fin.sp_GodownTransfer_Stock / _Save / _Get / _List / _Cancel`.
- Again: `fin.sp_StockSummary` (what only moved between godowns), `fin.sp_StockItemLedger` (transfers, order of the day).
- MainDB 127: menu right Finance Godown Transfer.
- API `api/finance/godown-transfers` (list, `/new`, `/stock`, `/{id}`, `/{id}/history`, save, `/{id}/cancel`).

## Tests

- `EncryptzTests/GodownTransferTests.cs` (costing, summary, rules, rights, scripts; end to end on LocalDB), `finance-godown-transfer-component.spec.ts` (rules and page), the Stock Summary spec (a transfer opens from the ledger).
