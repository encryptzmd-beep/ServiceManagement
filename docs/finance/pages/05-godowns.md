# Page 5: Godowns

TODO: F1.10 Godowns.
Mock: `docs/mockups/finance-godowns.html`.
Menu: Finance › Masters › Godowns. Who can do what:
- Owner and Accountant: create, alter and deactivate.
- Everyone with Finance: view.

Decided with the user (2026-12-19):
- Godowns belong to a **branch**. Each branch has exactly one **default** godown.
- Each branch has its own **In transit** godown. _(As built with page 43: no stock is booked in it. Goods on the way are worked out from the transfers and shown as a line of their own under the Stock Summary of the receiving branch.)_
- The Finance Settings switch **Multiple godowns** is off by default.
  - **Off:** all stock goes to the branch's default godown and vouchers show no godown column. This page lists the godowns, but New is switched off.
  - **On:** New is open on this page, and vouchers show a godown column (built with the voucher pages).

## Features

### Godowns (list)
- **Branch picker:** every branch of the tenant, opening on the head office. With one branch, it shows as plain text. (Like the other Finance pages; limiting Finance to the branches a user may work in is a separate Finance-wide task.)
- **List columns:** name, type, address (or "Branch address"), default ★, status.
- **Chips:** All · Own · System. Find on name and address. A "Show inactive" switch.
- **Keyboard:** ↑ ↓ move, Enter opens the godown in the side panel, Alt+N new, Ctrl+F find.
- 📱 **Cards:** name, type, ★ default.

### Godown (create / alter), in the side panel
- **Name**: required, up to 60 characters, unique within the branch (case ignored).
- **Type**: Main · Store · Shop · Production · Job worker.
- **Party ledger**: only for the Job worker type, and then required. It is the job worker's ledger, under Sundry Creditors or Sundry Debtors. It is used later by Job Work Out / In (ITC-04).
- **Address**: optional, up to 250 characters. Empty means the godown is at the branch address. The GSTIN and state always come from the branch.
- **Default godown for this branch**: ticking it moves the ★ from the old default.
- **Seeded godowns**:
  - **Main godown**: its name, type and address can change. It cannot be deactivated while it is the default.
  - **In transit**: fully locked (🔒). Nothing can be typed in or picked for it on a voucher; only branch transfers use it.
- **Deactivate, never delete**:
  - The default godown and In transit cannot be deactivated.
  - Once stock exists, a godown that still holds stock cannot be deactivated (checked with the stock pages).
- **Side card**: History (audit, field old → new).

### Keys
Alt+N new · Alt+E edit · Ctrl+A save · Alt+D deactivate · Esc discard · PgUp / PgDn previous / next godown · Ctrl+F find.

## Table design

The table is in the tenant database, schema `fin`. Scripts (additive and safe to re-run):
- `ProjectDB/68_Finance_Godowns.sql`: the table, procedures and seed. Built 2026-12-19.
- `MainDB/92_Finance_Godowns_Menu.sql`: the menu.

### fin.Godown

| Column | Type | Note |
|---|---|---|
| GodownId | INT IDENTITY PK | |
| CompanyId | INT | tenant |
| LocationId | INT | branch (dbo.Locations) |
| Name | NVARCHAR(60) | unique per branch (UX_fin_Godown_Name) |
| Kind | TINYINT | 1 Main, 2 Store, 3 Shop, 4 Production, 5 Job worker, 9 In transit (CHECK) |
| LedgerId | INT NULL | FK fin.Ledger; job worker's party ledger (Kind 5 only) |
| Address | NVARCHAR(250) NULL | empty = the branch address |
| IsDefault | BIT | one per branch (filtered unique index) |
| IsSystem | BIT | seeded Main godown and In transit |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt | | |
| RowVer | ROWVERSION | a save on an older copy is refused |

Filtered unique indexes:
- one default per (CompanyId, LocationId) WHERE IsDefault = 1;
- one In transit per (CompanyId, LocationId) WHERE Kind = 9.

### Setting
`fin.Setting` key `Stock.MultipleGodowns` (0 or 1, default 0), shown in Finance Settings › Inventory.

### Seed
`fin.sp_EnsureGodownDefaults` runs for each branch of each company. It creates:
- "Main godown" (Main, default, system);
- "In transit" (In transit, system).

Godowns that already exist are left alone. The seed runs at the end of the script and again when the page loads, so a new branch gets its godowns too.

All audit goes through `fin.MasterAudit` (entity Godown).

## API

- `GET api/finance/godowns`: every branch of the tenant with its godowns, and the Multiple godowns setting.
- `POST api/finance/godowns`: create, alter or deactivate, with `version`.
- History: `GET api/finance/audit/Godown?id=`.
- Rights: menu `/finance/masters/godowns`. Create is needed for a new godown; Edit for alter, deactivate and changing the default.
- The branch must be one of the tenant's (fin.sp_Godown_Save). Another tenant's branch or godown is refused.

## Tests

- **Seed:** run twice, every branch still has 1 Main godown (default) and 1 In transit. A renamed Main godown keeps its name.
- **Name:** unique per branch, case ignored; the same name in another branch is allowed.
- **Default:** a new default clears the old one, and one default always remains. The default cannot be deactivated.
- **In transit:** cannot be altered, deactivated or created by hand.
- **Job worker:** needs a party ledger; other types cannot have one.
- **New with the switch off:** refused ("Turn on Multiple godowns in Finance Settings").
- **Audit and versions:** every save writes a MasterAudit row. A save on an older copy is refused.
- **Other tenants:** another tenant's godown or branch is never read or changed.
