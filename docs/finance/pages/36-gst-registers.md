# Page 36: Sales Register and Purchase Register (F3.16)

Approved: 2026-12-24 ("ok" on the mock `docs/mockups/finance-gst-registers.html`; returns "Include as minus").
Where: Finance › Reports › Sales Register (`/finance/reports/sales-register`) and Purchase Register (`/finance/reports/purchase-register`); tiles S and U on Finance › Reports › Registers.

## Decisions

- One page for both sides (route data `side`); the Sales / Purchase switch shows only with both rights.
- Invoices are voucher type 1 (sales) and 2 (purchase). Returns are type 7 / 8 **with items** only (Sales Return / Purchase Return), shown as minus, so every total is net. Credit / debit notes without items are not in the registers.
- Cancelled documents are never counted; Show cancelled lists them greyed.
- With a series chosen, only its invoices and the returns against invoices of that series.
- Reverse charge (RCM): the GST is in the tax columns, not in the total.
- Enter on a row opens the document page with `back` and `backName`; Back on the document returns to the register on the same row (`financeBackTo` accepts only `/finance/` URLs).

## Features

- Months: period (This month / This FY / From – To, Alt+F2), series chips, Show returns (default on), Show cancelled; strip (invoices, returns, taxable, GST, total, cancelled); table Month, Invoices / Bills, Returns, Taxable, CGST, SGST, IGST, Cess, Total; empty months joined into one grey line; Total (net).
- Documents of a month: Date, Number, Party, GSTIN, POS (sales) or supplier's bill no and date (purchase), tax columns, Total; Return tag with "against …"; RCM tag; find box (number, party, GSTIN, supplier's bill, against, amount); 200 rows then Show more.
- Excel (Alt+E) and Print (Alt+P, tenant letterhead, landscape) of the months or the month's documents. Phone: cards.

## Tables and procedures (ProjectDB 101, MainDB 123)

- No new tables or columns.
- `fin.fn_GstRegisterDocs` (inline TVF): the documents of a side with sign, party, GSTIN, place of supply, supplier's bill, RCM and the VoucherGst sums.
- `fin.sp_GstRegister_Months`: month totals (signed, saved only) and the invoice series.
- `fin.sp_GstRegister_Rows`: totals and a page of documents (Take ≤ 2000) with Against for returns.
- MainDB 123: menu items Finance Sales Register and Finance Purchase Register.
- API `api/finance/gst-register/{sales|purchase}/{months|rows}` with the menu right (View).
