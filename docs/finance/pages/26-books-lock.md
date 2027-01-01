# Page 26: Books lock

Request (2026-12-22): "all the invoices and transactions need editing any time if not locked by accountant", and "accountant need to reopen the days for correction".
Mock: `docs/mockups/finance-books-lock.html` (approved 2026-12-23).
Where: Finance › Settings › **Books Lock** (`/finance/settings/books-lock`).
Who: everyone with Finance sees the lock; Lock and Reopen need **Edit** on *Finance Books Lock* (MainDB 114); the owner always may.

## What it is for

Vouchers stay editable and cancellable at any time, until the accountant locks a period. One date for the whole tenant (all branches): no voucher dated on or before it is added, edited or cancelled. To correct a locked day the accountant **reopens** (moves the date back, or removes it) with a reason, corrects, and locks again.

## Features

- State card: "Books are locked up to dd-MM-yyyy", locked by, when; or "The books are open".
- Lock the books: date (not after today, not before the day before the books start), quick dates End of last month / quarter / year, the count of vouchers the new date adds, a confirm.
- An earlier date in Lock is refused ("use Reopen").
- Reopen: "Keep locked up to" (empty = no lock), Reason (required, up to 300 letters), amber note of the days that open, Cancel / Reopen.
- History: Locked / Reopened, old → new date, user, time, reason (fin.MasterAudit, entity BooksLock, id 0; also in the Audit Trail).
- Print inside the tenant letterhead.
- Voucher screens: a voucher dated on or before the lock shows 🔒 Locked (pill and red note); Edit and Cancel are off; Save of a date inside the locked period is refused with "Books are locked up to dd-MM-yyyy. Choose a later date, or reopen the books for correction."
- Openings (ledger openings, party bills, splits, stock openings) are refused while the lock date is on or after the books start. A ledger save is refused only when its openings change.

## Tables and procedures (ProjectDB 91)

- No new table: the date is the setting `Books.LockedUpTo` in fin.Setting (LocationId 0, '' = no lock). It cannot be saved through Finance Settings (not in the settings whitelist).
- `fin.fn_BooksLockedUpTo(@CompanyId)`.
- `fin.trg_Voucher_BooksLock` on fin.Voucher (AFTER INSERT, UPDATE, DELETE): THROW 51000 when any row, old or new, is dated on or before the lock. Covers every flow (save, cancel, recurring, batch undo, future Purchase / Sales). `SESSION_CONTEXT('fin.LockBypass') = 1` skips it for system work.
- `fin.sp_BooksLock_Get`, `fin.sp_BooksLock_Set`, `fin.sp_BooksLock_Count`.

## API

- GET `api/finance/books-lock`, POST `api/finance/books-lock` (MenuRight Edit), GET `api/finance/books-lock/count?upTo=`.
- `api/finance/me` returns `lockedUpTo` and the `booksLock` rights.
- The Finance services turn SQL error 51000 into the refusal message.
