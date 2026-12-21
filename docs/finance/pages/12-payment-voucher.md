# Page 12: Payment voucher (with bill-wise allocation)

TODO: F2.3 Payment (F5). TDS on a payment line is **not** in this page: it comes after the TDS sections master (F1.12), decided 2026-12-21.
Mock: `docs/mockups/finance-payment.html`.
Where: Finance › Vouchers › **Payment** (`/finance/vouchers/payment`, key F5 anywhere in Finance).

Payment records money that goes out: a supplier's bill is paid, an advance is given, an expense is paid in cash, a customer is refunded. It is the mirror of Receipt (page 11) on the same screen and engine; only what differs is written here.

## Features

### Same as Receipt
Toolbar, header (series, number given on save, date F2, branch, reference), narration with the last ones, edit with the conflict check, cancel with a reason, History, side balance panel, list (period chips, Find by number / party / bill no / cheque / UTR, Show cancelled, Excel, Print), print in the tenant letterhead, 390px cards, Alt+C new ledger, line narration (Alt+L), project per line, the bill-wise panel (Enter after a party's amount, Alt+B; Against ref / New ref / Advance / On account; Enter puts the rest on account; Esc closes), settled references protected on edit and cancel, settled opening bills protected in Opening Balances.

### Different on Payment
- **Paid from** (header, required): one cash or bank ledger, credited with the total. The last one used on this branch is offered first (remembered apart from Receipt's).
- **Instrument** when Paid from is a bank: Mode (Cheque, NEFT, RTGS, IMPS, UPI, Other), cheque no / UTR, date. No "Drawn on" (it is the tenant's own bank).
- **Lines = Paid to** (debit side only): any ledger except cash and bank (those go on Contra). Usual: a supplier or contractor, an expense (Rent, Bank Charges), a refund to a customer, a loan repaid.
- **Bill-wise panel** lists the party's open **Cr** references at this branch: Cr opening bills (suppliers' bills from Opening Balances) and Cr New refs / Advances of earlier vouchers (for example a customer's advance ADV/RV/0002 being refunded). Dr references (bills the party owes the tenant, advances already paid) are not offered.
- **Advance** without a number is called ADV/PV/0004 after the voucher.
- **Side panel**: the party's balance, overdue and oldest overdue bill; the Paid from ledger before and after.
- **Print:** "Paid to … the sum of … from … by …", the bills settled, amount in words, and signature lines (Prepared by, Approved by, Receiver's signature).
- Messages: "Choose where the money is paid from: a cash or bank ledger.", "Main Cash is a cash ledger. Use Contra to move money between cash and bank.", "Line 1: a payment line is money paid (Dr)."

### Rights (Settings › Roles › Finance Payment)
View, Create, Edit, and Delete as the Cancel right. The owner always has all four.

### Not in this page
TDS deduction on a line (after the TDS masters), payment against Purchase invoices (M3, rest of F2.3b), cheque printing and cheque book ranges (banking), payment approval workflow, bulk / batch payments.

## Table design (ProjectDB 75, additive, safe to re-run)

No new table or column: Payment uses fin.Voucher, fin.VoucherLedgerEntry and fin.BillAllocation of pages 9–11. The Paid from line is stored as line 1 (Cr) with its instrument; the Paid to lines follow (Dr).

- Procedures redefined (script 74 not edited):
  - `fin.fn_VoucherLineLabel`: on a Payment line 1 is "Paid from" and later lines "Line n-1".
  - `fin.sp_Voucher_Save`: Payment rules (line 1 cash / bank Cr; others Dr and not cash / bank); DrawnOn kept only on a Receipt; an Advance without a number becomes ADV/PV/…. Allocation checks are the same and already work by side (a Dr line settles Cr references).
  - `fin.sp_Voucher_Get` and `fin.sp_Voucher_List` unchanged (they already return the instrument and allocations for any type).
- MainDB 98: menu Finance › Vouchers › Payment (`/finance/vouchers/payment`, icon `call_made`) with View, Create, Edit, Delete (= Cancel), like Receipt.

## API
- `api/finance/vouchers/payment` (new, list, get, history, save, cancel) and `vouchers/payment/open-bills/{ledgerId}?exclude=` (side Cr), with the Finance Payment rights. Same DTOs as Receipt.
- `GET api/finance/me` gains `payment` rights.

## Tests
- Payment Federal Bank → Kerala Electricals Supply 25,000 by NEFT: KES/2025/1184 18,500 + KES/2025/1185 6,500; posting Dr party / Cr bank; 1185 pending 25,000.
- Bank Charges line with no bills; total 25,005.90.
- A Dr opening bill (customer's invoice) is not offered and is refused if sent; over-allocation refused.
- Advance ADV/PV/0001 to a contractor; a Journal settling it; cancel of the payment then refused.
- Refund: a payment Dr against a customer's Cr advance ADV/RV/0002.
- Paid from not cash / bank refused; cash / bank on a line refused; a Cr line refused.
- Receipt, Journal and Contra unchanged (existing tests); Payment rights.
