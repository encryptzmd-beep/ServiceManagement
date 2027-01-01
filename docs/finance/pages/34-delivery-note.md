# Page 34: Delivery Note (F3.13)

Approved: 2026-12-24 ("go" on the mock `docs/mockups/finance-delivery-note.html`).
Where: Finance › Vouchers › Delivery Note (`/finance/vouchers/delivery-note`, Alt+F6 in the Finance menu). Voucher type 11 (dev numbers DC/26-27/0001).

## Decisions (asked one at a time)

- Stock: follows Stock.ReduceOn. Despatch = the DC takes the stock out and the invoice made from it does not; Invoice = a challan only, the invoice made from it takes the stock out. Each DC keeps what it did (fin.Voucher.DcStockOut). Lines typed on an invoice always take the stock out.
- Lines: goods only, rate from the price list (fin.sp_Price_For through the sales item info), no GST.
- Kind: sale only; every DC waits for an invoice.

## Features

- Header: series and number, date, branch, customer, ship to (default taken), despatch from (godown; a line can have its own), salesman, customer's order no and date, vehicle no (Reference), transporter / LR no (TransportRef). Mode bar: Despatch (stock out) or Invoice (challan only); a saved DC shows what it did.
- Lines: item, godown, qty, unit, rate, discount, value. Batch chosen from those in stock; serial numbers ticked from those in stock at the godown (a challan-only DC too: the procedure also refuses serials on another open challan DC). Challan-only serials are kept in fin.VoucherItemSerial.
- Customer card: balance, credit limit, delivered not invoiced (count, value). Item card: stock now and after this DC (stock out only).
- Make invoice (Alt+I): Sales Invoice `?open=new&party=…&dc=…` with the lines not invoiced. Sales Invoice Alt+O lists the customer's DC lines (fin.sp_DeliveryNote_Open): the line keeps the DC's item, godown, unit, batch and serials; qty up to what is left; no stock move when the DC took the stock out.
- List: chips Not invoiced / Part invoiced / Invoiced / All, Stock column (Out / Challan); period, Show cancelled, Find, Excel, Print; phone cards.
- Print (Alt+P): "Delivery challan" in the tenant letterhead, not a tax invoice.
- Edit only while not invoiced (keeps DcStockOut); cancel with a reason (stock back when it was out); refused when invoiced.

## Deviations from the mock

- The customer's order already on another DC is a warning after the save, not a "Save anyway?" question.
- A challan-only DC checks the serial numbers and batches against the stock, but not negative stock (it moves none).

## Tables and procedures (ProjectDB 99, MainDB 120)

- fin.Voucher: DcStockOut, TransportRef. New fin.VoucherItemSerial. fin.fn_DcState.
- fin.sp_DeliveryNote_Save / _Get / _List / _Cancel / _Open / _Pending; fin.sp_SalesInvoice_Save and _Get again (sourceItemId, DC checks, serials, no second stock out).
- API: api/finance/delivery-note (new returns StockOut from the setting), api/finance/sales-invoice/dc-lines.
