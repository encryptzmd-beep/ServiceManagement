# Page 51: GSTR-1

Approved: 2026-12-30 ("go" on `docs/mockups/finance-gstr1.html`).
Where: Finance › GST & TDS › GSTR-1 (`/finance/gst/gstr1`; `?g=<GSTIN>&m=202612`, `&q=1` a quarter, `&s=b2b` the documents of a table, `&v=checks|hsn|issued`).

## Decisions

- One return for a GSTIN, with all its branches, whichever branch is signed in to. Who may not work in one of them gets no return, with the reason.
- Tables: B2B, SEZ, deemed exports, B2C Large (above 1,00,000 from 01-08-2024, 2,50,000 before), exports, B2C Small, nil / exempt / non-GST, credit notes, HSN (12), documents issued (13).
- Tax invoices between branches with different GSTINs are in the return, not in the Sales Register; the difference is shown.
- Checks: "Correct" blocks the JSON, "Look at" is a warning.
- The GSTIN, registration, supply type and HSN are kept with the voucher; a return takes those of its invoice. Older vouchers use the ledger and item as they are now.
- Shipping bill of an export: optional, Edit right.
- Not in it: advances (11), amendments, a filed marker, upload to the portal.

## Data (ProjectDB 119, MainDB 138)

- `fin.VoucherItem.HsnCode, Taxability`; `fin.VoucherGstInfo`; `fin.GstShippingBill`.
- `fin.sp_VoucherGst_Write` (also keeps the details), `fin.sp_Gstr1_Branches`, `fin.sp_Gstr1_Read`, `fin.sp_GstShippingBill_Save`.
- MainDB 138: menu right Finance GSTR-1.
- API `api/finance/gstr1` (return, `documents`, `file`, `shipping-bill`). The tables, checks and the file are made in `Gstr1Rules`.

## Still to check

- No official schema of the JSON file was found. Import a file in the GST offline tool before the first filing.

## Tests

- `EncryptzTests/Gstr1Tests.cs`, `finance-gstr1-component.spec.ts`.
