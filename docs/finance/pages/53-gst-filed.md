# Page 53: Filed Returns

Approved: 2026-12-30 ("ok, mock approved, go" on `docs/mockups/finance-gst-filed.html`): a save in a filed period is asked, never refused.
Where: Finance › GST & TDS › Filed Returns (`/finance/gst/filed`; `?g=<GSTIN>&fy=2026`, `&q=1` quarters, `&v=changes&s=done|all`).

## Decisions

- Marking keeps every document of the return as it is then. A change is found by comparing the return of today with that, so no save has to write anything.
- A reported change takes the place of the filed document; the next change is compared with it. Only the last one of a document can be undone.
- GSTR-3B is compared by its lines and figures: a corrected GSTIN or HSN of a customer touches only GSTR-1. The same difference in both returns is one row.
- Sales and purchases have separate totals (the mock had one).
- Month and quarter of the same return cannot overlap.
- Other amounts of a filed GSTR-3B are closed until the mark is undone.
- Who may not open every branch of the GSTIN gets nothing. The question on the voucher pages needs no right and names only the return.
- Not in it: amendments in the next GSTR-1 or its JSON, anything sent to or read from the portal.

## Data (ProjectDB 121, MainDB 140)

- `fin.GstReturnFiled`, `fin.GstReturnFiledDoc`, `fin.GstReturnChange`.
- `fin.sp_GstFiled_List / _Docs / _Who / _Mark / _Undo / _Report / _ReportUndo / _Ask`; `fin.sp_MasterAudit_Search` names a filed return.
- A period is read again only when something was saved since it was marked (`Touched`).
- API `api/finance/gst-filed` (year, `status`, `mark`, `undo`, `report`, `report-undo`, `ask`). The comparing and the texts are in `GstFiledRules`.
- The question is in `finance-service.ts` (`asked`), around the save and cancel calls: the voucher pages are unchanged.

## Tests

- `EncryptzTests/GstFiledTests.cs`, `finance-gst-filed-component.spec.ts`.
