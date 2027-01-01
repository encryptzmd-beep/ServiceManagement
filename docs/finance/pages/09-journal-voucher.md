# Page 9: Voucher shell + Journal (the voucher engine)

TODO: F2.1 Voucher shell component, F2.4 Journal, and the first part of F0.5 / F0.6 / F0.7 (voucher tables, save engine, voucher audit).
Mock: `docs/mockups/finance-journal.html`.
Where: Finance › Vouchers › **Journal** (`/finance/vouchers/journal`, key F7 anywhere in Finance).

Decided with the user (2026-12-20): build the shared voucher shell together with Journal, the simplest voucher, and the engine it needs, so the shell is checked end to end. Receipt, Payment, Contra, delete, duplicate, the register and the reports come in their own tasks on the same shell and tables.

## Features

### The shell (shared by every voucher from now on)
- **Toolbar** (the Finance toolbar): New (Alt+N or the voucher key, F7 for Journal), Edit (Alt+E), Save (Ctrl+A), Print (Alt+P), **Cancel voucher** (Alt+D), Previous / Next (PgUp / PgDn), Find (Ctrl+F: back to the list). Esc discards changes.
- **Header:**
  - **Series**: the user's default series of this voucher type at the branch (Finance Settings › Numbering); a drop-down when the branch has more than one.
  - **Number**: shown as "next: JV/26-27/0012" until saved; given by the series on save and never used again. Typed by the user when the series method is Manual, or Automatic + override; a number already used in the series is always refused.
  - **Date** (F2 jumps to it): default as Finance Settings › General › Voucher date (Today or Last used date). Not before the books start date and at most one year ahead; a date in a financial year not yet created creates that year.
  - **Branch**: the branch chosen at the top of the screen; it does not change on the voucher.
  - **Reference** (optional, up to 50 characters), for example a bill number of the other side.
- **Narration** (the whole voucher, up to 500 characters): under the lines on every voucher; shown on a saved and a cancelled voucher, printed, in the list, and searched by Find. The last narrations used on this voucher type are offered as chips; ↑ in an empty box brings back the previous one.
- **Footer:** totals, the status (Saved, Cancelled), "Created by … · Changed by …".
- **Side panel:** the ledger of the current line (balance now at this branch, and after this voucher), then the voucher's **History** (each version: who, when, what changed).
- **Order:** Previous / Next and the list follow the document number within the series (never the row id).
- **Changed by someone else:** saving a copy that another user changed meanwhile is refused: "Changed by Anu Thomas at 15:20. Reload to see the latest." with a Reload button. Nothing is overwritten.
- **Cancel voucher:** asks for a reason; the voucher keeps its number and shows a red "Cancelled" banner with who, when and why; its amounts no longer count in any balance. A cancelled voucher cannot be edited or cancelled again. Delete comes with task F2.7.
- **Print:** the voucher inside the tenant letterhead (number, date, lines, totals, narration, amount in words). Prepared by / checked by / authorised by come with Print Templates.
- 📱 **Phone (390px):** header fields one per line; each line is a card (Dr/Cr, ledger, amount, project); "+ Add line"; totals stay at the bottom.

