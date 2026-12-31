# Page 58: Voucher Number Gaps

Approved: 2026-12-31 ("go" on `docs/mockups/finance-number-gaps.html`).
Where: Finance › Audit › Voucher Number Gaps (`/finance/audit/number-gaps`).

## Decisions

- Read from the vouchers and the counters of the series; only the written reason is kept.
- Finance has no delete, so instead of "who deleted" the page lists who cancelled a number, when and why.
- Automatic series: from the start number to the counter. Above the counter, up to a number typed ahead = still to come (missing once the period is over or the series is closed).
- Series by hand: from the first number typed to the last, apart by the text before the number (one row per paper book).
- A typed number that does not look like the series makes no gap; it is listed apart. When the prefix was changed during the year, the earlier numbers still count.
- A series that never restarts: a gap is shown in the year of the voucher after it.
- Missing numbers are ranges, so a huge typed number is one line.
- A reason holds for the numbers it was written for, also when some of them are used later. Changes go to the Audit Trail under Voucher series.
- Rights: View; Create = write or change a reason. Only branches the person may open.

## Data (ProjectDB 133, MainDB 145)

- Table `fin.NumberGapReason`; procedures `fin.sp_NumberGaps`, `fin.sp_NumberGap_ReasonSave`. No existing procedure is changed.
- API `api/finance/number-gaps` (list, `reason`). Rules in `NumberGapRules` and `number-gap-rules.ts`.

## Found, not changed here

- A yearly series without the year in the number is refused in the next year, and an automatic number that meets a typed one stops the series (see TODO, voucher numbering bug).

## Tests

- `EncryptzTests/NumberGapTests.cs` (rules, and the whole way on LocalDB), `finance-number-gaps-component.spec.ts`.
