# Page 55: GSTR-2B Reconciliation

Approved: 2026-12-31 ("go" on `docs/mockups/finance-gstr2b.html`).
Where: Finance › GST & TDS › GSTR-2B Reconciliation (`/finance/gst/gstr2b`).

## Decisions

- The JSON of the portal only; GSTR-2A, the Excel file and sending anything to the portal (IMS accept / reject) are not in it.
- One file per GSTIN and month. A new import takes its place, the old one is kept in the database. The file itself is not kept, only its documents.
- Matched on supplier GSTIN + number (without case, signs and leading zeros) + financial year. A difference up to 1.00 is agreed.
- "Perhaps the same": same supplier and amount within 45 days, or the same number and amount with another or no GSTIN. It is never matched without a person.
- Bills are looked for 6 months before and after the month, so a bill filed late is found. The side of another month is grey and not in the totals.
- A decision (same bill, not the same, accepted, not ours) is kept with the figures it was made on, and ends when they change.
- Import of goods and ISD credit are listed, not compared. Sections the page does not know are named.
- A file of another month than the page is taken, after the box says so. The analysis had it refused.
- GSTR-3B gets one line in its checks; its amounts are not changed.
- Only for who may open every branch of the GSTIN, as GSTR-1 and GSTR-3B.

## Still open

- No official description of the JSON was found. Everything was tried with files made for the test: **try a real file of the portal before live**.

## Data (ProjectDB 130, MainDB 142)

- Tables `fin.Gstr2bFile`, `fin.Gstr2bDoc`, `fin.Gstr2bDecision`; procedures `fin.sp_Gstr2b_Files`, `_Read`, `_Import`, `_Decide`, `_Undo`; `fin.sp_MasterAudit_Search` also finds these entries.
- API `api/finance/gstr2b` (`/choices`, `/preview`, `/import`, `/decide`, `/undo`). Reading and matching are in `Gstr2bRules`.
- Speed on a copy with 40,000 more bills: this page 2.2 s, GSTR-3B 3.3 s.

## Tests

- `EncryptzTests/Gstr2bTests.cs` (rules, and the whole way on LocalDB), `finance-gstr2b-component.spec.ts`, `finance-gstr3b-component.spec.ts`, `finance-purchase-component.spec.ts`.
- Branch transfers, amendments, debit notes and a bill with split tax were checked in the automatic tests only, not in the browser.