### Journal lines
- Each line: **Dr / Cr**, **Ledger** (search by name, alias or group, with its balance), **Debit** or **Credit** amount, **Project** (only for a ledger whose Track by is Cost centre or Project; the branch's General project is the default), and an optional **line narration** (up to 200 characters, Alt+L on the line), shown in italics under the ledger, printed and searched.
- Typing Dr or Cr (or By / To) in the first column sets the side; the amount column follows the side.
- A new line starts on the side that is short and is filled with the **difference**, like Tally.
- **Running totals** under the grid: Debit, Credit and the Difference; Save is refused while the difference is not zero ("Debit and credit must be equal: difference 4,350.00 Dr.").
- At least two lines, at most 100; an amount above zero with at most 2 decimals; a ledger may appear more than once; inactive ledgers are not offered.
- A party ledger posts as **On account** for now. Matching to bills (Against ref, New ref, Advance) comes with Receipt / Payment (F2.3b) and is then added to Journal too.

### Rights (Settings › Roles › Finance Journal)
- **View** opens the list and vouchers; **Create** adds; **Edit** changes a saved voucher; **Cancel** cancels one. The owner always has all four.
- Back-dated limits per user, approvals and the "GST-filed month" warning are not part of this task: they come with the roles task (F0.10), Approvals, and GST returns.

### The list (Finance › Vouchers › Journal)
- Date range chips (Today, This month, This FY, a From / To), **Find** (number, reference, narration, ledger name, amount), Show cancelled.
- Columns: date, number, ledgers (first debit → first credit, "+ n more"), amount, narration, status. Newest number first; Load more.
- ↑ ↓ Enter open a voucher; Excel and Print of the list.
- 📱 Cards: number and date, ledgers under it, amount on the right.

## Table design (ProjectDB 72, additive, safe to re-run)

- `fin.Voucher`: one row per voucher (every type, from now on).
  - VoucherId, CompanyId, LocationId, VoucherTypeId (FK), SeriesId (FK), VoucherNo NVARCHAR(30), SeqNo INT (the counter value, for the order), PeriodKey, VoucherDate DATE, Reference NVARCHAR(50) NULL, Narration NVARCHAR(500) NULL, Amount DECIMAL(18,2) (total debit), Status TINYINT (1 Saved, 3 Cancelled; 2 Pending approval later), CancelReason NVARCHAR(200) NULL, CancelledBy / CancelledAt, Version INT, CreatedBy / CreatedAt, ModifiedBy / ModifiedAt, RowVer.
  - Unique (CompanyId, SeriesId, VoucherNo); index (CompanyId, VoucherTypeId, LocationId, SeriesId, SeqNo) for the order; index (CompanyId, LocationId, VoucherDate).
- `fin.VoucherLedgerEntry`: the lines as entered.
  - EntryId, VoucherId (FK), CompanyId, LineNo SMALLINT, LedgerId (FK), DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId NULL, FinProjectId NULL, LineNarration NVARCHAR(200) NULL.
- `fin.Posting`: what the books count; written by the engine from the lines (for Journal one posting per line; invoices later add tax, round off and stock lines here). A cancelled voucher has no postings.
  - PostingId BIGINT, CompanyId, LocationId, VoucherId, LedgerId, PostDate DATE, Debit, Credit, CostCentreId NULL, FinProjectId NULL.
  - Index (CompanyId, LedgerId, LocationId, PostDate) INCLUDE (Debit, Credit) for the ledger report and balances.
- `fin.LedgerMonthBalance`: debit and credit per ledger, branch and month, kept by the engine in the same transaction (adds the new postings, takes away the old ones). Trial balance and live balances read this, not the postings.
  - PK (CompanyId, LocationId, LedgerId, Ym INT 202612); Debit, Credit.
- `fin.VoucherAudit`: one row per version: VoucherId, Version, Action (C created, U changed, X cancelled), Snapshot (JSON of header and lines), ChangedBy, ChangedAt, Ip.
- Procedures:
  - `fin.sp_Voucher_Save` (create or change, one transaction): checks the version (RowVer), the date, the series and its number (counter with a lock, never reused), Dr = Cr, the ledgers (tenant's, active), the project per Track by; writes header, lines, postings, month-balance deltas and the audit snapshot. Returns Success / Message / Id / VoucherNo.
  - `fin.sp_Voucher_Cancel`: reason, status 3, postings and month balances taken away, audit X.
  - `fin.sp_Voucher_Get` (header, lines with ledger names, balances), `fin.sp_Voucher_List` (filters, keyset paging by SeqNo), `fin.sp_Voucher_Nav` (previous / next number in the series), `fin.sp_Voucher_History`.
  - `fin.sp_Ledger_Balance`: opening (fin.LedgerOpening) + month balances (+ the postings of the current month) for a ledger at a branch, for the line panel.
- MainDB 95: menu Finance › Vouchers › Journal (`/finance/vouchers/journal`) with View, Create, Edit and the fourth tick (Delete) as the Cancel right.

## API

- `GET api/finance/vouchers?type=5&from&to&search&cancelled&after` — the list.
- `GET api/finance/vouchers/{id}` — a voucher with its lines; `GET api/finance/vouchers/{id}/nav` — previous / next.
- `GET api/finance/vouchers/new?type=5` — the series of the user at the branch, the next number, the default date.
- `POST api/finance/vouchers` — save (Create or Edit right); `POST api/finance/vouchers/{id}/cancel` — cancel (the fourth tick, Delete).
- `GET api/finance/ledgers/{id}/balance` — the line panel.
- Every call is scoped to the tenant and the branch of the request; Finance off answers "Finance is not switched on".

## Tests

- Save: number from the series, never reused (also after a cancel); Dr ≠ Cr refused; one line refused; zero amount refused; another tenant's ledger refused; inactive ledger refused; date before books start refused.
- Edit: postings and month balances follow the change (old taken away, new added); version conflict refused with who changed it.
- Cancel: number kept, postings removed, month balances back to before, cannot edit afterwards.
- Month balances always equal the sum of the postings; total debit = total credit for every voucher.
- Manual number: a number already used in the series is refused.
- Order: Previous / Next by number in the series.
- Rights: no Create → save refused; no Cancel → cancel refused; owner always allowed.
