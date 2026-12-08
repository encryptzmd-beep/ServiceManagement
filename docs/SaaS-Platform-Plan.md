# SaaS Platform Plan

Status: Phases 1 to 7 built · 2026-12-08

This plan turns Platform Admin into the foundation for many products, plans and tenants:
a separate platform login, product plans with trials, user licenses, sales partners,
tenant creation from the platform, operations (dashboard, extend, suspend, payments),
company database script management, tenant delete, broadcasts and ads.

---

## 1. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Platform login | Separate `PlatformUsers` table, own JWT (issuer, audience, key), own `/platform` login, OTP on every login |
| 2 | Platform rights | Admin has every permission. A normal platform user gets permissions one by one |
| 3 | Payment | Recorded by a platform user (UPI / bank reference) and a GST invoice is raised. Online gateway later |
| 4 | User license | One platform-wide price. One license opens every app the tenant subscribes to, as far as the tenant admin's rights allow |
| 5 | Expiry | Trial or paid period ends → grace days → the product drops to its Free plan. No data is lost |
| 6 | Ads | Google AdSense on Free plans, in fixed slots only. Never over a form, in a popup, in print or blocking work |
| 7 | Scripts | Company databases only. A script must succeed on a test company database before it can be published |
| 8 | Tenant delete | Backup, verify the backup, then drop at once |
| 9 | Broadcasts | In-app only |
| 10 | Existing tenants | Start as **Unassigned** (nothing is enforced); a platform user sets each one's plans by hand |
| 11 | Tenant admin when created from the platform | Owner's e-mail / mobile. An existing user becomes admin at once; otherwise a one-time, expiring invite link and the owner sets the password |
| 12 | Sales partners | A master only, no commission |
| 13 | Partner on a tenant | Required. A system partner **Direct** for self sign-up; a partner's referral link sets that partner. Changes are kept as history |

Default for every new subscription: one included user. More users need user licenses.

---

## 2. Principles (apply to every phase)

**Live clients come first (NNV and every tenant already in use)**
- No release may stop, slow down or sign out a live client, or change what its users see, until a platform user decides to change that tenant.
- Database scripts are additive only: new tables, new nullable or defaulted columns, `CREATE OR ALTER` with the same parameters and result columns (new parameters always have defaults). No column is dropped or renamed while the old API version can still be running.
- Existing tenants start as **Unassigned**: no limits, no expiry, no ads, no forced logout.
- Each phase ships behind a `PlatformSettings` switch that is off by default. It is turned on after it has been checked on a copy of NNV's databases.
- Old and new paths run side by side during a cutover (old platform admin route, old tenant tokens, file-based provisioning). An old path is removed only after the new one is confirmed in production.
- Every MainDB and ProjectDB script is first run on a restored copy of NNV's databases. Company database scripts reach NNV only through the Phase 5 runner, or by hand in SSMS until then, never automatically on deploy.
- Deploys happen outside NNV's working hours, with a tested rollback: the previous API build, plus a script that undoes or a note that the old API ignores the change.

**Security**
- Platform and tenant tokens can never be used for each other's APIs (different audience and signing key; checked by policy on every controller).
- Every platform endpoint has a permission attribute. No endpoint relies on the UI hiding a button.
- Sensitive actions (suspend, delete, script publish / run, plan and price changes, platform users) ask for the OTP again ("step-up", valid 5 minutes).
- Every platform change writes an append-only audit row (who, what, before, after, IP).
- Secrets leave `appsettings.json`: user-secrets in development, environment variables / server configuration in production. Keys that were committed are rotated.
- Security headers: CSP, HSTS, `frame-ancestors`, `Referrer-Policy`, `X-Content-Type-Options`.

**Multi-tenancy and multi-branch**
- MainDB holds the catalogue, subscriptions, licenses, partners, audit and script registry. Company data stays in each company database.
- Limits are checked in one entitlement service, not in each controller.
- Branch limits come from plan features (`MaxBranches`). Branch access per user stays as today.

**Database**
- New scripts follow the existing style: numbered, re-runnable, a guard block at the top, `CREATE OR ALTER`, no `USE`.
- Script numbers are taken in order when a phase is built (the numbers below were the plan; 42–45 went to Phase 1 and other work). Next: MainDB `47_…`, ProjectDB `53_…`.
- Business dates (trial end, expiry) are `DATE`. Timestamps follow the current convention (IST via `DATEADD(MINUTE, 330, GETUTCDATE())`).
- History tables are append-only. Prices and invoices are never edited once used; a new row replaces them.
- `ROWVERSION` on master rows that two platform users may edit at once (plans, scripts, partners).
- Every list query has a supporting index and keyset or bounded paging.

**Performance**
- The entitlement snapshot is cached per company in memory with a version stamp. Any change bumps `Companies.EntitlementVersion`.
- Long work (provisioning, script runs, expiry sweeps, backups) runs in background services, never in the request.

**UI**
- Platform screens follow the existing design direction: no gradients, glass or decorative blobs.
- The dashboard, tenant list and tenant detail screens work at 390 px width. The Create Tenant wizard stacks its steps on a phone.

---

## 3. Phases

| Phase | Scope | Depends on |
|---|---|---|
| 1 | Security foundation: platform users, permissions, login, audit, JWT fixes, secrets | none |
| 2 | Catalogue and partners: plans, prices, features, license price, sales partners | 1 |
| 3 | Subscriptions, licenses, enforcement, Create Tenant, self sign-up | 2 |
| 4 | Operations: dashboard, extend, suspend, manual payments, GST invoices | 3 |
| 5 | Company database script management | 1 |
| 6 | Tenant delete, broadcasts, maintenance banner, ads | 3 (ads), 1 (others) |
| 7 | Support and health: support access, tenant health, backups and restore, error monitoring, onboarding checklist, support tickets | 3 |

Phase 5 can run in parallel with phases 2 to 4.

Extras chosen on 2026-12-05 and where they go:

