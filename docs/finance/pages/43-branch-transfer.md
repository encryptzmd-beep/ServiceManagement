# Page 43: Branch Transfer

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-branch-transfer.html`).
Where: Finance › Inventory › Branch Transfer (`/finance/inventory/branch-transfer`; `?open=new` or `?open=<voucher>` of the transfer or of a receipt, `?side=coming`, `&back=` returns).

## Decisions

- One page for both sides: "Sent by <branch>" and "Coming to <branch>". A transfer is seen by its two branches only.
- The goods leave the stock on **Send goods** (voucher type 15, BTO) and enter the other branch's stock when it receives them (type 16, BTI). In between they are in no branch's stock: they are worked out from the transfer, not booked in the In transit godown.
- The GSTIN of the two branches decides: the same → delivery challan, no GST; another → tax invoice, CGST + SGST in the same state, IGST in another. A branch without GSTIN in the same state counts as the same registration; in another state it is refused. The GSTINs are kept with the transfer.
- The value starts at the cost of the day and can be changed with Finance Stock Value. The receiving branch takes the goods into its stock at that value.
- Short goods: **Not sent** (the sender takes them back; credit note when tax was charged), **Lost or damaged on the way** (a loss of the receiving branch, tax included), **Still on the way** (received later, with another number). More than was sent cannot be received.
- Edit and Cancel of a transfer only while nothing is received. A receipt or a take-back is cancelled with a reason in the branch it belongs to, the last one first. A serial number that has left stops the cancel.
- Ledgers, made the first time they are needed: Branch Transfer Out (Sales Accounts), Branch Transfer In (Purchase Accounts), Stock Lost in Transit (Indirect Expenses), and one account for each other branch (Branch / Divisions). When all is received the two branch accounts are equal and opposite.
- Input tax is taken when the goods are received, not when they are sent. The round off goes with the receipt that leaves nothing on the way.
- The challan and the invoice print the value for everyone who can open the page; on the screen it needs Finance Stock Value.
- Number series are per branch, so two branches can both have BTO/0001. Branches that share a GSTIN and issue tax invoices should have their own prefix (Finance Settings › Numbering).
- Not in the Sales and Purchase Registers. The GST is stored for GSTR-1 and GSTR-3B.

## Tables and procedures (ProjectDB 108, MainDB 130)

- New: `fin.BranchTransfer`, `fin.BranchTransferLine`, `fin.BranchTransferSerial`, `fin.BranchTransferReceipt`, `fin.BranchTransferReceiptLine`, `fin.BranchTransferReceiptSerial`; `fin.fn_BranchTransferState`; `fin.sp_BranchTransfer_Ledgers / _NewNo / _Post / _Branches / _Save / _Receive (Kind 2 takes back) / _Cancel / _Get / _List / _OnTheWay`.
- Again: `fin.sp_StockItemLedger` (names the other branch).
- MainDB 130: menu right Finance Branch Transfer (Create also receives and takes back; Delete cancels).
- API `api/finance/branch-transfers` (list, `/new`, `/new-receipt`, `/stock`, `/preview`, `/{id}`, `/{id}/print`, `/{id}/history`, save, `/{id}/receive`, `/{id}/take-back`, `/{id}/cancel`).
- Stock Summary: a line "On the way from other branches", in no total.
- Daybook, Ledger, Group Vouchers and Outstanding open the page of sales, purchase and stock vouchers too (they said "no View" before).

## Tests

- `EncryptzTests/BranchTransferTests.cs` (rules, rights, scripts; on LocalDB: send, receive, short, take back, cancel, refusals, ledgers, tenant), `finance-branch-transfer-component.spec.ts`, the Stock Summary line in `finance-stock-summary-component.spec.ts`.
