# Page 31: Purchase, the supplier's bill (F3.9)

Approved: 2026-12-23 ("yes" on the mock `docs/mockups/finance-purchase.html`).
Where: Finance › Vouchers › Purchase (`/finance/vouchers/purchase`). Voucher type 2 (Purchase series; dev numbers PI/0001).
Cycle: Purchase Order → GRV → Purchase → Purchase Return. A bill can be typed directly, picked from goods received not billed, or from open order lines.

## Features

- Header: series and number, date (not in the future, not before the books), branch, purchase ledger (blank = system Purchase; any active expense ledger), supplier (supplier ledger), supplier bill no and bill date (required, bill date ≤ voucher date), place of supply (blank = the supplier's state), due date (blank = bill date + credit days), reverse charge, reference, godown for all lines.
- Lines: item (goods and services), godown, qty, free qty (goods only; into stock at no charge), unit, rate, disc %, taxable (with the charge share), GST rate, amount. The GST engine works out the tax as you type (POST compute, debounced).
- Alt+O: what is not billed for the supplier (fin.sp_Purchase_OpenLines): GRV lines first (ticked), then open lines of approved orders. A GRN line keeps the GRV's godown, unit, batch and serial numbers (its stock came in on the GRV); a PO line brings stock in now.
- Make bill (Alt+B) on a GRV: a new bill with the supplier and every line of that GRV not billed (`?open=new&party=&grv=`).
- Charges (Alt+H): expense ledger + amount + added to the cost. Shared over the item lines by value (last line takes the rounding); they take the GST of the lines.
- Totals: gross, discount, charges, taxable, CGST / SGST or IGST, cess, reverse-charge GST, round off, bill amount. Supplier's bill total: typed to check, "differs by" shown and given as a warning after the save.
- Alt+V: what it posts. Side cards: supplier balance and what is not billed, the item's stock now / after saving (or "came in on GRN/…"), GST by HSN with the engine's warnings.
- Refusals: bill no / date missing, bill date after the voucher date, over the open GRV / order quantity, another supplier's or a cancelled source, serial count, batch, a settled bill made smaller or given another supplier, cancel while settled.
- Duplicate bill number of the same supplier: asks (DialogService); Yes saves with ConfirmDuplicate; the bill-wise reference becomes "billno · PI/xxxx".
- Cancel with a reason: postings, the bill to pay and the stock the bill brought in go out; GRVs are revalued back. List: period, Show cancelled, Find, Excel, Print; phone cards. History; print in the tenant letterhead.

## Tables and procedures (ProjectDB 96, MainDB 117)

- fin.Voucher.ItemLedgerId; fin.VoucherItem.ChargeShare, StockValue; new table fin.VoucherCharge.
- fin.sp_Purchase_Save / _Get / _List / _OpenLines / _Cancel / _Context, fin.sp_Grv_Revalue (GRV moves take the bill's value), fin.sp_Grv_Bills.
- Posting: Dr items ledger (taxable − charge share + GST not claimable), Dr each charge ledger, Dr input GST, Cr GST RCM Payable (created on first use), Dr/Cr Round Off, Cr supplier. Bill-wise New ref = supplier bill number, due date.

## API / C#

- `PurchaseRules`, `FinancePurchaseService`, `FinancePurchaseController` at `api/finance/purchase` (new, list, get, history, open-lines, compute, save, cancel).
- Menu (MainDB 117): `/finance/vouchers/purchase`, Finance Purchase; FinanceMe.Purchase. The finance shell lets the page own Alt+V (and the GRV page Alt+B).

## Deviations from the mock

- Alt+C new item and Alt+L line note are not on the line yet.
- "Last purchase" and "bills to pay" rows on the side cards are left out; the supplier card shows the balance and what is not billed.
- Warranty from the supplier in the serial card is left out.
- The GST engine's warnings (e.g. a rate not verified) show in the GST by HSN card, not as top bars, so the form does not move while typing.
