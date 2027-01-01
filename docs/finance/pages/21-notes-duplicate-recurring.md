# Page 21: Credit / Debit Note (accounts only), Duplicate to dates and Recurring (F2.6d)

Finance › Vouchers › Credit Note (`/finance/vouchers/credit-note`, Ctrl+F8), Debit Note (`/finance/vouchers/debit-note`, Ctrl+F9) and Duplicate / Recurring (`/finance/vouchers/recurring`). Mocks: `docs/mockups/finance-credit-debit-note.html`, `docs/mockups/finance-duplicate-recurring.html`.

## Credit Note and Debit Note

Accounts-only notes on the voucher shell (no items, stock or tax; those come with Sales / Purchase returns, F3.10 / F3.14).

- Line 1 is the **Party** (ledger kind Party only). A Credit Note credits it, a Debit Note debits it, with the total of the lines below.
- **Reason** required: 1 Goods returned, 2 Rate difference, 3 Discount, 4 Damaged / short, 5 Other.
- Lines: not cash / bank, not the party. Only the party line is settled against bills (Alt+B): a CN settles the party's debit bills, a DN its credit bills.
- Print in the letterhead with Party credited / debited, Reason and Against bill. Listed in the Voucher Register, Daybook, Ledger report and Outstanding like any voucher.

## Duplicate to dates

Alt+R on a saved voucher or on the Voucher Register. Every month (from, to, day; 31 = the last day) or picked dates (at most 60). The preview shows each date with its likely number and the dates skipped and why. Allocations and cheque numbers are not copied; bill-wise lines go On account. All copies are made in one batch; if one fails, the batch is undone.

## Recurring

Schedules (name, series, Day / Week / Month / Quarter / Year, day of month, start, end date or count, `{month}` in the narration, ask the amount). "Ask me first" (the default) lists the schedule under Due; Post makes a voucher for each due date in one batch. "Post automatically" is posted by the night run (FinanceRecurringWorker, once a day after 06:00 IST), only when the platform setting `FinanceRecurringAutoPost` is 1 (seeded 0). Alt+X pauses / resumes.

Batches: every run is a batch (B-0001). Undo batch (Delete right, reason required) cancels its vouchers; undoing the last run of a schedule puts back its next date and runs done.

## Tables and procedures

- ProjectDB 84: `fin.VoucherBatch`, `fin.RecurringSchedule`; `fin.Voucher.NoteReason` and `BatchId`; `sp_Voucher_Save` (notes, batch) and `sp_Voucher_Get` changed; `sp_VoucherBatch_Start / _List / _Undo`, `sp_Recurring_List / _Save / _SetActive / _Posted`.
- MainDB 108: menus Credit Note, Debit Note, Recurring; platform setting `FinanceRecurringAutoPost = 0`.
- API: `api/finance/vouchers/credit-note/*`, `api/finance/vouchers/debit-note/*`, `api/finance/recurring/*` (duplicate/preview, duplicate, list, get, new, save, active, post, batches, undo).

## Built differently

- The mock said a date in a **locked period** is skipped. There is no period lock yet, so a date before the books start or more than a year ahead is skipped instead.
- The night run is off for every tenant by a platform setting, not by a tenant setting.
- Warnings on closed party, GST-filed month, negative stock and duplicate supplier invoice number come with Sales / Purchase (not in accounts-only vouchers).
