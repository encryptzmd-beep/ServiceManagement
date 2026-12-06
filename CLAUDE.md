# Encryptz ERP: project rules

## VERY STRICT RULES: documentation (never skip, never postpone)

Two documents are part of every change. A change is **not finished** until they are updated **in the same commit** as the code. This applies to every task, however small, and is checked automatically (see "Enforcement").

### Rule 1: database schema (`docs/Database-Schema.xlsx`)

The complete schema of all three databases (MainDB, ProjectDB = company database, PersonalDB): every table, column, relation, index and procedure, with descriptions.

- It is **generated** from the SQL scripts in `EncryptzAPI/Database`. Never edit the workbook by hand.
- Whenever a SQL script is added or changed:
  1. Add or update the description of every new or changed table and column in `tools/schema-doc/notes.json` (`"_"` = what the table holds).
  2. Run `node tools/schema-doc/build-schema-doc.js` (needs sqlcmd and LocalDB; builds throw-away `EZDOC_*` databases on `(localdb)\MSSQLLocalDB`, never a live server).
  3. Commit `docs/Database-Schema.xlsx`, `docs/Database-Schema.json` and `docs/schema-doc.hash` with the script.
- A new MainDB script that must not run on a fresh build (precheck, rollback) goes into `SKIP_MAIN` in the generator.

### Rule 2: system workflow (`docs/System-Workflow.html`)

How the system works, screen by screen, for training new staff and for testing.

- Whenever a screen, step, status, role, permission, setting or rule is added or changed, update the section it belongs to (add a section for a new module) and its **Test** checklist.
- A new section needs an `id` and a `data-app` (the application tab it is listed under: General, Operations, Sales, Supply Chain, CRM, Job Consultancy, Job Portal, Wallet, Platform console); checked by `PlatformDocsTests`.
- Add a line to the **Change log** at the end (date, what changed).
- Write for a new staff member: plain words, the order things happen in, what to check. No code.
- Self-contained HTML, no `<script>` (it is shown in a sandboxed frame).

Both documents are kept in git under `docs/` and shown to every platform user in the platform console: **Documentation** (`/platform/docs`, API `api/sa/docs`).

### Enforcement

- `EncryptzTests/PlatformDocsTests.cs` fails when the schema workbook does not match the scripts (`build-schema-doc.js --check`).
- A Stop hook (`.claude/settings.json`) runs the same check and reminds about the workflow document when code changed without it.

## Other standing rules

- **Live clients (NNV) first**: database scripts only add (new tables, columns, procedures) and are safe to re-run; new behaviour is off by default; no forced logout.
- **Platform quality bar**: security, multi-tenancy (CompanyId / ProjectId / LocationId on every business row and query), multi-branch, performance, responsive (technician, customer portal and quick-complaint pages fit a 390px phone).
- **UI**: match the existing theme (navy #1b4a7a, sidebar #0f2d4a, red #d42b2b); no gradients, glass or blobs.
- **Automate**: prefer one tested, idempotent script over a list of manual steps.
- Never commit `EncryptzAPI/appsettings.json` (it holds secrets).
- UI tests: `NODE_OPTIONS=--no-experimental-webstorage npx ng test --watch=false --include "<glob>.spec.ts"`.
