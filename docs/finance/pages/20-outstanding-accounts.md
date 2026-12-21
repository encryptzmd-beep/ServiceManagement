# Page 20: Outstanding, Accounts and Registers (F5.4)

Finance › Reports › Outstanding (`/finance/reports/outstanding`), Accounts (`/finance/reports/accounts`, Ctrl+R) and Registers (`/finance/reports/registers`). Mock: `docs/mockups/finance-outstanding-accounts.html`.

## Outstanding

What each party owes the branch (Receivables) and what the branch owes each party (Payables), as on a date, aged (Tally's Bills Receivable / Bills Payable).

- **Side**: a party with a debit balance is receivable, a credit balance payable. Pending always equals the ledger balance.
- **As on** (default today): only vouchers dated on or before it count, also for what settled a bill (an old date shows what was pending then). Cancelled vouchers never count.
- **Ageing by** Due date (default: Not due, 1–30, 31–60, 61–90, Over 90 past the due date) or Bill date (0–30 … from the bill date). Due date = the bill's own, else bill date + the party's credit days. "Overdue" always uses the due date.
- **Bill-wise party**: its open bills (opening bills and new references / advances of saved vouchers) on the side of the balance are aged; refs on the other side (advances) are minus lines; the rest is On account.
- **Party that is not bill-wise**: its newest entries on the balance side are taken until the balance is covered (first in, first out); the opening balance counts from the books start.
- **Group**: every party group (ledger kind Party) or one group with its sub-groups. **Overdue only** (Ctrl+O).
- Drill: party → its bills (Enter) → the voucher (Enter; Esc back). Alt+F5 bill-wise list. In a party's bills F6 Receipt / F5 Payment with the party filled. Ctrl+L Ledger report.
- Print (Alt+P) what is on screen; **Ctrl+P party statement** in the letterhead; Excel.

## Accounts

Tiles (Tally's Account Books): Group Summary (G), Group Vouchers (V), Ledger (L), Cash / Bank book (C), Daybook (D), Trial Balance (T); statements Balance Sheet (B), Profit & Loss (P), Outstanding (O). A tile is shown only with View on its page.

- **Group Summary**: the Trial Balance opened group by group, with a group picker; opening and period columns on; Alt+F1 Group Vouchers of the group.
- **Group Vouchers**: every entry of the ledgers of a group (and sub-groups) in a period, oldest first, with the other side and the group's running balance; Enter → voucher → Esc back; F4–F7 new voucher; print, Excel; 500 rows at a time.

## Registers

All vouchers, Receipt, Payment, Journal and Contra register: each opens the Voucher Register on that type. Sales and Purchase registers are Soon.

## Tables and procedures

- ProjectDB 83: `fin.sp_Report_Outstanding(@CompanyId, @LocationId, @AsOn, @GroupId)` (head; parties with balance; open refs with settled and pending as on; entries of the parties that are not bill-wise) and `fin.sp_Report_GroupVouchers(@CompanyId, @LocationId, @GroupId, @From, @To, @Skip, @Take)` (head with opening and totals; rows with running balance). No new table.
- MainDB 106 (Finance Outstanding menu), 107 (Finance Accounts menu).
- API: `GET api/finance/reports/outstanding`, `group-summary` (the trial balance on the Accounts right), `group-vouchers`.

## Built differently

- One ProjectDB script (83) holds both procedures, not two.
- Registers has no menu row of its own: it uses the Voucher Register right (and each type's View).
- Group Summary is the Trial Balance page in a "group summary" mode (same drill), served by its own endpoint on the Accounts right; no new procedure.
- The party statement is printed only; e-mail comes later.
- The ageing is done in the API (C#), not in SQL: the procedure returns the open refs and entries; the API ages them by the basis asked.

## Tests

- Backend: ageing columns, due date, bill-wise with advance and on account, FIFO for a party that is not bill-wise, zero-balance parties left out, refusals, rights; LocalDB: script 83 twice, as on before a receipt shows the bills in full, every party adds up to its balance, another tenant gets nothing, group vouchers' running balance ends at opening + debit − credit, paging.
- UI: outstanding rules and page (tabs, bill-wise, overdue only, drill and back, F6 receipt for the party, Ctrl+L, Ctrl+P statement, rights), hub (letters, rights, registers), group vouchers (drill, F6, no group), Group Summary mode (endpoint, Alt+F1).