| Feature | Phase |
|---|---|
| Feature rollout per tenant (beta flags) | 3, as part of the entitlement snapshot |
| Tenant billing page and in-app upgrade request | 4 |
| Maintenance mode / banner | 6, with broadcasts |
| Support access, tenant health and usage, scheduled backups and restore, error and alert monitoring, onboarding checklist, support tickets | 7 |

---

## Phase 1: Security foundation

### Database (MainDB `42_Platform_Users.sql`)
- `PlatformUsers`: Id, FullName, Email (unique), Mobile, PasswordHash (BCrypt), IsAdmin, IsActive, FailedLoginCount, LockedUntil, LastLoginAt, PasswordChangedAt, CreatedBy, CreatedAt, RowVersion.
- `PlatformPermissions`: PermissionKey (PK), Name, GroupName, IsSensitive. Seeded:
  `tenants.view`, `tenants.create`, `tenants.edit`, `subscriptions.extend`, `subscriptions.change`, `tenants.suspend`, `tenants.delete`, `tenants.support`, `support.tickets`, `payments.record`, `invoices.view`, `plans.manage`, `partners.manage`, `scripts.edit`, `scripts.publish`, `scripts.run`, `broadcasts.send`, `ads.manage`, `platformusers.manage`, `audit.view`, `settings.manage`.
- `PlatformUserPermissions`: PlatformUserId, PermissionKey, GrantedBy, GrantedAt. Admins need no rows.
- `PlatformSessions`: refresh token hash, PlatformUserId, IP, UserAgent, CreatedAt, ExpiresAt, RevokedAt, ReplacedBy.
- `PlatformAuditLog` (BIGINT id): At, PlatformUserId, Action, EntityType, EntityId, CompanyId, BeforeJson, AfterJson, Ip, CorrelationId. A trigger refuses UPDATE and DELETE.
- `PlatformSettings` additions: `PlatformIpAllowList` (empty = any), `PlatformSessionMinutes`.

