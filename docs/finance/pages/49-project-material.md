# Page 49: Project Material

Approved: 2026-12-29 ("go" on the mock `docs/mockups/finance-project-material.html`).
Where: Finance › Inventory › Project Material (`/finance/inventory/project-material`; `?tab=back` or `?tab=project` opens a tab; `?open=new`, `?open=back` or `?open=<id>` a voucher).

## Decisions

- Three tabs: Issued, Taken back, By project. Vouchers PMI (issue, type 21) and PMR (taken back, type 22).
- The cost is the one of Stock Summary, so a purchase rate corrected later corrects the project too. Goods come back at the cost they went out at.
- No ledger entry: the purchase is already in the books. The cost of a project is seen in By project and in Gross Profit › By project (Material, After material).
- Goods come back only from an issue of the same project, at most what is still out.
- A closed project takes no new goods; goods can still come back from it. An older issue can be corrected, not made larger.
- An issue from which goods came back is not edited or cancelled until that return is cancelled. A return is cancelled and made again, not edited.
- The same goods on an issue and on a Sales Invoice leave the stock twice. The form says so; it is not blocked.
- The negative stock setting of the branch counts. Right off until ticked; costs only with Finance Stock Value.

## Data (ProjectDB 117, MainDB 136)

- New: tables `fin.ProjectMaterial`, `fin.ProjectMaterialLine`, `fin.ProjectMaterialSerial`, functions `fin.fn_ProjectMaterialMoves`, `fin.fn_ProjectMaterialOpen`, procedures `fin.sp_ProjectMaterial_*`.
- Changed in place: the cost load, Stock Item Ledger, batches, serial numbers and ageing know the two vouchers.
- MainDB 136: menu right Finance Project Material (View, Create, Edit, Delete).
- API `api/finance/project-material`.

## Tests

- `EncryptzTests/ProjectMaterialTests.cs`, `finance-project-material-component.spec.ts`, `finance-gross-profit-component.spec.ts`.
