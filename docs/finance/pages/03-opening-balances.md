# Page 3: Opening Balances

TODO: F1.15 Opening balances (ledgers, party bills). Stock openings come with Items (F3.4).
Mock: `docs/mockups/finance-opening-balances.html`.
Menu: Finance › Masters › Opening Balances. Who: Owner and Accountant (rights in Settings › Roles: Finance Opening Balances, Create / Edit); everyone with Finance can view.

## What it is for

Finance starts on the **books start date** (Finance Settings). Everything before that date is brought in as opening balances, once: what each account had on that day, per branch, and, where the ledger asks for it, per cost centre and project. Parties are brought in bill by bill (which invoices are still open, with due dates), so receivables, payables and ageing are right from day one. The total of all Dr must equal the total of all Cr; a difference is shown live and, until it is cleared, it sits in Suspense with a warning.

## Features

### Header strip (always visible)
- Books start date (from Finance Settings; a link to change it there).
- Branch picker: one branch, or "All branches" (read only, totals per branch).
- Three totals: **Total Dr**, **Total Cr**, **Difference**. Difference 0 is green; otherwise red with "goes to Suspense A/c" and which side is short.

### Tab 1: Ledgers (Alt+1)
- One grid of every active ledger, in Balance Sheet order by group (Liabilities, Assets), then Income and Expenses folded under "Profit & Loss ledgers" (rarely have openings).
- Columns: Ledger, Group, Split (Branch / Cost centre / Project), Opening amount, Dr / Cr, a "Bills" or "Split" link.
- Typing in the grid, like Tally: ↑ ↓ move, type the amount, **D** or **C** sets the side, Enter goes to the next row; Ctrl+A saves all changed rows at once; Esc discards.
- Search (Ctrl+F), group filter (the group search box), chips: All · With opening · Without opening · Parties · Bank & cash.
- Default side follows the group (assets and expenses Dr; liabilities, capital and income Cr), as on the ledger form.
- Rows that cannot be typed directly:
  - **bill-wise party**: the amount is the sum of its bills (Tab 2); the row shows "3 bills" and opens them with Enter.
  - **split ledger** (cost centre or project wise): the amount is the sum of its split rows; Enter opens the split panel.
- Opening Stock (Stock-in-Hand) shows "comes from stock openings (with Items)".

### Cost centre / project split (new, per ledger)
- A new setting on the ledger form: **Track by: Branch only / Cost centre / Project** (default Branch only). Project means cost centre too, since a project sits under a cost centre.
- When it is Cost centre or Project, the ledger's opening for a branch is entered as rows: cost centre (and project), amount, Dr / Cr. The branch total is their sum.
- Only active cost centres and projects of that branch are offered; the default cost centre / project ("General") is the first row.
- Party bills of such a ledger carry the cost centre / project too (each bill is one line in Tab 2 with its own cost centre / project).

### Tab 2: Party bills (Alt+2)
- Pick a party (search; only bill-wise parties are listed; parties with bills show their count).
- Grid of open bills on the books start date: Bill no, Bill date (on or before the books start), Due date (default bill date + the party's credit days), Cost centre / Project (when the party is split), Amount, Dr / Cr, Type (**Bill** or **Advance / On account**).
- Bill no is unique per party and branch. A bill dated after the books start is refused.
- Footer: total of the bills = the party's opening for that branch (Tab 1 shows the same).
- Quick add: Alt+N new line; Ctrl+D copies the line above with the next number.

### Tab 3: Stock (Alt+3)
- Greyed with "Comes with Items": item × godown × batch × serial, qty and rate (F3.4).

### Always
- Every change is recorded in History (who, when, ledger, branch, cost centre / project, bill, old → new).
- Print (Alt+P): the openings list or one party's bills, in the tenant letterhead with Dr / Cr totals and the difference.
- Excel export of the grid. Excel import comes with F7.2 / F7.4 (template with the same columns).
- Editable at any time by users with the right; once vouchers exist, a change shows "the opening changes the balances of every report from the books start".
- 📱 390px: Tab 1 as cards (ledger, amount, Dr/Cr; tap opens a sheet to type it); Tab 2 as bill cards.

## Table design (ProjectDB 64, additive)

`fin.Ledger` (new column)
| Column | Type | Note |
|---|---|---|
| TrackBy | TINYINT NOT NULL DEFAULT 0 | 0 Branch only, 1 Cost centre, 2 Project (project implies its cost centre) |

`fin.LedgerOpening` stays the **branch total** of a ledger (one row per ledger × branch, as today), so the ledger form, the list and the reports read one place. When a ledger is split or bill-wise, this row is written by the save procedure from the detail rows, never typed.

`fin.OpeningSplit` (new): the cost centre / project rows of a split ledger
| Column | Type | Note |
|---|---|---|
| OpeningSplitId | INT IDENTITY PK | |
| CompanyId, ProjectId, LocationId | INT | tenancy and branch (RLS) |
| LedgerId | INT FK fin.Ledger | |
| CostCentreId | INT FK fin.CostCentre | of the same branch |
| FinProjectId | INT NULL FK fin.Project | required when TrackBy = 2; its cost centre must match |
| Amount | DECIMAL(18,2) > 0 | |
| DrCr | CHAR(1) D/C | |
| CreatedBy/At, ModifiedBy/At, RowVer | | |
| unique | (CompanyId, LedgerId, LocationId, CostCentreId, FinProjectId) | |

`fin.OpeningBill` (new): open bills of a bill-wise party on the books start
| Column | Type | Note |
|---|---|---|
| OpeningBillId | INT IDENTITY PK | |
| CompanyId, ProjectId, LocationId | INT | |
| LedgerId | INT FK fin.Ledger | a bill-wise party |
| RefType | TINYINT | 1 Bill, 2 Advance / On account |
| BillNo | NVARCHAR(40) | unique per party and branch for RefType 1 |
| BillDate | DATE | ≤ books start |
| DueDate | DATE NULL | default BillDate + credit days |
| CostCentreId, FinProjectId | INT NULL | when the party is split |
| Amount | DECIMAL(18,2) > 0 | |
| DrCr | CHAR(1) | |
| Notes | NVARCHAR(200) NULL | |
| CreatedBy/At, ModifiedBy/At, RowVer | | |

Procedures: `fin.sp_Opening_List` (grid for a branch, with totals and difference), `fin.sp_Opening_Save` (changed rows as JSON, one transaction, audit, rewrites the branch totals), `fin.sp_OpeningBill_List` / `fin.sp_OpeningBill_Save`, `fin.sp_OpeningSplit_List` / `fin.sp_OpeningSplit_Save`. Bills and splits later become the first rows of fin.BillRef and the posting tables when vouchers come.

MainDB 89: menu row `/finance/masters/openings` (Finance Opening Balances) for rights, as script 88.

## Not in this page
- Stock openings (with Items, F3.4). Excel / Tally import (F7.2, F7.4). The Gateway warning tile (with the Gateway).
