# Page 35: Sales Return, Credit Note with items (F3.14)

Approved: 2026-12-24 ("approved, go" on the mock `docs/mockups/finance-sales-return.html`).
Where: Finance › Vouchers › Sales Return (`/finance/vouchers/sales-return`). Voucher type 7 (Credit Note series; dev numbers CN/0005).
Cycle: Delivery Note → Sales Invoice → Sales Return. The Credit Note page stays accounts-only.

## Decisions

- A separate page, not the Credit Note page: item credit notes are listed and opened only here (FinanceVoucherService refuses them with "… is a sales return: open it on Finance › Vouchers › Sales Return").
- Lines: from the customer's invoices (Alt+O) and typed lines.
- Godown: the invoice line's, changeable per line.
- Stock comes back at the cost it went out at.
- Bill-wise: automatic against the invoice the lines came from, up to its pending, the rest On account; Alt+B chooses the bills by hand.

## Features

- Header: customer, date, reason (1 Goods returned, 4 Damaged / short, 6 Wrong item, 5 Other; required), place of supply, series, sales ledger, godown for typed lines, customer's debit note no and date (PartyRefNo / PartyRefDate, optional), number, branch, reference. Place of supply and sales ledger come from the first invoice picked.
- Customer strip: initials, GSTIN, IGST or CGST + SGST, how many invoice lines can come back, balance now and after saving.
- Alt+O: fin.sp_SalesReturn_Returnable: invoice lines (type 1) of the customer at the branch with sold, returned and can return, newest first; find box. The newest invoice's lines are ticked.
- An invoice line keeps the invoice line's unit, factor, rate and its incl-GST flag, discount, GST rate (`PurchaseReturnRules.KeepBillRates`) and batch; qty ≤ left to return. Its stock comes in at the cost it went out at (fin.fn_ReturnCostPerBase: the invoice's out-move, or the DC's when the DC took the stock out; else the branch average).
- Serial numbers: an invoice line ticks from the serials sold on it (fin.fn_InvoiceLineSerials), by click or scan; a typed line types them.
- Typed lines: rate above 0; GST from the HSN on the return date.
- Summary card: return amount, in words, gross, discount, taxable, GST, round off, debit note total check, Alt+V postings, Save return. Side cards: Taken off, the item's stock now / after saving / comes back to / comes in at, GST by HSN, history.
- Sales Invoice page: Return goods (Alt+U, `?open=new&party=&invoice=`), "Returned on CN/…" bar and Part returned pill; an invoice with returns cannot be changed or cancelled (C# check with fin.sp_SalesInvoice_Returns).
- Cancel with a reason: postings, allocations and stock in taken out; refused when the return's credit is used by another voucher. List: date, number, customer, against invoice (+ typed), reason, taxable, GST, amount, status; period, Show cancelled, Find, Excel, Print; phone cards.
- Print: "Credit Note · CN/…" in the tenant letterhead: against invoice(s) with dates, reason, customer debit note, lines with HSN and serials, HSN table, amount in words, Taken off.

## Tables and procedures (ProjectDB 100, MainDB 122)

- No new tables or columns.
- fin.fn_InvoiceLineSerials, fin.fn_ReturnCostPerBase, fin.sp_SalesReturn_Returnable / _Save / _Get / _List / _Cancel, fin.sp_SalesInvoice_Returns.
- Posting: Cr customer; Dr sales ledger (default SystemKey SALES), Dr output CGST / SGST / IGST / Cess, Dr/Cr Round Off. Bill-wise: AllocType 1 against the invoice's New ref (DrCr C), AllocType 4 On account.
- Tenant scripts may now be numbered with three digits: `TenantScript` and `DbScriptRules` accept 10 to 999 and run them in number order (100 after 99).

## API / C#

- `SalesReturnRules`, `FinanceSalesReturnService`, `FinanceSalesReturnController` at `api/finance/sales-return` (new, list, get, history, returnable, open-bills, compute, save, cancel).
- Menu (MainDB 122): `/finance/vouchers/sales-return`, Finance Sales Return; FinanceMe.SalesReturn. The page owns Alt+O, Alt+B, Alt+S, Alt+V; the Sales Invoice page Alt+U.

## Deviations from the mock

- An invoice with returns cannot be changed at all: cancel the return first (as on the Purchase page).
- No global key; Ctrl+F8 stays with the Credit Note page.
