# Page 30: Goods Received, GRV (F3.8)

Approved: 2026-12-23 ("ok" on the analysis and the mock `docs/mockups/finance-goods-received.html`).
Where: Finance › Vouchers › Goods Received (`/finance/vouchers/goods-received`). Voucher type 12 (Receipt Note series; dev numbers GRN/0001).
Cycle: Purchase Order → GRV → Purchase bill → Purchase Return. A GRV can be made without an order; a bill can be made without a GRV.

## Features

- Header: series and number, date (not in the future), branch, supplier (customer or supplier ledger), supplier challan / DC no and date, receive into (godown, required; a line may have its own), vehicle / LR no, received by (the creator).
- Lines: item (goods only), order (when picked), pending on the order line, received, unit (the order's unit for picked lines), godown, rate (order rate, or the item's purchase rate), value = qty × rate less the order's discount. No tax, nothing posted.
- Alt+O: the open lines of the supplier's approved orders (fin.sp_Order_PendingLines); opens by itself when the supplier is chosen. Received starts as the pending quantity. Orders waiting for approval are not listed.
- Receive goods (Alt+G) on an approved order with something pending: a new GRV with the supplier and all pending lines of that order.
- Batch items: batch (and expiry) on the line. Serial items: one serial number per base unit, typed or scanned in the serial card (Alt+S).
- Side cards: supplier's open orders and pending quantity; the item's stock now, after this GRV, and still pending on its order.
- Refusals: more than pending (the extra goes on a line without the order), another supplier's order, an order waiting / closed / cancelled, goods before the order date, a future date, serial count, serial already in stock (stock engine), batch missing, a billed or cancelled GRV changed.
- Warning only: the same challan of the supplier on another GRV; negative stock under Warn.
- States: 1 Not billed, 6 Partly billed, 5 Billed (bill lines whose SourceItemId is a GRV line), 3 Cancelled (fin.fn_GrvState).
- Cancel with a reason: the stock goes out again in the same transaction (refused by the stock engine when that makes stock negative under Block). A billed GRV cannot be changed or cancelled.
- List: chips Not billed (count), Billed, All; period; Show cancelled; Find (number, supplier, challan, vehicle, item, serial number); Excel; Print; phone cards.
- History: created / changed (fields and lines old → new), cancelled with the reason. Print in the tenant letterhead with batches and serial numbers.

## Tables and procedures (ProjectDB 95)

- fin.VoucherItem new nullable columns BatchNo, ExpiryDate. Serial numbers are read from the GRV's stock moves (fin.StockMove SourceKind 1, SourceLine = LineNum, fin.StockMoveSerial).
- fin.fn_GrvState, fin.sp_Grv_Save (lines, pending checks, numbering, then fin.sp_Stock_Write in the same transaction; answers Warnings), fin.sp_Grv_Get (header, lines with Pending and Billed, serials), fin.sp_Grv_List, fin.sp_Grv_Cancel.
- A change writes all lines again (allowed only while nothing is billed) and rewrites the stock moves. Safe to re-run.

## API / C#

- `GrvRules` (Prepare, ItemsJson, Warnings), `FinanceGrvService`, `FinanceGrvController` at `api/finance/orders/receipt-note` (new, list, get, save, cancel, history, order-lines). A stock refusal (51010) and the books lock (51000) come back as messages.
- Menu (MainDB 116): `/finance/vouchers/goods-received`, Finance Goods Received; FinanceMe.GoodsReceived.

## Deviations from the mock

- "Make bill (Alt+B)" came with the Purchase page (31-purchase.md), with the bills named in the Billed bar.
- An order waiting for approval is not shown greyed in the Alt+O list; it is left out, with a note.
- "Goods received, not billed" on the supplier card is left out until the bill exists.
- On a phone, editing keeps the lines table (scrolls sideways) like the Purchase Order page; saved lines show as cards.
