# Page 7: Audit Trail (masters)

TODO: F1.16 Master audit screen.
Mock: `docs/mockups/finance-audit-trail.html`.
Menu: Finance › Audit › Audit Trail.

Decided with the user (2026-12-20):
- **The Owner always sees it.** Anyone else needs View on the new menu right **Finance Audit Trail** (Settings › Roles). Nobody has that tick by default.
- **Vouchers later.** This page shows master changes now. Voucher edits and deletes join the same page with the vouchers.

## Features

### The list (newest first)
- **Each row:**
  - date and time;
  - user;
  - master type (Setting, Branch, Cost centre, Project, Voucher series, Approval rule, Financial year, Group, Ledger, Unit, Godown, Salesman);
  - record name;
  - action (Created / Changed / Deactivated);
  - a short summary: the first changed field, "+ n more".
- **Filters:**
  - date range (default: the last 30 days; quick chips Today · 7 days · 30 days · This FY);
  - master type;
  - user;
  - action;
  - Find on the record name or a field.
- **Loading:** 100 rows at a time, with **Load more** (keyset on AuditId, fast on large data).
- **Excel and Print:** the rows as filtered. Print is inside the tenant letterhead.
- **Keyboard:** ↑ ↓ move, Enter opens the change, Ctrl+F find.
- 📱 **Cards:** record name and type, user and time, action pill.

### The change (side panel)
- **Heading:** record name, type, action, user, time and IP.
- **Field-by-field compare:** field, old value (struck through), new value.
- **Open record:** a link to the record's page (Ledgers and Groups open the record itself; the other pages open on their list; Settings open on its tab).
- **Other changes of this record:** its last 5 changes, each one click away.

### Toolbar
Print (Alt+P), Find (Ctrl+F), Previous / Next (PgUp / PgDn) move between changes. New, Edit, Save and Deactivate are off: the audit is read only.

## Table design

There is no new table; the page reads `fin.MasterAudit` (ProjectDB 62). Scripts (additive and safe to re-run):
- `ProjectDB/70_Finance_Audit_Trail.sql`:
  - index `IX_fin_MasterAudit_At (CompanyId, AuditId DESC)` that includes EntityName, EntityId, Action, UserId and At, for the newest-first list;
  - `fin.sp_MasterAudit_Search` (@From, @To, @EntityName, @UserId, @Action, @Search, @BeforeId, @Take). It returns each row with the record's name, looked up per master type.
- `MainDB/94_Finance_Audit_Trail_Menu.sql`: the menu `/finance/audit/trail` (Finance Audit Trail). Admin and CompanyAdmin get every right; nobody else gets any.

## API

- `GET api/finance/audit-trail?from=&to=&entity=&userId=&action=&search=&beforeId=&take=`:
  - returns the rows and `hasMore`;
  - needs View on `/finance/audit/trail`; the tenant admin always may.
- `GET api/finance/audit-trail/users`: the users who have changed a master, for the filter.
- The per-record History (`GET api/finance/audit/{entity}?id=`) stays as it is.

## Tests

- The search returns newest first, and pages with `beforeId` without gaps or repeats.
- Each filter works: date, type, user, action and find (on record name and on field text).
- The record name is found for every master type; a removed record shows the name its change carried with "(removed)", else "#id".
- Rights: without View on Finance Audit Trail the API refuses; the tenant admin always may.
- Another tenant's audit rows never come back.
