# Page 54: HSN Summary

Approved: 2026-12-31 ("go" on `docs/mockups/finance-hsn-summary.html`).
Where: Finance › GST & TDS › HSN Summary (`/finance/gst/hsn-summary`; `?g=<GSTIN>&b=<branch>&m=202612&p=quarter|year`, `&p=range&f=&t=`, `&v=purchases&d=4|6&s=1`, `&k=<row>`).

## Decisions

- Sales and purchases on two tabs, returns taken off. Sales use the lines and rules of GSTR-1, so table 12 has the same figures.
- Purchases: the bills of GSTR-3B with their tax (reverse charge: the share of the voucher's HSN summary), and the bills without tax from suppliers without a GSTIN. GSTR-3B names those below its table.
- A bill without tax is at 0%, whatever the rate of the item. A code bought both at 0% and with GST is named above the table; several codes are in one box (the mock had one).
- Any period: month, quarter, financial year, or from–to (at most 24 months). It opens on the month before this one, as GSTR-1.
- 6 or 4 digits put longer codes together. A shorter code stays as it is.
- One branch can be shown. Who may not open every branch of the GSTIN gets one branch at a time, without a refusal (GSTR-1 refuses: it is a return).
- Composition and unregistered branches are not in it, as in GSTR-1.
- An item without a code has its own row, "No code".

## Data (ProjectDB 129, MainDB 141)

- `fin.sp_HsnSummary_Inward` (new); sales through `fin.sp_Gstr1_Read` (script 119). No new table or column.
- API `api/finance/hsn-summary` and `/documents`. Grouping is in `HsnSummaryRules`.
- Speed on a copy with 40,000 more invoices and 40,000 more bills in a year: a month 1.4 to 2.3 s, the year 4.8 s (purchases) and 7 s (sales).

## Tests

- `EncryptzTests/HsnSummaryTests.cs` (also against GSTR-1 and GSTR-3B on LocalDB), `finance-hsn-summary-component.spec.ts`.
