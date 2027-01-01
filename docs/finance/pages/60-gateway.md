# Page 60: Gateway (Finance home)

Approved: 2027-01-01 ("ok, mock approved, go" on `docs/mockups/finance-gateway.html`).
Where: Finance › Gateway (`/finance/gateway`, Alt+G). `/finance` and choosing the Finance application open it; before, Finance Settings opened.

## Decisions

- Every figure is asked of the service of its report and opens that report, so the two never differ. Nothing is stored.
- Each part is a request of its own with the View right of its report: a slow or failing part leaves the rest. A part that fails is named ("Could not check: …"), never taken for "nothing".
- Only the branch chosen at the top. Approvals are the exception: the number is the one of the menu and of the Approvals page, all branches the person may open; the line says so.
- Cash below zero is told when it is below zero now, or was at the end of a day of this financial year. A bank in overdraft is not told.
- Supplier bills: due from today to 7 days; when there are none, the overdue ones. Batches: 30 days, one in two godowns is one batch.
- Stock cost: for a person with Stock Summary and Stock Value; the page lets the costing run for at most 2 seconds and tells what is left.
- Last entered: the last 10 by entry (not by date), only voucher types whose page the person may view.
- Alt+G keeps its own meaning on Ledgers (group), Items (new group) and Purchase Order (receive goods).
- No new right, no database script. Not included: search of everything; reminders by e-mail or SMS.

## Code

- API `api/finance/gateway/money | dues | openings | recurring | reorder | batches | stock-cost | recent`: `FinanceGatewayController`, `FinanceGatewayService`, `GatewayRules`.
- UI `finance-gateway-component`, `gateway-rules.ts`.

## Tests

- `EncryptzTests/GatewayTests.cs` (rules, rights, and the last entered on LocalDB), `finance-gateway-component.spec.ts`, shell spec.
