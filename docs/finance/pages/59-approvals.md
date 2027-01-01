# Page 59: Approvals

Approved: 2027-01-01 ("ok, mock approved, go" on `docs/mockups/finance-approvals.html`).
Where: Finance › Audit › Approvals (`/finance/audit/approvals`).

## Decisions

- Types: Purchase Order, Purchase, Payment, Journal. No sales types: a customer does not wait.
- A Payment, Purchase or Journal at or above the amount of a rule is not saved in the books. It has no number, posting or stock until it is approved, so the series gets no hole. A Purchase Order keeps its number (it posts nothing).
- Every check of the save runs while the person is at the screen: the voucher is saved in a transaction that is taken back, and what was typed is kept in `fin.ApprovalRequest`. Approving saves it again the same way, in one transaction with the decision. When the books refuse it then (locked, bill paid meanwhile, voucher cancelled), it keeps waiting and the approver sees why.
- A change of a posted voucher: the larger of the old and the new amount counts, so a big voucher cannot be made small without approval. The books keep the old one until then. Only one change of a voucher waits at a time.
- The rule with the highest amount reached decides; with the same amount, the branch's before all branches.
- Who: the approver role of the voucher and the tenant admin see and decide it, in the branches they may open. The others see only what they entered. An approver may approve their own. No right of its own in Users & Roles.
- Only the person who entered it corrects it; they or the tenant admin withdraw it.
- The voucher in the books is entered by the person who typed it; the approval is a version of its own in the Audit Trail.
- A warning on the Payment page when a payment to the same supplier waits already; a purchase with a bill number that waits already asks before it is saved.
- Bounced cheques (Cheque Register) need no approval. Undoing a duplicate or recurring run withdraws its waiting copies.
- Cancelling a voucher needs no approval.
- On a phone or tablet Approve and Send back stand only on the opened voucher, never on the list.
- With the switch off, what waits already can still be approved or sent back.

## Data (ProjectDB 137)

- Table `fin.ApprovalRequest`; function `fin.fn_Approvals`; procedures `fin.sp_Approval_*`. `fin.sp_Order_Save` is patched in place: the rules count only while Approvals is on. `fin.sp_Series_List` too: a tenant database keeps its roles with CompanyId 0, so the list of roles (who approves, who may use a number series) was empty.
- The main database stays out of the transaction of a save (`MainDbHelper`, Enlist = false): a purchase reads the standard HSN rates there.
- API `api/finance/approvals` (list, count, waiting, one, approve, send-back, withdraw). `ApprovalRules`, `ApprovalGate`, `FinanceApprovalService`.

## Tests

- `EncryptzTests/ApprovalTests.cs` (rules, and the whole way on LocalDB with two people approving at once), `finance-approvals-component.spec.ts`, and the voucher, purchase and shell specs.