### API
- A second JWT scheme, `Platform`, with its own issuer, audience and key. Access token 15 minutes; refresh token rotated on every use and revoked on logout or password change.
- Login: password → e-mail OTP → tokens. Lock for 15 minutes after 5 failures. Rate limit per IP and per e-mail.
- `[PlatformPermission("key")]` attribute, plus `[StepUp]` for sensitive keys.
- Tenant JWT: new tokens carry an issuer and audience ([Program.cs:128](../EncryptzAPI/Program.cs#L128)). For one token lifetime, tokens without them are still accepted, so no live user is signed out. After that, validation is switched on by a setting.
- `PlatformController` moves to the `Platform` scheme. `PlatformUnlockedAttribute` and the `Users.RoleId = 'Admin'` route are retired after cutover.
- Audit writer: one service called inside each platform procedure's transaction (the procedure writes the row) so an audit row cannot be lost.

### UI
- `/platform/login` (separate from the tenant login), Platform Users screen with a permission checklist, own profile and password change, audit log viewer with filters.

### Cutover
1. Run the script; it creates no users.
2. A one-off command creates the first platform admin from configuration (e-mail only) and sends an invite to set a password.
3. Existing `Admin` users are invited the same way. After everyone has logged in, the old route is switched off by a setting, then removed.

### Status (2026-12-07): done
- Platform users, permissions, OTP login, step-up, audit log: MainDB 42; old administrators copied in: MainDB 43.
- The old Platform Admin moved into the console; the old route stays on until `PlatformAdmin:LegacyConsole = false` is set on the server (after every administrator has signed in to the console). Its code is removed in a later release, after that.
- Secrets: `appsettings.json` is out of git (`appsettings.Example.json` lists the settings; user-secrets in development). Keys rotate without signing anybody out: `Jwt:PreviousKeys`, `Tenant:PreviousSecretKeys`, `TenantSecretRotationWorker` and MainDB 45, driven by `tools/secrets/rotate-keys.js`. The keys that were in git must be rotated on the server, and the SQL and SMTP passwords changed where they live.

**Done when:** a tenant token gets 401 on every `/api/platform/*` endpoint and a platform token gets 401 on every tenant endpoint (automated test); every platform write has an audit row; no secret is left in `appsettings.json`.

---

## Phase 2: Catalogue and partners

### Database (MainDB `46_Plans_And_Partners.sql`)
- Products stay in `dbo.Modules` (commercial applications).
- `Plans`: PlanId, ModuleId, PlanCode, PlanName, SortOrder (tier), Description, IsFree, IsDefaultTrial, TrialDays, GraceDays, IncludedUsers (default 1), ShowAds, IsPublic, IsActive, RowVersion.
  - Filtered unique index: exactly one active `IsFree` plan per product (needed for the downgrade), and at most one `IsDefaultTrial`.
- `PlanPrices`: PlanId, BillingCycle (Monthly, Quarterly, HalfYearly, Yearly), Price, GstPercent, EffectiveFrom, EffectiveTo. Never updated after use; a new row ends the old one.
- `ModuleFeatures`: ModuleId, FeatureKey, Name, ValueType (Flag, Limit). Examples: `MaxBranches`, `MaxCustomers`, `CustomerPortal`, `WhatsAppShare`.
- `PlanFeatures`: PlanId, FeatureKey, Value. A missing row means off / 0.
- `UserLicensePrices`: BillingCycle, Price, GstPercent, EffectiveFrom, EffectiveTo (platform-wide).
- `SalesPartners`: PartnerId, PartnerCode (unique), PartnerName, ContactPerson, Mobile, Email, GSTIN, Address, City, State, ReferralCode (unique, random), IsSystem, IsActive, RowVersion. Seeded: **Direct** (`IsSystem = 1`, cannot be deactivated).
- `Companies` + `PartnerId` (backfilled to Direct, then NOT NULL), `CompanyPartnerHistory` (CompanyId, OldPartnerId, NewPartnerId, ChangedBy, ChangedAt, Reason).

Plan names and the number of plans are data. The starting set per product: Free, Ad-free (same features, `ShowAds = 0`), Professional, Enterprise.

### API and UI
- Products → Plans editor (features, prices with history), User License Price, Sales Partners master (list, add, edit, deactivate, copy referral link).
- Permissions: `plans.manage`, `partners.manage`.

### Status (2026-12-08): built
- MainDB 46: plans, prices with history, features, user license price, sales partners (Direct seeded), `Companies.PartnerId` (NOT NULL, default Direct through `fn_SalesPartner_DirectId`, so the existing inserts need no change), `CompanyPartnerHistory`. Every save writes its audit row in its own transaction; plans and partners carry a row version.
- Seed: a Free plan (1 user, ads, `MaxBranches` 1) and the feature `MaxBranches` for each commercial product.
- Console: Plans and prices (`/platform/plans`, step-up on every change) and Sales partners (`/platform/partners`, copy referral link `/register?partner=CODE`).
- Left for Phase 3: changing a company's partner (tenant detail; the history table is ready), reading the partner code at sign-up, and the paid plans and prices themselves (entered by the platform team). The partner link is `?partner=` because `?ref=` is already the wallet invite of the register page.

**Done when:** each released product has its plans set up, a Free plan exists for each, and partners can be maintained.

---

## Phase 3: Subscriptions, licenses, enforcement, tenant creation

### Database (MainDB `47_Subscriptions.sql`)
- `Companies` + `Status` (Provisioning, Active, Suspended, Deleting, Deleted, DeleteFailed; `IsActive` kept in step), `BillingState` (Unassigned, Managed), `EntitlementVersion INT`.
- `CompanySubscriptions`: SubscriptionId, CompanyId, ModuleId, PlanId, State (Trial, Active, Grace, Free, Cancelled), BillingCycle, StartDate, TrialEndsOn, PeriodEndsOn, GraceEndsOn, RowVersion. Unique (CompanyId, ModuleId) where State ≠ Cancelled. Indexes on (State, PeriodEndsOn) and (State, TrialEndsOn).
- `SubscriptionEvents` (append-only): Created, TrialStarted, Activated, Renewed, Extended, PlanChanged, EnteredGrace, DroppedToFree, Cancelled, with old / new plan and dates, reason and actor.
- `CompanyLicenses`: CompanyId (PK), PurchasedUsers, ValidUntil, RowVersion. `LicenseEvents` for each purchase, extension or reduction.
- `CompanyModules` stays the access switch the current procedures read. The subscription procedures keep it in step in the same transaction, so the existing access code does not change.

### Rules
- Licensed users = largest `IncludedUsers` among the tenant's active subscriptions + `PurchasedUsers` while `ValidUntil` is not past.
- Adding or activating a member locks the `CompanyLicenses` row (`UPDLOCK`) and refuses when the count would exceed the licensed users (no race between two admins).
- Over the limit after a downgrade or expiry: nobody is deactivated automatically. Only tenant admins can sign in until the admin deactivates enough users; the app tells them how many.
- Unassigned tenants: no limits, no expiry, no ads. They show in a dashboard list until a plan is set.

### Enforcement
- `EntitlementService` loads one snapshot per company from `sp_Company_GetEntitlement` (status, each product's plan / state / features, licensed and used users, `ShowAds`), cached with `EntitlementVersion`.
- It runs right after `TenantResolutionMiddleware`. A suspended or deleting tenant gets a clear response (HTTP 423 with a message); a product outside the subscription gets 403 through the existing `ModuleAccess`.
- Feature limits (for example `MaxBranches`) are checked by the save procedures through one function, `dbo.fn_Company_FeatureValue`.
- `SubscriptionSweepWorker` (daily, and on start): Trial / Active past the end date → Grace; Grace past `GraceEndsOn` → Free. It posts in-app reminders to tenant admins 7, 3 and 1 day before an end date. It is idempotent: running twice changes nothing.

### Feature rollout per tenant
- `FeatureFlags`: FlagKey, Description, DefaultOn, IsActive. `CompanyFeatureFlags`: CompanyId, FlagKey, IsOn, SetBy, SetAt.
- The flags are part of the entitlement snapshot. API: `IEntitlementService.IsOn(flag)`. UI: the flags come with the session, and a directive hides what is off.
- A new feature ships with its flag off. It is turned on for a test tenant, then a few tenants, then everyone (`DefaultOn`). NNV gets it last unless asked for.
- Permission: `settings.manage`. Every change is audited.

### Create Tenant (platform)
A wizard with these steps:
1. Company
2. Partner (required)
3. Owner (e-mail / mobile)
4. Products and plan (trial or paid, cycle)
5. User licenses
6. First branch
7. Database server

- `sp_Platform_CreateTenant` does everything in one transaction, with an idempotency key so a double click creates one tenant: the company (`Status = Provisioning`), the partner, the owner as admin when the user exists, or an `Invitations` row (token stored as a hash, valid 72 hours, single use), the subscriptions, the licenses and the first branch.
- It then queues the existing `ProvisioningQueue`. The screen shows provisioning progress and a retry for a failed run.

### Self sign-up
- The partner comes from the referral code in the link, otherwise Direct.
- The chosen product starts on its `IsDefaultTrial` plan, otherwise its Free plan, with one user.

### UI
- Tenant detail: subscriptions with state and dates, licenses (used / licensed), partner with history, events timeline.
- Tenant side: a Subscription page for the tenant admin, read-only for now (plan, end date, users used / licensed).

**Done when:**
- A tenant created from the platform works end to end through the owner's invite.
- The license limit holds under two concurrent adds (test).
- The sweep moves Trial → Grace → Free on the right dates (tests).
- Unassigned tenants are untouched.

### Status (2026-12-08): built
- MainDB 47 (re-runnable; run after 45 and 46): `Companies.Status` / `BillingState` / `EntitlementVersion`, `CompanySubscriptions`, `SubscriptionEvents`, `CompanyLicenses`, `LicenseEvents`, `SubscriptionReminders`, `FeatureFlags`, `CompanyFeatureFlags`, `TenantOwnerInvites` (token stored as SHA-256), `TenantCreateRequests` (idempotency key). Every company starts Unassigned and Active.
- Master switch: `PlatformSettings.SubscriptionEnforcement`, seeded **0**. While 0 nothing is limited, the sweep does nothing and sign-ups are not put on plans; the console screens work, so plans can be set up first. Even at 1 only Managed tenants are limited.
- Users: trigger `TR_CompanyUsers_LicenseLimit` (one `sp_getapplock` per company, then a count) refuses one active user more than licensed with THROW 51010 (51011 when the lock is not taken); `DatabaseLimitMiddleware` turns them into HTTP 409 with code `LIMIT`. Every insert path is covered without changing the existing procedures. Over the limit: `EntitlementMiddleware` (after tenant resolution) answers 423 `USER_LIMIT` for non-admins; a suspended tenant gets 423 `TENANT_SUSPENDED`. `/api/auth` and `/api/company/entitlement` stay open.
- Branches: `PlatformService.SaveLocation` checks `fn_Company_FeatureValue(CompanyId, 'MaxBranches')` when a branch is made active.
- Snapshot: `EntitlementService`, in-process cache of 30 seconds, dropped at once on every console change and by the sweep.
- Sweep: `SubscriptionSweepWorker` runs `sp_Subscription_Sweep` every hour (first run two minutes after start): Trial / Active past end → Grace, Grace past end → Free; reminders 7, 3 and 1 days before, once each, linking to `/company/subscription`.
- Console: Subscriptions (`/platform/tenants`, tenant detail), Create tenant (`/platform/tenants/new`, seven steps, owner invite e-mail valid 72 hours, resend), Feature flags (`/platform/flags`). Plans, users, billing state, create and flags ask for the e-mailed code.
- Company side: Users & Roles › Subscription (`/company/subscription`, read-only), the owner invite page (`/owner-invite?token=`), the partner code of `/register?partner=` kept 30 days in the browser and sent once with Create Company, and a toast for 423 / 409 `LIMIT`.
- Not yet: a UI directive that hides features by flag (the flags are already in `api/company/entitlement`); the company-side invitation and technician-user procedures show their own general message instead of the license message when the limit refuses them.
- Next script numbers: MainDB 48, ProjectDB 53.

---

## Phase 4: Operations

- **Dashboard**: one procedure returns all result sets.
  - Tiles: active tenants, trials ending in 7 days, in grace, dropped to Free this month, due this month, unassigned, suspended, provisioning failed.
  - Lists behind each tile, filtered by partner, product and plan.
- **Extend**: new end date or + days, reason required (`subscriptions.extend`); writes a `SubscriptionEvent` and an audit row.
- **Change plan**: upgrade or downgrade per product (`subscriptions.change`).
- **Suspend / reactivate**: reason required, step-up OTP. A suspension revokes the tenant's sessions and logins show the reason.
- **Manual payment** (MainDB `48_Platform_Billing.sql`):
  - `PlatformPayments`: CompanyId, PartnerId (snapshot), Amount, Mode, Reference, PaidOn, RecordedBy.
  - `PlatformPaymentLines`: what was bought, either a subscription period or licenses. Recording a payment extends the matching periods in the same transaction.
- **GST invoice**:
  - `PlatformInvoices` and lines with its own number series. Seller GSTIN and state come from `PlatformSettings`; CGST + SGST or IGST is chosen by the tenant's state. Printable / PDF.
  - Invoices are immutable; a correction is a credit note (later).
- **Tenant billing page**: the tenant admin sees plans, end dates, users used / licensed, payment history, and downloads invoices (own company only).
- **In-app upgrade request**: "Upgrade" and "Add users" buttons on the tenant side create an `UpgradeRequests` row (product, wanted plan or users, note). It shows on the platform dashboard and as an in-app notice to platform users who have `subscriptions.change`. It is closed when the payment is recorded.
- **Gateway later**: payments go through an `IPaymentProvider` interface so Razorpay can be added without changing the billing tables.

**Done when:** the dashboard opens in under a second with 5,000 tenants of test data, and every extend / payment shows in the tenant timeline and the audit log.

### Status (2026-12-08): built
- MainDB 48 (re-runnable; run after 47): `Companies` + `SuspendReason`, `SuspendedAt` and the buyer details of the last payment (`BillingName`, `BillingGstin`, `BillingStateCode`, `BillingAddress`); `CompanyStatusEvents`, `PlatformBillingProfile` (one row: seller name, GSTIN, state, address, SAC 997331, prefix EZ), `PlatformInvoiceSeries` (per financial year), `PlatformPayments` (`RequestKey` makes a double save record once), `PlatformPaymentLines`, `PlatformInvoices` and lines (seller and buyer copied at issue), `UpgradeRequests`. `sp_Company_GetEntitlement` also returns the suspend reason.
- Dashboard: `sp_PlatformDashboard` (tiles, by partner / application / plan, plus received this month) and `sp_PlatformDashboard_List` (up to 500 tenants of a tile). Measured on LocalDB with 5,005 tenants: 233 ms on a cold plan, 32 ms after; each list 0 to 148 ms.
- Extend (`subscriptions.extend` + code): Trial, Active or Grace only; Grace goes back to Active (Trial if never paid); a trial at most a year. Writes an `Extended` subscription event and `subscription.extend` in the audit log.
- Suspend / reactivate (`tenants.suspend` + code): `Status` and `IsActive` kept in step, reason required, `CompanyStatusEvents` and `tenant.suspend` / `tenant.reactivate` audit rows. Users get 423 `TENANT_SUSPENDED` with the reason within the 30-second cache. Sessions are **not** revoked (no forced logout, as for every change); the gate refuses every request instead.
- Payment (`payments.record` + code): `sp_PlatformPayment_Record` in one transaction: invoice number (`EZ/2627/00001`, UPDLOCK on the series), GST per line rounded to the paisa (CGST + SGST within the seller's state, IGST outside), plan lines set the subscription Active until the line's end (event Activated / PlanChanged / Renewed, application switched on), a Users line sets the **total** extra users and their valid-until (license event), the company becomes Managed, an upgrade request is closed as Done, audit `payment.record`. `IPaymentProvider` with `ManualPaymentProvider` is the seam for a gateway.
- Console: Billing › Dashboard, Payments and invoices (with Seller details, `settings.manage` + code), Upgrade requests; on the tenant: Extend, Status, Payments, Upgrade requests; Record payment (`/platform/tenants/:id/payment`), and the invoice to print (`/platform/invoice/:id`, no sidebar).
- Company side: Subscription tab › Upgrade plan / Add users (company administrators of Managed companies; one open request per kind and application) and Invoices; `/company/invoices/:id` prints one (own company only, checked in the procedure).
- Not yet: the in-app notice to platform users for a new upgrade request (it shows on the Dashboard tile and the Upgrade requests list instead); credit notes; PDF download other than the browser's print to PDF.
- Next script numbers: MainDB 49, ProjectDB 53.

---

## Phase 5: Company database script management

### Database
- MainDB `46_Db_Scripts.sql`:
  - `DbScripts`: ScriptId, ScriptKey (for example `PDB-042-Schema-History`), Title, Description, Body, Checksum (SHA-256), Status (Draft, Published, Retired), RunOrder, CreatedBy/At, PublishedBy/At, RowVersion.
  - `DbScriptRuns`: ScriptId, Checksum, Mode (Test, Selected, AllPending), RequestedBy, At.
  - `DbScriptRunTargets`: RunId, CompanyId, Status (Queued, Running, Succeeded, Failed, Skipped), StartedAt, FinishedAt, DurationMs, Error.
  - `Companies` + `IsTestDatabase`.
- ProjectDB `42_Schema_History.sql`: `dbo.SchemaHistory` (ScriptKey, Checksum, AppliedAt, AppliedBy, DurationMs) in every company database, with baseline rows for scripts 01–41.

### Rules
- A draft can be edited or deleted. A published script cannot be edited: a fix is a new script. A script that has run anywhere is retired, never deleted.
- **Publish gate**: a successful Test run of the same checksum on a database marked `IsTestDatabase` (`scripts.publish`, step-up).
- **Run** (`scripts.run`, step-up): on selected companies or on every company where the script is pending. The runner skips a database where `SchemaHistory` already has the key with the same checksum, and refuses one where the checksum differs.
- **Checks before saving**: refuse `USE`, `DROP DATABASE`, `xp_cmdshell`, `OPENROWSET`, and references to MainDB or other databases.

### Runner
- `ScriptRunWorker` (background): splits on `GO` (reusing the provisioning code) and runs up to 4 databases at a time with a command timeout.
- It has a "stop after first failure" option. Live progress is pushed over SignalR (the existing `Hubs`), and every result is stored per database.

### Provisioning
- New company databases get the baseline and then every published script in `RunOrder`, so provisioning no longer depends on the list of files in `EncryptzAPI.csproj`.
- The current files 01–41 are imported once as published records.

### UI
- Scripts list (status, pending count), editor with a monospace view, Test run, Publish, Run with a company picker (filter by product / plan / partner), and a run screen with per-database results and errors.

**Done when:** a script published on the test database reaches every company database from the screen, a re-run changes nothing, and a new tenant's database matches an older one script for script.

### Status (2026-12-08): built
- MainDB 49 (re-runnable; run after 48): `Companies.IsTestDatabase`, `DbScripts` (key = file name without .sql, e.g. `54_Schema_History`; the number is `RunOrder`; Source File or Console), `DbScriptRuns` (with `StopOnFailure`, `StopRequested`, `WorkerId`, `HeartbeatAt`), `DbScriptRunTargets`, `CompanyDbScripts` (the main database's copy of which company has which script, for the pending counts), permission `scripts.view`, `fn_DbScript_TargetCompanies` (Ready companies with a database, not Deleting / Deleted).
- ProjectDB 54: `dbo.SchemaHistory` (ScriptKey, Checksum, AppliedAt, AppliedBy, DurationMs, Source) with Baseline rows (no checksum) for 10 to 53, only on a database that has 53. Run by hand it records itself as Manual; the runner and provisioning record it themselves (`APP_NAME()`).
- Deviations from the plan above:
  - The script files stay in git and ship with the API; **Import** brings them into the registry (10 to 53 as Published baseline, 54 and later as Drafts to test). A changed shipped file is shown as Changed, never re-imported.
  - Baseline is 10 to 53 (01 to 09 are part of `New_Tenant_Database.sql`).
  - Live progress is read every 2 seconds by the run page (no SignalR).
  - Test databases are chosen on the Company scripts page (`tenants.database` + code).
  - Safety checks also refuse `ALTER/CREATE DATABASE`, `OPENDATASOURCE/OPENQUERY`, `sp_configure`, `BACKUP/RESTORE`, logins, server roles, linked servers and `EXEC … AT`; comments and quoted text are not checked.
- Runner: `DbScriptRunWorker` (hosted, polls every 5 seconds) claims a run (`READPAST`), 4 databases at a time, heartbeat every 30 seconds; a run silent for 2 minutes is taken over by another API process. Per database: checks `DB_NAME()`, reads `SchemaHistory` (skip same checksum or baseline, refuse another version; a test run may re-run a changed draft), runs batch by batch (300 s each), records the history. Unpooled connection named "Encryptz script runner"; the password never appears in a message.
- Provisioning: a new database runs the shipped files, records them in its history, then runs every published registry script it does not have; the result is mirrored to `CompanyDbScripts`. A published script that fails on a new database fails its build with the script and batch named (Retry in Tenants); when the registry cannot be read, the database is built from the files alone.
- Console: Databases › Company scripts (`/platform/scripts`), the script (`/platform/scripts/:id`, `/new`), the run (`/platform/scripts/runs/:runId`).
- Server steps: run MainDB 49; deploy the API; Company scripts › Import; mark a test company; Test run 54, Publish, Run on every company without it.
- Next script numbers: MainDB 50, ProjectDB 55.

---

## Phase 6: Delete, broadcasts, ads

### Tenant delete (`tenants.delete`, step-up OTP, type the company code)
1. Set `Status = Deleting`, block logins and revoke sessions.
2. `BACKUP DATABASE … WITH CHECKSUM` to the configured backup folder (outside the web root).
3. `RESTORE VERIFYONLY`.
4. Record `TenantBackups` (path, size, checksum, at).
5. Drop the database.
6. Set `Status = Deleted`.

If any step fails: stop, set `Status = DeleteFailed`, leave the database in place, and show the error. The company row, invoices and audit history are kept. A backup retention setting decides when old backup files are removed.

### Broadcasts (in-app)
- `PlatformBroadcasts`: Title, Body, Link, Severity, Target (All, Tenant admins, Companies, Product, Plan, Partner), ShowAsBanner, ScheduledAt, ExpiresAt, Status, CreatedBy.
- `BroadcastReads`: BroadcastId, UserId, ReadAt.
- A broadcast is stored once, not copied per user. The notification bell merges the user's own notifications with matching broadcasts, so a message to every user costs one row.

### Maintenance mode / banner
- A broadcast with `ShowAsBanner` and a start / end time announces planned work ("Maintenance tonight 10–11 PM").
- `PlatformSettings.MaintenanceMode` (Off, ReadOnly) applies to every tenant or to selected ones:
  - ReadOnly refuses writes (POST / PUT / DELETE) with a clear message.
  - Reads keep working.
  - The platform console is never blocked.

### Ads (Free plans, `ShowAds = 1`)
- `AdSlotComponent` in fixed places only: a side panel on dashboards and the footer of long lists.
- Space is reserved, so the layout does not jump when an ad loads.
- Ads never appear inside forms, dialogs, the technician, customer-portal or quick-complaint pages, or print / PDF (`@media print`). The slot collapses below 768 px.
- AdSense runs in an iframe served from a separate ads subdomain, so its script cannot read the app's pages or tokens. The app CSP allows only that origin in `frame-src`.
- The slot loads after the page is idle and a failed ad leaves an empty space; it never blocks or slows the page.
- Shown only when the tenant's plan for the open product has `ShowAds`. Unassigned tenants see none.

### Status (2026-12-08): built
- MainDB 50 (re-runnable; run after 49): `Companies` + `DeleteRequestedAt/By`, `DeleteReason`, `DeleteStep`, `DeleteError`, `DeleteWorkerId`, `DeleteHeartbeatAt`, `DeletedAt`, `MaintenanceReadOnly`; `DbServers.BackupFolder`; `TenantBackups`, `PlatformBroadcasts`, `PlatformBroadcastCompanies`, `BroadcastReads` (also `DismissedAt`); settings `TenantBackupFolder`, `TenantBackupRetentionDays` (0 = keep), `MaintenanceMode` (Off), `MaintenanceScope` (All / Selected), `MaintenanceMessage`, `AdsFrameUrl` (empty = no ads). `sp_Company_GetEntitlement` adds `ReadOnly`, `MaintenanceMessage`, `AdsFrameUrl` at the end of its first set; `sp_Notification_ListMine` / `MarkRead` merge the broadcasts.
- Delete: `TenantDeleteWorker` (hosted, every 15 seconds) claims one tenant (`READPAST`, taken over after 15 minutes of silence), runs `BACKUP … WITH CHECKSUM, COPY_ONLY` and `RESTORE VERIFYONLY … WITH CHECKSUM` with the names as parameters, records `TenantBackups`, drops through `DropDatabaseSql`. Before every step the main database confirms the tenant is still this worker's; if not, it stops before the drop. Old backups are removed every 6 hours when the API server can reach the file.
- Maintenance: the entitlement gate refuses POST / PUT / PATCH / DELETE with 423 `MAINTENANCE` (the UI shows the message as for any 423); `/api/auth`, `/api/company/entitlement` and `/api/notifications` stay open. Settings changes clear the 30-second entitlement cache.
- Console: on the tenant, the Delete card; Notices › Broadcasts (`/platform/broadcasts`), Maintenance and backups (`/platform/maintenance`), Ads (`/platform/ads`). Company pages: `app-platform-notices` (maintenance strip and banners) above every page of the main, CRM and Consultancy layouts; `app-ad-slot` under the Operations dashboard and the ticket list.
- Deviations from the plan above:
  - Sessions are not revoked on delete (no forced logout, as for suspend): `Deleting` makes the gate refuse every request of the tenant at once.
  - Only a database the platform built (`EZ_TEN_…` on a registered server, Ready) can be deleted from the console; an older company (NNV) is refused: delete it by hand.
  - The backup folder is a folder of the SQL Server; the platform setting is the fallback for a server without its own.
  - The "Tenant admins" target is the `AdminsOnly` tick, usable with every target. Broadcasts reach the bell on its next load (no SignalR push).
  - There is no dashboard side panel in Operations: the dashboard slot sits under the quick actions. The ads page address must start with `https://ads.encryptz.in/`; index.html allows only that origin in `frame-src`.
- Server steps: run MainDB 50; deploy the API and UI; set the backup folder before the first delete; ads stay off until the ads page is put on ads.encryptz.in and its address is saved.
- Next script numbers: MainDB 51, ProjectDB 55.

---

## Phase 7: Support and health

### Support access (sign in as a tenant)
- The tenant admin grants access from the tenant side: for how long (1 to 24 hours) and read-only or full.
- A platform user with `tenants.support` (new permission, sensitive) opens the tenant from the platform. The API issues a tenant token marked `support=true` with the platform user's name, valid only inside the granted window.
- Read-only access refuses every write. The tenant sees a banner while support is inside, and the tenant admin can end it at any time.
- Every request made with support access is audited on both sides (platform audit and a list on the tenant's page).

### Tenant health and usage
- A nightly job writes `TenantUsageDaily`: CompanyId, Date, ActiveUsers, Logins, new records per product (complaints, sales orders, leads), DbSizeMb.
- The dashboard shows last activity and a 30-day trend for each tenant, and lists **at-risk tenants** (no login for 14 days, or usage falling while the trial is ending).

### Scheduled backups and restore
- `BackupWorker` backs up every company database daily (`WITH CHECKSUM`, verified) to the backup folder, then copies it off the server (destination configured).
- Retention is configurable, for example 7 daily, 4 weekly and 3 monthly. `TenantBackups` records each one, and the dashboard flags a database without a good backup in the last 26 hours.
- **Restore** (`tenants.delete`-level permission, step-up) always restores into a new database for checking. Swapping it in for the live one is a separate, confirmed step.
- The Phase 5 script runner can take a backup of each database just before a run.

### Error and alert monitoring
- The API logs unhandled errors with CompanyId, user, path and correlation id into `ApiErrorLog` (MainDB, bounded retention).
- Slow requests (over 3 s) are logged into the same table.
- The dashboard shows errors per tenant and per endpoint for the last 24 hours and 7 days.
- In-app alerts go to platform users with `settings.manage` for:
  - a spike in errors
  - a failed provisioning, script run or backup
  - a database server that cannot be reached

### Onboarding checklist
- New tenants see a checklist until it is done or dismissed:
  - company logo and details
  - first branch
  - invite a user
  - add a product / technician
  - first complaint or sales order
- Progress is computed from the tenant's data (no manual ticks). The platform dashboard shows each trial's progress, so partners can help tenants that are stuck.

### Support tickets
- The tenant side gets a "Help" button to raise a ticket: subject, product, description, screenshots (stored like the existing service images).
- Tables `SupportTickets` and `SupportTicketMessages` live in MainDB. Statuses: Open, Waiting on customer, Resolved, Closed.
- The platform side has a ticket queue with filters (tenant, partner, product, status), assignment to a platform user (`support.tickets`, new permission), replies and internal notes.
- Notifications are in-app on both sides.
- A ticket can grant support access in one click when the tenant admin raises it.

### Status (2026-12-08): built, one commit per part
- **Error and alert monitoring: built.** MainDB 51 (re-runnable; run after 50): `ApiErrorLog`, `PlatformAlerts` (one open alert per `AlertKey`), `PlatformAlertReads`, settings `ApiErrorRetentionDays` (30) and `AlertErrorSpike` (20 in 15 minutes, 0 = off), permission `health.view` (given to every holder of `settings.manage`).
  - `ApiErrorMiddleware` (right after CORS) gives every request a correlation id (`X-Correlation-Id`, the caller's when safe), answers an unhandled error with HTTP 500, code `SERVER_ERROR` and the reference, and queues a row for a 500 or a request of 3 s or more (not `/hubs`). The path is kept without the query; ids become `{id}` in the endpoint; passwords, e-mail addresses and phone numbers are masked; no body is kept.
  - `ApiErrorWriter` writes the queue (bounded at 5,000, drops when full) in batches as JSON; a database failure never reaches a request.
  - `PlatformMonitorWorker` every 5 minutes: `sp_PlatformAlerts_Scan` (error spike; failed builds, script runs with failures and failed deletes, each raised once; a retried build or delete closes its alert) and a connection to every active database server (`ServerDown`, cleared when it answers). Purges old rows twice a day.
  - Console: Platform › Errors and alerts (`/platform/health`) and the bell in the console header. Deviation: alerts go to `health.view` (a new, non-sensitive permission) rather than to `settings.manage` itself; the trend per hour/day is returned by the API but not drawn yet.
- **Tenant health and usage: built.** MainDB 52 (re-runnable; run after 51): `Companies.LastActivityAt`, `CompanyUserActivity` (company, India day, user: first and last request, requests, sessions; kept 120 days), `TenantUsageDaily` (company, day: users, sessions, requests, new tickets, sales orders and leads, database size, the reason when the database could not be read).
  - `CompanyActivityMiddleware` (after the entitlement gate, so refused requests are not counted) counts each `/api` request of a company user in memory (`CompanyActivityTracker`); `CompanyActivityWriter` writes them every minute as JSON and keeps them for the next minute when the database fails.
  - `TenantUsageWorker` every 30 minutes after 01:30 India time collects the last 3 days not collected yet: reads each company database unpooled, 4 at a time, only its own `CompanyId` (tickets by UTC, sales orders and leads by India time, size from `sys.database_files`). Purges activity once a night.
  - Console: Tenants › Tenant health (`/platform/tenant-health`, `tenants.view`; opens on At risk) and the Usage card on the tenant page (30-day sessions chart with keyboard and table view, the week's users).
  - Deviations: "logins" are counted as **sessions** (work after 30 minutes of quiet), because there is no login history per company; at risk is "no activity for 14 days" or "a trial ends within 7 days and this week's sessions are half or less of the week before". The dashboard tiles were not changed: Tenant health is its own page.
- **Scheduled backups and restore: built.** MainDB 53 (re-runnable; run after 52): `TenantBackups` + `Tier`, `CopyPath`, `CopiedAt`, `CopyError`, `Error`; `Companies` + `BackupRequestedAt`, `BackupWorkerId`, `BackupClaimedAt`; `TenantRestores`; settings `ScheduledBackups` (**0**), `BackupHour` (2), `BackupCopyFolder` (empty), `BackupKeepDaily/Weekly/Monthly` (7/4/3). `sp_TenantBackups_Expired` now leaves scheduled backups to their tiers.
  - `ScheduledBackupWorker` (every minute when idle): claims one database (`READPAST`, taken over after 4 hours), `BACKUP … WITH CHECKSUM, COPY_ONLY`, `RESTORE VERIFYONLY`, records it with its tier (first good one of the month Monthly, of the week Weekly, else Daily), copies it from the API server into the copy folder under the company code (size checked, written as .part first). Up to 3 tries a day, an hour apart. Hourly: removes backups past their tier with their copies, and raises one critical alert `backup:missing` (cleared by itself) while a database has no good backup in 26 hours.
  - Restore (`tenants.delete` + code): always into a new database `<live>_R<yyyyMMddHHmm>` on the company's server (`RESTORE … WITH CHECKSUM, MOVE`, every name a parameter; refused if the name exists). Use the restored database (`tenants.delete` + code + the company code typed) changes `Companies.DatabaseName`, keeps the old one, audits `tenant.restore.swap`, and evicts the cached route of this API process. Discard drops only a restored database that is not the live one.
  - Console: Maintenance and backups › Scheduled backups; the tenant page's Backups card (Back up now with `tenants.database`).
  - Deviations: the copy is made by the API server, so the backup folder must be reachable from it (a share, or the same machine); "backup before a script run" is not built (optional in the plan: use Back up now first); another API process keeps its cached route to the old database until it restarts.
- **Support tickets: built.** MainDB 54 (re-runnable; run after 53): `SupportTickets` (number `SUP-` + 6 digits, status, priority, assignee, unread flags for each side), `SupportTicketMessages` (customer messages, team replies, internal notes), `SupportTicketFiles` (PNG or JPEG, sniffed from the bytes, 2 MB, 3 per message, stored in MainDB). Nothing changes for a company until a user presses Help.
  - Company side (`api/company/support`, any member of the selected company; customer-portal tokens refused): Help (?) in the shared header, `/company/support` (list, new request, conversation, reply, Mark as solved). A member sees their own tickets; the company's administrators see all of them. Up to 20 new tickets a company a day.
  - Platform side (`api/sa/support`, `support.tickets`): Tenants › Support tickets (`/platform/support`) with status tabs and counts, Mine / Nobody's, search; a ticket page with replies, internal notes, status, priority, assignment (`support.update` audited); the unread count in the console top bar, read every minute.
  - Notifications: a public reply, Resolved and Closed go to the bell of the person who raised it, opening the ticket. A customer reply sets the ticket unread for the team. Resolved closes by itself after 7 days (run when a list is read).
  - Deviations: the queue filters by status, assignee, company and search (not by partner or product yet); screenshots are kept in MainDB rather than on the file system; the one-click support access from a ticket comes with support access.
- **Support access: built.** MainDB 55 (re-runnable; run after 54): `SupportAccessGrants` (ReadOnly or Full, 1 to 24 hours, one at a time, optional ticket), `SupportAccessCodes` (one-time code of a support tab, SHA-256 only, 2 minutes), `SupportAccessLog` (method, path without query, status). Nothing changes until a company administrator gives access.
  - Company side (`api/company/support-access`): every member sees the current access (dark strip on every page); administrators give (also from a ticket, which says so and goes back to the team), end, and see the history and the log (30 days) on the Help page.
  - Platform side (`api/sa/support-access`): the Support access card on the tenant page and beside a ticket (`tenants.view`); Open (`tenants.support` + code) makes a one-time code, audits `tenant.support.open`, tells the administrator in the bell; the new tab redeems it at `api/auth/support-session` for a company token that works **as the administrator who gave the access**, with claims `Support`, `SupportGrantId`, `SupportMode`, `SupportPlatformUserId`, ending with the access. Select-company and set-scope carry the claims on and stay in the company; the user's own session row is not touched.
  - `SupportSessionMiddleware` (after tenant resolution): the access must still be on for the company (checked, kept 10 s; else 401 `SUPPORT_ENDED`), a read-only session's writes get 423 `SUPPORT_READ_ONLY`, and every request is logged. `SupportBoundaryFilter`: only [AppModule] endpoints and a list of company pages (`SupportAccessRules.Outside`); wallet, messages, jobs, own profile and password are refused (403 `SUPPORT_NOT_HERE`). `CompanyActivityMiddleware` does not count support sessions.
  - UI: the support tab keeps its session in the tab only (`tabSession.beginSupport`), so the platform user's own sign-ins in other tabs are untouched.
  - Deviations: support works as the administrator who gave the access rather than as a separate support user (every request is logged with the platform user); Job Consultancy endpoints have no [AppModule] yet, so they do not open in a support session.
- **Onboarding checklist: built.** MainDB 56 (re-runnable; run after 55): `CompanyOnboarding` (one row a company: the six facts, steps done of 5, when read, the read error, completed, hidden), `fn_Onboarding_MainSteps` (details and users from MainDB), `sp_Onboarding_Due/Save/Get/Dismiss/Trials`.
  - `OnboardingWorker` every hour (first run 5 minutes after start): up to 50 companies due (not complete, not read for 6 hours, made in the last 120 days or on a trial), 4 at a time; each company database is read unpooled, only its own `CompanyId`, with every table and column checked first. A failed read keeps the facts read before.
  - Company side (`api/company/onboarding`, administrators only, never in a support session): GET re-reads when older than 10 minutes; POST dismiss hides it. The "Getting started" strip in `platform-notices` with a link to each step.
  - Platform: `api/sa/onboarding/trials` (`tenants.view`, partner filter) and the "Trials: getting started" card on the dashboard.
  - Deviations: steps are logo and details (one step), first branch, a second user or an invitation, a product or a technician, the first ticket or sales order; companies older than 120 days that are not on a trial are not read.
- Next script numbers: MainDB 58, ProjectDB 55.

---

## 4. Testing

- `EncryptzTests`: entitlement rules, licensed-user count, the concurrent add race, the sweep state machine, price history selection, GST split, script checksum and skip rules, token audience separation.
- Every MainDB / ProjectDB script runs twice on a copy of production data before release (re-run safety).
- Phone-width checks (390 px) on platform dashboard, tenant list, tenant detail and the wizard.

## 5. Later (not in this plan)

Payment gateway and auto-renew, partner portal and commission, e-mail / WhatsApp broadcasts, credit notes, usage-based limits.
