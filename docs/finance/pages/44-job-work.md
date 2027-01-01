# Page 44: Job Work

Approved: 2026-12-29 ("go" on the mock `docs/mockups/finance-job-work.html`).
Where: Finance › Inventory › Job Work (`/finance/inventory/job-work`; `?open=new` or `?open=<voucher>`, `?tab=received` or `?tab=pending`, `&back=` returns).

## Decisions

- One page: Sent out (type 17, JWO), Received (type 18, JWI), With job workers (pending material).
- The material stays the stock of the tenant, in a godown of kind Job worker (one for each job worker and branch, made at the first send). Goods go in and out of it on this page only; other pages do not offer it and the database refuses it.
- A receipt belongs to one challan. Every quantity of material is one of four: used, back unused, lost, still there. More than is there is refused. A difference from the BOM is told only.
- Cost of the made goods = used material + job work charge + other costs − by-products at their typed cost. Lost material is not in it. It is worked out again when the cost of the material changes.
- Nothing is posted to the ledgers. The bill of the job worker is a Purchase.
- Return within: 1 year (material), 3 years (machines), no limit (moulds, dies). Due soon = 60 days or less. The page tells, it does not post a deemed sale.
- No GST on the challan. The e-way bill number is typed; empty gives a warning (another state: at any value; same state: above ₹50,000).
- Edit and Cancel of a challan only while nothing is received; receipts are cancelled with a reason, the last one first.
- Negative stock follows the Finance setting, as on Godown Transfer.
- When all is made and only material is left, Receive opens without a line for the made item.

## Tables and procedures (ProjectDB 112, MainDB 131)

- New: `fin.JobWork`, `fin.JobWorkLine`, `fin.JobWorkSerial`, `fin.JobWorkCost`; `fin.fn_JobWorkState`, `fin.fn_JobWorkMade`; `fin.sp_JobWork_Send / _Receive / _Cancel / _Get / _List / _Pending`.
- Again: `fin.fn_StockJournalInValue`. Changed in place: `fin.sp_Stock_Write`, `fin.sp_StockCost_Load / _Apply`, `fin.sp_StockSummary`, `fin.sp_StockItemLedger`.
- MainDB 131: menu right Finance Job Work (Create also receives; Delete cancels).
- API `api/finance/job-work` (list, `/pending`, `/new`, `/new-receipt`, `/stock`, `/items`, `/boms`, `/boms/{itemId}`, `/{id}`, `/{id}/print`, `/{id}/history`, save, `/{id}/receive`, `/{id}/cancel`).

## Tests

- `EncryptzTests/JobWorkTests.cs` (rules, rights, scripts; on LocalDB: send, receive, cancel, cost, refusals, tenant), `finance-job-work-component.spec.ts`, the dialog case in `float-list.directive.spec.ts`.
