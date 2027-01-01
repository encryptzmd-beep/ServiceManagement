# Page 10: Contra voucher

TODO: F2.5 Contra (F4).
Mock: `docs/mockups/finance-contra.html`.
Where: Finance › Vouchers › **Contra** (`/finance/vouchers/contra`, key F4 anywhere in Finance).

Contra moves money between cash and bank accounts of the tenant: cash deposited in a bank, cash withdrawn from a bank, a transfer from one bank account to another, cash moved between cash ledgers. It uses the voucher shell and engine built with Journal (page 9); only what differs is written here.

## Features

### Same as Journal
Toolbar, header (series, number given on save, date F2, branch, reference), Dr / Cr lines, the offered difference line, line narration (Alt+L), voucher narration with the last ones offered, Dr = Cr check, edit with the conflict check, cancel with a reason (number kept), History, side balance panel, list (period chips, Find, Show cancelled, Excel, Print), print in the tenant letterhead, 390px cards, Alt+C to create a ledger.

### Different on Contra
- **Ledgers offered:** only cash and bank ledgers (groups Cash-in-Hand, Bank Accounts, Bank OD A/c and their sub-groups). The server refuses any other ledger: "Contra takes only cash and bank ledgers. Use Journal, Payment or Receipt for Rent Expense."
- **Alt+C** on Contra opens the ledger form in **Bank Accounts** (a new bank account is the usual case).
- **Instrument on a bank line** (optional): **Type** Cheque, NEFT, RTGS, IMPS, UPI or Other; **Number** (cheque number or UTR, up to 30 characters); **Date** (cheque date; starts as the voucher date). A cash line has none (dash). Shown under the ledger, printed, and found by Find.
- **Typical entries** (two lines; the second line is offered with the difference):
  - Cash deposited: Dr Federal Bank, Cr Cash, instrument Other / "Deposit slip 4471".
  - Cash withdrawn: Dr Cash, Cr Federal Bank, instrument Cheque 000231 (self).
  - Bank transfer: Dr SBI Current, Cr Federal Bank, instrument NEFT / UTR.
- No project / cost centre column unless a cash or bank ledger is tracked by one (rare; same rule as Journal).
- Cheque status (cleared, bounced) and the clear date come with Bank reconciliation (F5.11); the cheque register with F5.12.

### Rights (Settings › Roles › Finance Contra)
View, Create, Edit, and the fourth tick (Delete) as the Cancel right. The owner always has all four.

## Table design (ProjectDB 73, additive, safe to re-run)

- `fin.VoucherLedgerEntry`: three new columns, NULL for every existing line.
  - `InstrumentType TINYINT NULL` (1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other)
  - `InstrumentNo NVARCHAR(30) NULL`
  - `InstrumentDate DATE NULL`
  - Index (CompanyId, InstrumentNo) filtered on InstrumentNo IS NOT NULL, for Find and the later cheque register.
- Procedures redefined (the ones in script 72 are not edited):
  - `fin.sp_Voucher_Save`: takes the instrument per line; refuses an instrument on a ledger that is not a bank ledger; on a Contra (type 6) refuses any ledger that is not cash or bank. The audit snapshot includes the instrument, so History shows its changes.
  - `fin.sp_Voucher_Get`: returns the instrument columns.
  - `fin.sp_Voucher_List`: Find also matches the instrument number.
- MainDB 96: the Contra menu item (`/finance/vouchers/contra`) with View, Create, Edit and Delete (= Cancel), like Journal.

## API
No new endpoints: the voucher endpoints of page 9 with `type=6`. `VoucherLineDto` gains `instrumentType`, `instrumentNo`, `instrumentDate`. The Contra right is checked for type 6.

## Tests
- Contra with Cash and Federal Bank saves as CV/0001; Dr = Cr still checked.
- A non cash / bank ledger on a Contra is refused (also when sent straight to the API).
- An instrument on a cash line is refused; on a bank line it is saved, returned, printed and found by Find.
- Editing the cheque number shows in History.
- Journal still saves without instruments (no change for existing vouchers).
- Rights: without View on Finance Contra the menu item is hidden; without Create, New is off; without the fourth tick, Cancel is off.
