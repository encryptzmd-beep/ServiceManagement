# Page 29: Purchase Order (F3.7)

Approved: 2026-12-23 ("yes" on the analysis and the mock `docs/mockups/finance-purchase-order.html`).
Where: Finance › Vouchers › Purchase Order (`/finance/vouchers/purchase-order`). Voucher type 10.
Cycle: Purchase Order → Goods Received (GRV, type 12) → Purchase bill (type 2) → Purchase Return. Every step can be made on its own; a bill can be entered without an order.

## Features

- An order to a supplier: series and number, date, branch, supplier (customer or supplier ledger), due by, deliver to (godown, default of the branch), supplier quote ref, payment terms (days), raised by.
- Lines: item, qty, unit (base or an item unit), rate (item's purchase rate in that unit), discount %, GST estimate (GST engine, inward side), amount, own due date. No stock and no money move.
- Totals: gross, discount, taxable, GST (estimate), order value; a note when the value needs approval.
- Approval (fin.ApprovalRule, voucher type 10, branch or all): the rule with the highest minimum at or below the value. Status 2 Waiting; Approve (Alt+O) or Send back with a reason by the approver role or the tenant admin. A change keeps the approval when the value does not rise, no rate goes up and no line is added.
- States: 1 Open, 2 Waiting for approval, 3 Cancelled, 4 Closed (short-closed), 5 Received, 6 Partly received (fin.fn_OrderState).
- Received = the sum of later lines that point at the order line (fin.VoucherItem.SourceItemId) on vouchers not cancelled, in the order line's unit (fin.fn_OrderLineReceived).
- A received line keeps its item and unit, cannot be removed and cannot go below what came.
- Short-close with a reason: ClosedQty = pending; the order is Closed and read only. Cancel with a reason only while nothing is received.
- List: chips Open (with counts), Waiting approval, Overdue (pending line past due, days late in red), Closed, All; period; Find (number, supplier, item, quote ref); Excel; Print; phone cards.
- History: created / changed (fields and lines old → new), approved, sent back, short-closed, cancelled.
- Print in the tenant letterhead; a waiting order prints "WAITING FOR APPROVAL".

## Tables and procedures (ProjectDB 94)

- fin.Voucher, new columns (nullable): PartyLedgerId, PartyRefNo, PartyRefDate, DueDate, GodownId, CreditDays, ApprovalRoleId, ApprovedBy, ApprovedAt, SentBackReason, ClosedBy, ClosedAt, ClosedReason.
- New fin.VoucherItem: the item lines of item vouchers (also used by GRV, bill and return).
- fin.fn_OrderLineReceived, fin.fn_OrderState, fin.sp_Order_Save, fin.sp_Order_Get (@UserId: CanApprove), fin.sp_Order_List, fin.sp_Order_Approve, fin.sp_Order_ShortClose, fin.sp_Order_PendingLines (for GRV and the bill).
- Cancel uses fin.sp_Voucher_Cancel; history fin.sp_Voucher_History. Safe to re-run.

## API / C#

- `OrderRules` (Prepare, LineTaxable, ApplyGst, ItemsJson, Reason), `FinanceOrderService`, `FinanceOrdersController` at `api/finance/orders/purchase` (new, list, get, save, approve, send-back, short-close, cancel, history, pending).
- Right: Finance Purchase Order (MainDB 115). Approve and send back need View and the approver role (or the tenant admin).

## Not in this page (waits for GRV / bill)

- Items below reorder level: done from Stock Analysis › Reorder (page 47), which opens a filled-in order.
- The "last 3 purchases" card and the warning when a rate is above the last purchase.
- Receive (Alt+G) from the list: opens a GRV with the pending lines.
- Tally's Alt+F4 key is not used: in a browser it closes the window. New is Alt+N.

## Tests

- Backend: `PurchaseOrderTests` (rules, scripts, LocalDB journey: refusals, numbering, approval by role, send back, keep / lose approval on change, partly received, received floor, short-close, closed read only, list counts, history).
- UI: `finance-order-component.spec.ts` (rules, list, rights, approve, new order with default godown and purchase rate, refusal).
