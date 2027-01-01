# Page 57: Cheque Register

Approved: 2026-12-31 ("go" on `docs/mockups/finance-cheque-register.html`).
Where: Finance › Banking › Cheque Register (`/finance/banking/cheques`).

## Decisions

- The cheques are read from the vouchers (mode Cheque); there is no list of its own to keep.
- The period is the voucher date, newest first. Cleared comes from Bank Reconciliation (page 56).
- A bounce enters the opposite voucher on the day the cheque came back: Receipt → Payment, Payment → Receipt, Contra and Journal → the same type. The voucher of the cheque is never changed, so a filed or printed receipt stays true.
- A settled bill comes back as a New ref `INV/0412/B1` (next time B2) with the old due date, so ageing is right. The invoice itself stays settled. An own reference or advance of the cheque is closed; what later vouchers used of it is owed again. On account stays on account.
- Undo = cancel of the opposite voucher, from here or from its own page. Refused while a later voucher settles what came back.
- While bounced, neither voucher can be changed (trigger, so it holds for every way of saving).
- Only a cheque that is alone on its side of the voucher; otherwise "Enter the return of this cheque as a Journal".
- Bank charges are not asked here: they are a line of the statement (Bank Reconciliation).
- A post-dated cheque posts on the voucher date, as before.
- Rights: View; Create = Bounced; Delete = Undo. Also Create / Cancel on the page of the opposite voucher. Only branches the person may open.

## Data (ProjectDB 132, MainDB 144)

- Tables `fin.ChequeBounce`, `fin.ChequeBounceBill`; procedures `fin.sp_Cheque_Register`, `fin.sp_Cheque_BouncePlan`, `fin.sp_Cheque_BounceLink`; trigger `fin.trg_Voucher_Bounce`.
- `fin.sp_Voucher_Save` is changed in place (one more parameter, `@BounceOf`). **A later script that replaces `fin.sp_Voucher_Save` must keep it** (three places). `fin.sp_ProjectStatement`: "still owed" counts what came back.
- API `api/finance/cheques` (list, `bounce` plan and save, `undo`). Rules in `ChequeRules` and `cheque-rules.ts`.

## Not done

- Cheque printing, cheque books, holding a post-dated cheque out of the books until its date.

## Tests

- `EncryptzTests/ChequeTests.cs` (rules, and the whole way on LocalDB), `finance-cheque-register-component.spec.ts`.
