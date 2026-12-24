# Page 32: Purchase Return, Debit Note with items (F3.10)

Approved: 2026-12-24 ("approved, go" on the mock `docs/mockups/finance-purchase-return.html`).
Where: Finance › Vouchers › Purchase Return (`/finance/vouchers/purchase-return`). Voucher type 8 (Debit Note series; dev numbers DN/0002).
Cycle: Purchase Order → GRV → Purchase → Purchase Return. The Debit Note page stays accounts-only.

## Decisions (asked one at a time)

- A separate page, not the Debit Note page: item debit notes are listed and opened only here (fin.sp_Voucher_List leaves them out; FinanceVoucherService refuses them with "… is a purchase return: open it on Finance › Vouchers › Purchase Return", and the Debit Note page redirects).
- Lines: from the supplier's bills (Alt+O) and typed lines.
- Bill-wise: automatic against the bill the lines came from, up to its pending, the rest On account; Alt+B chooses the bills by hand.

## Features

- Header: series and number, date, branch, reason (1 Goods returned, 4 Damaged / short, 6 Wrong item, 5 Other; required), supplier, supplier's credit note no and date (optional), place of supply, purchase ledger, reference, reverse charge, godown for typed lines. Place of supply, reverse charge and purchase ledger come from the first bill picked.
- Alt+O: fin.sp_PurchaseReturn_Returnable: bill lines of the supplier at the branch with billed, returned and can return (qty only; free qty is not returnable), newest bill first; find box. The newest bill's lines are ticked.
- A bill line keeps the bill line's unit, factor, rate, discount, GST rate (worked again at that rate if the HSN rate changed: `PurchaseReturnRules.KeepBillRates`), godown and batch; qty ≤ left to return. Its stock goes out at its cost in (StockValue / ((Qty + Free) × Factor)).
- Serial numbers: a bill line ticks from the serials that came on it (its own move or the GRV's) and are still in stock; a typed line types them.
- Typed lines: rate above 0; GST from the HSN on the return date; stock costed later.
- Alt+B: the supplier's open bills (side C, without this return) with Fill; "As the lines (automatic)". Refused: more than a bill's pending, more than the return.
- Totals, supplier's credit note total check, Alt+V postings, side cards: supplier balance (this return Dr, after saving), Taken off, the item's stock now / after saving / goes out at, GST by HSN, history.
- Purchase page: Return goods (Alt+U, `?open=new&party=&bill=`), "Returned on DN/…" bar and Part returned pill; a bill with returns cannot be changed or cancelled (C# check with fin.sp_Purchase_Returns).
- Cancel with a reason: postings, allocations and stock out; the number is kept. List: date, number, supplier, against bill (+ typed), reason, taxable, GST, amount, status; period, Show cancelled, Find, Excel, Print; phone cards.

## Tables and procedures (ProjectDB 97, MainDB 118)

- No new tables or columns. NoteReason 6 (Wrong item) is new.
- fin.sp_PurchaseReturn_Returnable / _Save / _Get / _List / _Cancel, fin.sp_Purchase_Returns, fin.sp_Voucher_List (without item debit notes).
- Posting: Dr supplier; Cr items ledger (taxable + GST not claimable), Cr input GST, Dr GST RCM Payable, Dr/Cr Round Off. Bill-wise: AllocType 1 against the bill's New ref (or an opening bill), AllocType 4 On account.

## API / C#

- `PurchaseReturnRules`, `FinancePurchaseReturnService`, `FinancePurchaseReturnController` at `api/finance/purchase-return` (new, list, get, history, returnable, open-bills, compute, save, cancel).
- Menu (MainDB 118): `/finance/vouchers/purchase-return`, Finance Purchase Return; FinanceMe.PurchaseReturn. The page owns Alt+O, Alt+B, Alt+V; the Purchase page Alt+U.

## Deviations from the mock

- A bill with returns cannot be changed at all (the mock said "edited below what was returned"): simpler and safe; cancel the return first.
- The serial list shows only serial numbers in stock; ones already sold are not listed (the mock showed them greyed).
- The mock's global key Ctrl+F9 stays with the Debit Note page; Purchase Return has no global key.
