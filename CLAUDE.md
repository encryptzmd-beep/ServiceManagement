# Encryptz ERP: project rules

## VERY STRICT RULES: development flow (every task, in this order, no step skipped)

A task is **done** only when step 6 has passed. Passing tests or a clean build is not "done".

1. **Analyse, then wait for "go".** Before any code, every task (small fixes too, kept short), give the user:
   - **Requirement**: the request in two or three lines, as understood.
   - **Areas to change**: screens, components, APIs, services, procedures, tables, settings, docs, by name.
   - **Impact**: who and what else is affected (other screens, customer portal, mobile/390px, other roles, multi-tenant / multi-branch data, live clients NNV, existing data and accounts, performance).
   - **Risks**: what could break or go wrong (security, data loss, login or registration blocked, live-server changes, external services such as SMS or Google, cost), and how each is avoided or switched off.
   - **End-to-end test plan**: the user journeys that will be walked through in step 6.
   - **Questions**: only those that block the work.
   - **Mock screens** for a new page, or a page whose layout changes: a static HTML mock of every new or changed screen and step, in the project theme (navy #1b4a7a, sidebar #0f2d4a, red #d42b2b; no gradients, glass or blobs), at desktop width and at 390px phone width where the page must fit a phone. Save it in `docs/mockups/<page>.html` (self-contained, no `<script>`) and show screenshots of it. Revise the mock until the user approves it; the page is then built to match.
   Then wait for the user's "go" (and the mock approval, when there is a mock). No code before it.
2. **Build.** Write the code, plus the database script when data or procedures change (additive and safe to re-run; see "Live clients" below). New behaviour is off by default.
3. **Test.** Write or update the tests (backend `EncryptzTests`, UI `*.spec.ts`) and run them. All must pass.
4. **Apply to the dev environment.** Run every new or changed script on the **dev database** and set the settings the feature needs. Restart the API if its code changed.
   - Dev database (agreed 2026-12-10): **LocalDB `EZDEV_MainDB` + `EZDEV_PersonalDB`**, built and kept up to date by `node tools/dev-db/build-dev-db.js` (`--fresh`, `--settings-from-main`, `--mail-catcher`, `--sms on|off`). Its Platform settings are copied from the previous database with `--settings-from-main` (read only), so the dev API uses the real SMTP and SMS settings: real e-mails and SMS are sent. Run the API on port 5092 against it with the two connection strings shown at the top of that script and no `Tenant__SecretKey` override (the key in appsettings.json reads the copied secrets). For tests without real mail: `--mail-catcher` and `node tools/dev-db/mail-catcher.js` (127.0.0.1:2525). Never run anything on a live server (NNV) unless the user approves it explicitly for that run.
5. **Docs.** Update the schema workbook and System-Workflow.html (rules below).
6. **Verify end to end in the running app, always.** Open `http://localhost:4200` in the browser and walk through every journey of the step 1 test plan as a real user, from the first screen to the result (UI → API → database → back to the screen, for example: register → code → account in the database → sign in). Check the happy path, the refusals, the affected screens named under Impact, and the 390px phone width where the page must fit a phone. Take screenshots and compare them with the approved mock screens. Anything that cannot be checked is reported as not working yet.
7. **Report.** The first line of the reply is the status, one of:
   - `✅ Working: checked in the browser` (say what was checked), or
   - `❌ Not working yet: <the step still open and why>`.
   Then list what changed and what the user has to do. Never write "built", "done" or "complete" before step 6 has passed.
8. **Commit** only when the user asks: code, scripts, tests and both docs in one commit.
9. **Live deploy** is a separate step, only when the user asks for it. List the scripts to run, in order.

Replies to the user are in Malayalam; code, UI text and documents stay in English.
Replies are very short (finding + next step). Questions to the user are asked **one at a time**: ask one, wait for the answer, then the next. Never a numbered batch of questions.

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
- **Finance themes**: Finance has four themes (Navy default, Teal, Light, Dark; `finance-shell-component/_finance-theme.scss`, kept per person in MainDB 121). Finance styles use only the `var(--fin-*)` tokens, never a colour of their own; check every new Finance screen in all four. Red is for errors only. Prints stay black on white.
- **Automate**: prefer one tested, idempotent script over a list of manual steps.
- Never commit `EncryptzAPI/appsettings.json` (it holds secrets).
- UI tests: `NODE_OPTIONS=--no-experimental-webstorage npx ng test --watch=false --include "<glob>.spec.ts"`.
