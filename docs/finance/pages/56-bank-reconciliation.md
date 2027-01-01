# Page 56: Bank Reconciliation and Statement templates

Approved: 2026-12-31 ("go" on `docs/mockups/finance-bank-reconciliation.html`).
Where: Finance › Banking › Bank Reconciliation (`/finance/banking/reconciliation`, Alt+B); Statement templates (`/finance/banking/templates`).

## Decisions

- An account is of the whole tenant: only for who may open every branch that uses it.
- No voucher is changed. A match keeps the figures of its entries (side, amount, cheque number, which one of equal lines). When they change, or the voucher is cancelled, the match no longer holds; no voucher procedure had to change.
- Sure, matched by itself: same amount and same cheque number, UTR or reference, one that fits on both sides, the bank 15 days before to 200 days after the entry. Perhaps: same amount, 7 days before to 95 days after; a person decides.
- One line of the bank can be several entries, not the other way round. Their sum must be the line.
- A typed date gives way when a line of the statement turns out to be the entry.
- A pair a person took apart is not matched or offered again.
- Imports may overlap: a line that is there is left out; two equal lines of one day are two lines.
- Templates are made by the user from a sample file; there are no ready-made ones, as banks change their files. The file is read in the browser, only its lines are sent.
- A date may be typed 60 days before the entry at most, and not after today. The books lock does not matter here.
- Added beyond the mock: Clear older entries (for the start) and Take back of an import.

## Still open

- Everything was tried with files made for the test: **try a real statement of each bank before live**.
- PDF and old .xls are refused. At most 10 MB and 20,000 lines a file.
- Bounced cheques are entered on the Cheque Register (page 57).

## Data (ProjectDB 131, MainDB 143)

- Tables `fin.BankTemplate`, `BankAccountTemplate`, `BankStatement`, `BankStatementLine`, `BankOldEntry`, `BankMatch`, `BankMatchEntry`; function `fin.fn_BankEntries`; procedures `fin.sp_BankRec_*`, `fin.sp_BankTemplate_*`; `fin.sp_MasterAudit_Search` names the account and the template.
- API `api/finance/bank-reconciliation`. Matching is in `BankRecRules`, reading a file in `bank-statement-rules.ts`.
- The heavy statements have OPTION (RECOMPILE): a plan kept from when the account was small took minutes on a big one.
- Speed on a copy with 40,000 entries not cleared: the page 2.7 s; a file of 20,000 lines is read in 1.5 s, imported and matched in 6 s.
- A new voucher takes `amount`, `side`, `ins`, `insNo` and `narr` from the address, beside `ledger` and `date`.

## Tests

- `EncryptzTests/BankRecTests.cs` (rules, and the whole way on LocalDB), `bank-statement-rules.spec.ts`, `finance-bank-rec-component.spec.ts` (with the templates page), `finance-voucher-component.spec.ts`.
