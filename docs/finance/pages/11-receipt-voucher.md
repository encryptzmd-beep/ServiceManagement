# Page 11: Receipt voucher (with bill-wise allocation)

TODO: F2.2 Receipt (F6), and the first part of F2.3b (allocation against open bills).
Mock: `docs/mockups/finance-receipt.html`.
Where: Finance › Vouchers › **Receipt** (`/finance/vouchers/receipt`, key F6 anywhere in Finance).

Receipt records money that comes in: a customer pays a bill, an advance is received, interest or a refund comes into the bank. It uses the voucher shell and engine of Journal (page 9) and the bank instrument of Contra (page 10); only what differs is written here.

## Features

### Same as Journal / Contra
Toolbar, header (series, number given on save, date F2, branch, reference), narration with the last ones offered, edit with the conflict check, cancel with a reason (number kept), History, side balance panel, list (period chips, Find, Show cancelled, Excel, Print), print in the tenant letterhead, 390px cards, Alt+C to create a ledger, line narration (Alt+L), project per line by Track by.

### Different on Receipt
- **Received in** (header, required): one cash or bank ledger (Cash-in-Hand, Bank Accounts, Bank OD A/c and sub-groups). It is debited with the total. The last one used on this branch is offered first.
- **Instrument** when Received in is a bank: type (Cheque, NEFT, RTGS, IMPS, UPI, Other), number (cheque no / UTR) and date, as on Contra. For a cheque also the **drawn on** bank (free text, up to 40 characters). Cheque status (cleared, bounced) comes with Bank reconciliation.
- **Lines = Received from** (credit side only): any ledger except cash and bank (those go on Contra) and except the Received in ledger. Usual: a customer; also income (Interest Received), a refund, a loan taken. At least one line, at most 100.
- **Total** = the sum of the lines; the voucher always balances (single-entry screen, posted as double entry).
- **Bill-wise allocation** on a party line whose ledger is bill-wise (Ledger form › Bill-wise on):
  - After the amount, **Enter opens the allocation panel** for that line (also Alt+B). It lists the party's **open references at this branch**, oldest due first: opening bills (from Opening Balances) and the New refs / Advances of earlier vouchers, with date, number, due date, overdue days, original and pending amount.
  - Allocation types: **Against ref** (tick a bill; the amount fills with its pending, the last one with what is left), **New ref** (a reference number the user types, e.g. a bill raised outside Finance, with a due date), **Advance** (number given as ADV/RV-0012, editable), **On account** (no reference).
  - Typing an amount larger than the pending of a bill is refused ("INV-0412 has 12,500.00 pending"). The panel total must equal the line amount; whatever is left is offered as **On account** in one key (Enter on the last row).
  - A Dr opening bill is settled by a receipt (Cr); a Cr advance of the party is not offered on a receipt.
  - A party that is not bill-wise posts as On account with no panel.
  - Shown under the line after it closes: "Against INV-0412 12,500.00 · On account 2,500.00".
- **Side panel** for a party line: balance, overdue amount and the oldest overdue bill; for the Received in ledger: balance before and after.
- **Cancel or edit** of a receipt frees its allocations at once: the bills become pending again (edit re-allocates). A New ref or Advance already settled by a later voucher cannot be removed: the edit is refused with the voucher that used it ("ADV/RV-0012 is settled by RV/0031"). Invoices (Sales, M3) come later; the auto cut of allocations when a bill is reduced (rest of F2.3b) comes with them.
- **Print:** "Received with thanks from …", amount in words, mode and instrument, the bills settled.

### Rights (Settings › Roles › Finance Receipt)
View, Create, Edit, and the fourth tick (Delete) as the Cancel right. The owner always has all four.

### Not in this page
Payment (next page, same screen with Paid from / Paid to), TDS on a receipt line (with TDS masters), receipt against Sales invoices (M3), PDC / post-dated cheque register (banking), sending the receipt by SMS / e-mail.

## Table design (ProjectDB 74, additive, safe to re-run)

- `fin.VoucherLedgerEntry`: one new column `DrawnOn NVARCHAR(40) NULL` (bank of the cheque). The Received in line is stored as line 1 (Dr), with the instrument; the Received from lines follow (Cr).
- `fin.BillAllocation` (new): one row per allocation of a party line.
  - AllocationId INT IDENTITY PK, CompanyId, ProjectId, LocationId, VoucherId (FK), EntryId (FK fin.VoucherLedgerEntry), LedgerId (FK), AllocType TINYINT (1 Against ref, 2 New ref, 3 Advance, 4 On account), RefNo NVARCHAR(40) NULL, RefDate DATE, DueDate DATE NULL, OpeningBillId INT NULL (FK fin.OpeningBill; Against an opening bill), AgainstAllocationId INT NULL (FK self; Against a New ref / Advance of an earlier voucher), DrCr CHAR(1), Amount DECIMAL(18,2) > 0, FinProjectId NULL.
  - Checks: Against ref has exactly one of OpeningBillId / AgainstAllocationId; New ref and Advance have a RefNo; On account has none.
  - Index (CompanyId, LedgerId, LocationId) INCLUDE (Amount, DrCr, AllocType) for open bills; index (OpeningBillId) and (AgainstAllocationId) filtered NOT NULL for the pending sums; unique (CompanyId, LedgerId, LocationId, RefNo) for New refs / Advances.
  - Rows of a cancelled voucher are deleted (the audit snapshot keeps them).
- Procedures (new or redefined; scripts 72 / 73 not edited):
  - `fin.sp_Party_OpenBills` (ledger, branch, side, exclude voucher): opening bills + New refs / Advances with pending = original − allocated against it; oldest due first.
  - `fin.sp_Voucher_Save`: Receipt rules (line 1 cash / bank Dr, others Cr and not cash / bank); allocations as a JSON per line; the panel total = line amount; no over-allocation (with UPDLOCK on the referenced bills, so two users cannot settle the same pending twice); an edit refused when a reference it removes is already used. Audit snapshot includes allocations and DrawnOn.
  - `fin.sp_Voucher_Cancel`: refused when a New ref / Advance of the voucher is used by another voucher; otherwise deletes the allocations.
  - `fin.sp_Voucher_Get`: returns allocations per line and DrawnOn.
  - `fin.sp_Voucher_List`: Find also matches a bill number allocated.
- MainDB 97: menu Finance › Vouchers › Receipt (`/finance/vouchers/receipt`) with View, Create, Edit, Delete (= Cancel), like Contra.

## API
- Voucher endpoints of page 9 with `type=3`. `VoucherLineDto` gains `drawnOn` and `allocations[]` (allocType, refNo, refDate, dueDate, openingBillId, againstAllocationId, amount).
- New: `GET api/finance/ledgers/{id}/open-bills?side=D&excludeVoucherId=` (tenant + branch scoped; Receipt or Payment View right).

## Tests
- Receipt Federal Bank ← Ravi Traders 15,000: against opening bill INV-0412 (12,500) + On account 2,500; Posting Dr bank / Cr party; INV-0412 pending 0.
- Over-allocation refused; panel total ≠ line amount refused; Against a bill of another branch or ledger or tenant refused.
- Two users allocating the last pending of the same bill at once: the second is refused.
- Cancel → the bill is pending again; edit amount down → allocations re-saved.
- Advance ADV/RV-0001, then a second receipt cannot settle it (Cr side); used later by a Journal/Payment → cancel of the first refused.
- Cash / bank on a line refused; Received in not cash / bank refused.
- Non bill-wise party: no allocation rows needed, posts on account.
- Journal and Contra unchanged (existing tests).
- Rights: View / Create / Edit / Cancel on Finance Receipt.
