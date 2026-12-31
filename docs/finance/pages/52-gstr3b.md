# Page 52: GSTR-3B

Approved: 2026-12-30 ("go" on `docs/mockups/finance-gstr3b.html`, without a JSON file).
Where: Finance › GST & TDS › GSTR-3B (`/finance/gst/gstr3b`; `?g=<GSTIN>&m=202612`, `&q=1` a quarter, `&s=oth` the documents of a line, `&v=pay|checks`).

## Decisions

- One return for a GSTIN with all its branches; who may not work in one of them gets no return, with the reason.
- The sales are the placed documents of GSTR-1, so 3.1 and 3.2 cannot differ from it. The portal fills and locks them: compare.
- Credit (4): from the books. Ineligible credit is in 4 (A) and taken back in 4 (B)(1). Reverse charge is in 3.1 (d) and 4 (A)(3), a service from abroad in 4 (A)(2).
- Goods received from a branch with another GSTIN on a tax invoice are a purchase of the return.
- The input credit type of the item is kept with the purchase and its return.
- To pay: IGST credit first until it is used up (rule 88A), CGST and SGST credit then pay their own tax and IGST. Reverse charge, interest and late fee in cash. A proposal: nothing is posted.
- Other amounts: 8 kinds, typed for the period, Edit right, no ledger entry. A quarter has its own.
- Not in it: a file for the portal, GSTR-2B matching (came with page 55), a filed marker (F5.8), e-commerce tables (3.1.1).

## Data (ProjectDB 120, MainDB 139)

- `fin.VoucherItem.ItcType`; `fin.Gstr3bAmount`.
- `fin.sp_VoucherGst_Write` (also keeps ItcType), `fin.sp_Gstr3b_Read`, `fin.sp_Gstr3bAmount_Save`.
- MainDB 139: menu right Finance GSTR-3B.
- API `api/finance/gstr3b` (return, `documents`, `left`, `amounts`). The lines, the set-off and the checks are made in `Gstr3bRules`.

## Tests

- `EncryptzTests/Gstr3bTests.cs`, `finance-gstr3b-component.spec.ts`.
