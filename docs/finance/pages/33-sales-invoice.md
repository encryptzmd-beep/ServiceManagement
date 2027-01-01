# Page 33: Sales Invoice (F3.12)

Approved: 2026-12-24 ("go" on the mock `docs/mockups/finance-sales-invoice.html`).
Where: Finance › Vouchers › Sales Invoice (`/finance/vouchers/sales-invoice`, F8 in the Finance menu). Voucher type 1 (dev numbers INV/26-27/0001).

## Decisions (asked one at a time)

- Stock: every invoice takes the stock out, even when the setting Stock.ReduceOn is Despatch. An invoice made from a delivery note (when that page is built) will not take it out again.
- Money received with the sale: typed on the invoice (Received now, Alt+R). Saving also saves a Receipt (type 3) with LinkedVoucherId = the invoice, set against the invoice's bill. Changed and cancelled only from the invoice; the Receipt page refuses it (`SalesInvoiceRules.ReceiptElsewhere`).
- Rate: fin.sp_Price_For (the customer's price list → the default list → the item's sale rate), with or without GST as the list or item says; the customer's last rate is shown as a hint.

## Features

- Header: series and number, date, branch, sales ledger (income ledgers), customer (party ledgers), bill to (from the ledger), ship to (the customer's fin.PartyAddress; the default is taken), place of supply (blank = ship-to or customer state), due date (blank = credit days), salesman (fin.Salesman of the branch), customer's order no and date, godown, reference.
- Lines: item, godown (another of the branch), qty, unit (rate follows the unit factor), rate, incl. GST, discount; taxable, GST and amount from the GST engine. Batch chosen from those in stock at the godown (with what is left); serial numbers ticked from those in stock at the godown (find / scan with Enter), one per piece.
- Charges (Alt+H): an income ledger and an amount, shared over the items by value and taxed at their GST (second engine pass). The mock showed a charge with its own ledger GST; built as composite supply instead.
- Received now (Alt+R): cash or bank ledger (cash first), amount ("all"), mode for a bank (UPI, NEFT, IMPS, RTGS, Cheque, Other), ref / UTR; not more than the invoice; 0 cancels the receipt.
- Customer card: balance at all branches (without this invoice and its receipt), this invoice less received, after saving, credit limit with Warn (Save asks, ConfirmCredit) or Block (refused) from the ledger or Party.CreditLimitMode.
- Item card: stock at the godown, after saving, where the rate came from, last rate to this customer. GST by HSN, Alt+V postings (and the receipt's), history (with Received now).
- List: series chips, Date, Number, Customer, Salesman, Taxable, GST, Amount, To receive, Status (To receive / Part paid / Paid / Cancelled); period, Show cancelled, Find, Excel, Print; phone cards.
- Print (Alt+P): "Tax invoice" in the tenant letterhead: bill to / ship to, place of supply, lines with HSN, batch, serials, the HSN tax table, totals, received and balance; while a balance is left and Finance Settings › Approvals & printing has a UPI ID, a UPI QR (upi://pay: payee, name, balance, invoice no; npm qrcode) with "Scan to pay … by UPI to …".
- Cancel with a reason: postings, bill, stock out and the receipt; refused while other receipts or credit notes settle the bill.

## Tables and procedures (ProjectDB 98, MainDB 119)

- fin.Voucher: SalesmanId, ShipToAddressId, ShipTo, LinkedVoucherId (+ filtered index IX_fin_Voucher_Linked). fin.VoucherItem: RateIncludesGst.
- fin.sp_SalesInvoice_Context / _Save / _Get / _List / _Cancel / _ItemStock, fin.sp_Voucher_LinkedTo.
- Posting: Dr customer; Cr sales ledger (items), Cr charge ledgers, Cr output CGST / SGST / IGST / Cess, Dr/Cr Round Off. Bill-wise: AllocType 2 New ref (RefNo = invoice no). Receipt: Dr cash/bank, Cr customer, AllocType 1 against the invoice's New ref.
