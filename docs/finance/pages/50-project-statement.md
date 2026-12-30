# Page 50: Project Statement

Approved: 2026-12-29 ("mock approved, go" on `docs/mockups/finance-project-statement.html`).
Where: Finance › Reports › Project Statement (`/finance/reports/project-statement`; `?proj=3` a project, `?cc=2` a cost centre, `?v=centre`, `?v=compare&with=3,5`).

## Decisions

- Profit = income − goods sold − material − expenses. Tabs Projects, Cost centres, Compare (2 to 5 projects).
- Goods sold is the cost of Gross Profit, material the one of Project Material. Goods of a purchase are not an expense here, so the total differs from Profit & Loss by what is in stock; the page says so.
- What has no project, or the General project, is "Not for a project". An invoice with an unknown cost is left out and named.
- The lists begin with This FY, a statement with Whole project (books start to today).
- A loss is not red: red is for errors.
- Purchase has an optional Project, shown only when the branch has a project besides General. It is for services and expenses; goods go into stock. A purchase return takes the project of its bill.
- Own right (View), off until ticked; it shows costs without Finance Stock Value.

## Data (ProjectDB 118, MainDB 137)

- No new table or column. New procedure `fin.sp_ProjectStatement`; `fin.sp_Voucher_SetProject` now also takes purchases and purchase returns (`fin.Voucher.FinProjectId` of script 116).
- MainDB 137: menu right Finance Project Statement.
- API `api/finance/project-statement` (list, `lines`, `vouchers`); `GET api/finance/purchase/projects` for the box.

## Tests

- `EncryptzTests/ProjectStatementTests.cs`, `finance-project-statement-component.spec.ts`, `finance-purchase-component.spec.ts`.
