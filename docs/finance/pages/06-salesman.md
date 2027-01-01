# Page 6: Salesman

TODO: F1.13 Salesman.
Mock: `docs/mockups/finance-salesman.html`.
Menu: Finance › Masters › Salesman. Who can do what:
- Owner and Accountant: create, alter and deactivate.
- Everyone with Finance: view.

Decided with the user (2026-12-20):
- A salesman belongs to **one branch**. The name is unique within the branch. Someone who works for two branches is added in each.
- **Optional link to an ERP user.**
  - When the linked user makes a sales voucher, the salesman fills in by itself; it can be changed (built with the vouchers).
  - A user is linked to at most one salesman per branch.
  - Field staff with no ERP login are added without a link.
- **Targets and commission:** planned later; nothing for them now.

## Features

### Salesman (list)
- **Branch picker:** every branch of the tenant, opening on the head office. With one branch it shows as plain text. This is the same as Godowns.
- **List columns:** name, code, mobile, linked user (or "—"), status.
- **Filters:** Find on name, code, mobile and user. A "Show inactive" switch.
- **Keyboard:** ↑ ↓ move, Enter opens the salesman in the side panel, Alt+N new, Ctrl+F find.
- 📱 **Cards:** name and code, with the mobile on the right.

### Salesman (create / alter), in the side panel
- **Name**: required, up to 60 characters, unique within the branch (case ignored).
- **Code**: optional, up to 10 characters, upper case, unique within the branch. It is the short name shown on reports.
- **Mobile**: optional, 10 digits.
- **E-mail**: optional, checked for shape.
- **ERP user**: optional. A picker over the tenant's active users. A user already linked to another salesman of the same branch is refused.
- **Deactivate, never delete.** An inactive salesman is not offered on new vouchers; old vouchers keep the name.
- **Side card:** History (audit, field old → new).

### Keys
Alt+N new · Alt+E edit · Ctrl+A save · Alt+D deactivate · Esc discard · PgUp / PgDn previous / next salesman · Ctrl+F find.

## Table design

The table is in the tenant database, schema `fin`. Scripts (additive and safe to re-run):
- `ProjectDB/69_Finance_Salesman.sql`: the table and its procedures. No seed.
- `MainDB/93_Finance_Salesman_Menu.sql`: the menu.

### fin.Salesman

| Column | Type | Note |
|---|---|---|
| SalesmanId | INT IDENTITY PK | |
| CompanyId | INT | tenant |
| LocationId | INT | branch (dbo.Locations); never changes |
| Name | NVARCHAR(60) | unique per branch (UX_fin_Salesman_Name) |
| Code | NVARCHAR(10) NULL | unique per branch when given (filtered unique index) |
| Mobile | VARCHAR(10) NULL | |
| Email | NVARCHAR(120) NULL | |
| UserId | INT NULL | dbo.Users; one salesman per user per branch (filtered unique index) |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt | | |
| RowVer | ROWVERSION | a save on an older copy is refused |

All audit goes through `fin.MasterAudit` (entity Salesman). Vouchers will store SalesmanId (added with the vouchers).

## API

- `GET api/finance/salesmen`: every branch of the tenant, its salesmen, and the active users for the picker.
- `POST api/finance/salesmen`: create, alter or deactivate, with `version`.
- History: `GET api/finance/audit/Salesman?id=`.
- Rights: menu `/finance/masters/salesman`. Create is needed for a new salesman; Edit for alter and deactivate.
- The branch and the user must belong to the tenant (fin.sp_Salesman_Save).

## Tests

- **Name:** unique per branch, case ignored; the same name in another branch is allowed.
- **Code:** unique per branch when given; empty codes never clash.
- **Mobile and e-mail:** checked for shape.
- **User link:** a user is linked once per branch; the same user may be a salesman in another branch; another tenant's user is refused.
- **Branch:** a salesman stays in its branch.
- **Audit and versions:** every save writes a MasterAudit row; a save on an older copy is refused.
- **Other tenants:** another tenant's salesman or branch is never read or changed.
