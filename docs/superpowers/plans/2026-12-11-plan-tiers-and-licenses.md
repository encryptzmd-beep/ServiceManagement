# Plan tiers, grandfathered subscriptions, user and branch licenses: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plans open menus by tier, every subscription keeps a snapshot of its menus and feature values, and users and branches are sold as licenses separate from plans.

**Architecture:** One additive MainDB script (66) adds tiers, snapshots, branch licenses and converts today's plan users/branches into licenses. The menu procedures, `fn_Company_FeatureValue`, the license functions and `MenuRightFilter` read the snapshot for Managed companies while `SubscriptionEnforcement` is on; everyone else behaves as today. The console gets Plans inside Edit Application, a Tier on menus and plans, "Give to existing subscribers…", and a branch license price.

**Tech Stack:** SQL Server procedures (MainDB scripts), ASP.NET Core (EncryptzAPI, EncryptzBL), xUnit (EncryptzTests), Angular standalone components with signals, vitest specs.

**Spec:** `docs/superpowers/specs/2026-12-11-plan-tiers-and-licenses-design.md` (read it first). Mock: `docs/mockups/platform-application-plans.html` (without the Users column and field).

## Global Constraints

- CLAUDE.md flow applies to the whole feature: each task ends with tests passing; dev DB (`node tools/dev-db/build-dev-db.js`) applied; docs updated; the final task verifies in the browser. Replies to the user in Malayalam; code, UI text, docs in English.
- MainDB script 66 is additive and safe to re-run: `IF COL_LENGTH(...) IS NULL`, `IF OBJECT_ID(...) IS NULL`, `CREATE OR ALTER`, seeds with `IF NOT EXISTS`. No column dropped (`Plans.IncludedUsers` stays, unused).
- Day-one result identical to today: menus default `TierId = 1` (Basic), plans default `TierId = 4` (Enterprise), existing open subscriptions snapshotted from their current plan.
- Unassigned companies (`BillingState <> 'Managed'`) or `dbo.fn_Subscriptions_Enforced() = 0`: no tier filter, no user or branch limit.
- Menus with `AppModuleId IS NULL` and menus of personal applications are never filtered by tier.
- Tiers: `1 Basic`, `2 Standard`, `3 Professional`, `4 Enterprise` (TierKey `BASIC`, `STANDARD`, `PROFESSIONAL`, `ENTERPRISE`). A child menu's effective tier = max(own, every ancestor's).
- Refusal text, exactly: `This screen is not in your plan. Ask your administrator to upgrade.` (HTTP 403).
- Every platform change: permission `plans.manage`, `[PlatformStepUp]`, an audit row (existing pattern in 46/47).
- Every change to a snapshot or a license raises `Companies.EntitlementVersion` by 1.
- Conversion reason text, exactly: `Converted from plan (MainDB 66)`.
- UI theme navy #1b4a7a, sidebar #0f2d4a, red #d42b2b; no gradients, glass or blobs.
- Never commit `EncryptzAPI/appsettings.json`. Commit only when the user asks; nothing runs on the live server.

## Review Focus

1. **Script 66 run twice:** the second run adds no license, no duplicate snapshot row, no second LicenseEvents row (owned by Task 1, test `Script_66_twice_changes_nothing`).
2. **Renewal or re-set of the same plan:** a subscription renewed on the same plan keeps its menus, including `Granted` ones; only a different plan retakes the snapshot (Task 2, `Same_plan_keeps_the_snapshot_and_its_grants`).
3. **Tenant administrator calling an out-of-plan action:** refused 403 even with full access; a platform admin is not refused (Task 4, `Tenant_admin_is_refused_outside_the_plan`).
4. **Child menu under a higher-tier parent:** hidden with its parent, also in the role editor (Task 3, `Child_follows_a_higher_parent_tier`).
5. **Removing the last active plan of a released commercial application, or a plan in use:** refused / switched off instead of deleted (Task 5, `Last_plan_of_a_released_app_cannot_go`, `Used_plan_is_switched_off_not_deleted`).

---

## File map

| File | Responsibility |
|---|---|
| `EncryptzAPI/Database/MainDB/66_Plan_Tiers_And_Licenses.sql` (new) | Tables, columns, seeds, snapshot helper, set-proc changes, access procs/functions, catalogue procs, backfill, conversion |
| `EncryptzTests/PlanTiersScriptTests.cs` (new) | Script text checks + SQL checks against LocalDB (pattern of `PlatformTrustedBrowserTests.cs`) |
| `EncryptzBL/Infrastructure/User/Modules/MenuRightsService.cs`, `EncryptzAPI/Middleware/MenuRightAttribute.cs` | Plan check before the role check |
| `EncryptzBL/Infrastructure/User/Modules/PlatformService.cs` | Branch limit from licenses; release rule on SaveApplication; menu tier save |
| `EncryptzBL/Infrastructure/Platform/PlatformCatalogueService.cs` (+ interface), `EncryptzBL/DTO's/PlatformCatalogueDtos.cs`, `EncryptzAPI/Controllers/PlatformCatalogueController.cs` | Plan tier, remove, give-to-existing, branch license price, company branch licenses |
| `encryptzUI/.../components/platform-admin-component/*` | Edit Application › Plans; Menus › Tier + Give |
| `encryptzUI/src/app/Encryptz/Platform/plans/platform-plans.*` | Tier on plan cards, Users removed, branch license tab, Give for features |
| `encryptzUI/src/app/Encryptz/Platform/tenants/*` | Branch licenses next to user licenses; tier, users, branches shown |
| Tenant role editor and Subscription page (find with `grep -rl "GetMenuAccess\|entitlement" encryptzUI/src/app`) | Out-of-plan menus greyed; tier, users and branches shown |
| `tools/schema-doc/notes.json`, `docs/Database-Schema.*`, `docs/System-Workflow.html` | Docs |

Before writing each procedure in 66, copy the **latest** definition (later script wins: `sp_Company_GetEntitlement` is in 50, `sp_User_GetMenusForCompany` in 33, `sp_Mgmt_GetMenuAccess` in 04, `sp_Platform_SaveMenu`/`sp_Platform_GetMenus` in 07, `sp_Plan_Save`/`sp_Catalogue_Get` in 46, the subscription procs and functions in 47; check with `grep -ln "PROCEDURE dbo.<name>\b" EncryptzAPI/Database/MainDB/*.sql | tail -1`) and change only what the task says.

---

### Task 1: Script 66 data, snapshot backfill and license conversion

**Files:**
- Create: `EncryptzAPI/Database/MainDB/66_Plan_Tiers_And_Licenses.sql` (section 1 data, section 2 helper, section 9 backfill + conversion; sections 3–8 are filled by later tasks)
- Create: `EncryptzTests/PlanTiersScriptTests.cs`
- Modify: `tools/schema-doc/notes.json`

**Interfaces:**
- Produces tables: `PlanTiers(TierId INT PK, TierKey NVARCHAR(20) UNIQUE, TierName NVARCHAR(40), SortOrder INT)`; `SubscriptionMenus(SubscriptionId, MenuId, Source NVARCHAR(10) CHECK IN ('Plan','Granted'), GrantedAt, GrantedBy INT NULL, PK(SubscriptionId, MenuId))`; `SubscriptionFeatures(SubscriptionId, FeatureKey NVARCHAR(50), Value INT, Source, PK(SubscriptionId, FeatureKey))`; `BranchLicensePrices` (same columns as `UserLicensePrices`, prefix Branch); `CompanyLicenses.PurchasedBranches INT NOT NULL DEFAULT 0`; `CompanyLicenses.ConvertedFromPlanAt DATETIME2(0) NULL` (the run-once marker); `MenuItems.TierId INT NOT NULL DEFAULT 1 FK PlanTiers`; `Plans.TierId INT NOT NULL DEFAULT 4 FK PlanTiers`.
- Produces `dbo.fn_Menu_EffectiveTier(@MenuId INT) RETURNS INT` (max tier up the `ParentMenuId` chain).
- Produces `dbo.sp_Subscription_Snapshot @SubscriptionId INT, @SavedBy INT = NULL`: if the company's previous subscription of the same module had the **same PlanId** and has snapshot rows, copy them (both sources); otherwise write `Plan` rows = active menus of the module with effective tier ≤ plan tier, and the plan's `PlanFeatures`. Deletes the subscription's old rows first. Raises `EntitlementVersion`. Returns nothing (called inside the caller's transaction).

- [ ] **Step 1: Write the failing tests** in `PlanTiersScriptTests.cs` (text checks read the script like `PlatformTrustedBrowserTests`; SQL checks run against `EZDEV_MainDB` via `sqlcmd`/`SqlConnection` and skip with a message when LocalDB is absent):
  - `Script_66_is_additive`: script contains no `DROP TABLE`, no `DROP COLUMN`; every `CREATE TABLE` is under `IF OBJECT_ID(...) IS NULL`.
  - `Tiers_are_seeded`: `SELECT TierId, TierKey FROM PlanTiers ORDER BY TierId` = (1,BASIC),(2,STANDARD),(3,PROFESSIONAL),(4,ENTERPRISE).
  - `Existing_menus_Basic_existing_plans_Enterprise`: no `MenuItems.TierId <> 1`, no `Plans.TierId <> 4` right after the first run on a fresh dev DB.
  - `Every_open_subscription_has_a_snapshot`: count of open subscriptions without `SubscriptionMenus` rows whose module has active menus = 0.
  - `Script_66_twice_changes_nothing`: run the script a second time; `SUM(PurchasedUsers)`, `SUM(PurchasedBranches)`, `COUNT(*) FROM SubscriptionMenus`, `COUNT(*) FROM LicenseEvents WHERE Reason = N'Converted from plan (MainDB 66)'` are equal before and after.
  - `Unassigned_companies_are_not_converted`: no `ConvertedFromPlanAt` on a company whose `BillingState <> 'Managed'`.

- [ ] **Step 2: Run** `dotnet test EncryptzTests --filter PlanTiersScriptTests` → FAIL (script missing).

- [ ] **Step 3: Write sections 1, 2 and 9 of the script.** Section 9 order: (a) snapshot every open subscription without rows via `sp_Subscription_Snapshot`; (b) for Managed companies with `ConvertedFromPlanAt IS NULL`: extra users = max `IncludedUsers` of open subscriptions − 1, extra branches = max plan `MaxBranches` − 1 (−1 = unlimited → active locations today − 1, counted with dynamic SQL in the company database named for the company's project when that database is on the same server; when it is not reachable, 0 extra and a `PRINT` naming the company, so staff can set it on the Tenants page), both ≥ 0, `ValidUntil` = latest `EndsOn` of open subscriptions (NULL when any open one has no end); add to `PurchasedUsers`/`PurchasedBranches`, insert one `LicenseEvents` row with the exact reason, set `ConvertedFromPlanAt`, raise `EntitlementVersion`.

- [ ] **Step 4: Apply and run** `node tools/dev-db/build-dev-db.js` then `dotnet test EncryptzTests --filter PlanTiersScriptTests` → PASS. Add notes for every new table/column to `notes.json`.

- [ ] **Step 5: Commit** (only when the user asks; otherwise leave staged work for the final commit).

### Task 2: Snapshots taken when a plan is set

**Files:**
- Modify: `66_Plan_Tiers_And_Licenses.sql` section 3 (CREATE OR ALTER copies of `sp_Subscription_Set`, `sp_Company_ApplySignupPlans`, `sp_Platform_CreateTenant`, `sp_Subscription_Sweep` from 47)
- Test: `EncryptzTests/PlanTiersScriptTests.cs`

**Interfaces:**
- Consumes: `sp_Subscription_Snapshot` (Task 1).
- Produces: every path that writes or changes `CompanySubscriptions.PlanId` calls `EXEC dbo.sp_Subscription_Snapshot @SubscriptionId, @SavedBy` inside its transaction. `sp_Subscription_Extend` is not changed.

- [ ] **Step 1: Failing tests:**
  - `Set_procs_take_the_snapshot`: each of the four procedure bodies in script 66 contains `sp_Subscription_Snapshot`; the `sp_Subscription_Extend` body (47) does not.
  - `New_plan_takes_its_tier` (SQL, inside `BEGIN TRAN … ROLLBACK`): set a test plan to `TierId = 2`, a module menu to `TierId = 3`, call `sp_Subscription_Set` for a Managed company to that plan → the menu is not in its `SubscriptionMenus`; a tier-1 menu is.
  - `Same_plan_keeps_the_snapshot_and_its_grants` (SQL, rollback): add a `Granted` row, call `sp_Subscription_Set` again with the same plan (Paid renewal) → the `Granted` row is still there.
  - `Sweep_to_Free_takes_the_Free_plan` (SQL, rollback): an expired subscription swept to Free gets the Free plan's menus.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Add the EXEC** after the row is inserted/updated in each of the four procedures.
- [ ] **Step 4: Rebuild dev DB, run** `dotnet test EncryptzTests --filter "PlanTiersScriptTests|SubscriptionTests"` → PASS.

### Task 3: Menus, features and licenses read the snapshot

**Files:**
- Modify: `66_Plan_Tiers_And_Licenses.sql` section 4: `sp_User_GetMenusForCompany`, `sp_Mgmt_GetMenuAccess`, `fn_Company_FeatureValue`, `fn_Company_LicensedUsers`, `sp_CompanyLicense_Set`, `sp_Company_GetEntitlement`; new `fn_Company_LicensedBranches`, `fn_Company_MenuInPlan`
- Modify: `EncryptzBL/Infrastructure/User/Modules/PlatformService.cs` (`BranchLimit`, lines ~289–340) and every other reader of `MaxBranches` (`grep -rn "MaxBranches" EncryptzBL EncryptzAPI encryptzUI/src`)
- Test: `EncryptzTests/PlanTiersScriptTests.cs`, `EncryptzTests/SubscriptionTests.cs`

**Interfaces:**
- Produces `dbo.fn_Company_PlanFiltered(@CompanyId INT) RETURNS BIT` = 1 only when the company is Managed and `fn_Subscriptions_Enforced() = 1`.
- Produces `dbo.fn_Company_MenuInPlan(@CompanyId INT, @MenuId INT) RETURNS BIT`: 1 when not filtered, when the menu has no application or a personal one, or when its row (or, for a parent, any child's row) is in the open subscription's `SubscriptionMenus`.
- `sp_User_GetMenusForCompany`: unchanged columns; adds `AND dbo.fn_Company_MenuInPlan(@CompanyId, m.MenuId) = 1`.
- `sp_Mgmt_GetMenuAccess`: adds column `InPlan BIT`.
- `fn_Company_FeatureValue`: reads `SubscriptionFeatures` of the open subscriptions (same max/NULL rules as today).
- `fn_Company_LicensedUsers` = 1 + valid `PurchasedUsers` when filtered; NULL (unlimited) otherwise, as today.
- `dbo.fn_Company_LicensedBranches(@CompanyId INT) RETURNS INT` = 1 + valid `PurchasedBranches` when filtered; NULL otherwise.
- `sp_CompanyLicense_Set` gains `@PurchasedBranches INT = NULL` (NULL = unchanged); the branch change writes its own `LicenseEvents` row.
- `sp_Company_GetEntitlement` adds `LicensedBranches` and `TierName` (highest tier of open subscriptions) to its company result set.
- `PlatformService.BranchLimit(int companyId)` reads `dbo.fn_Company_LicensedBranches(@CompanyId)`.

- [ ] **Step 1: Failing tests:**
  - `Child_follows_a_higher_parent_tier` (SQL, rollback): parent tier 3, child tier 1, plan tier 2 → neither in `sp_User_GetMenusForCompany` nor `InPlan = 1` in `sp_Mgmt_GetMenuAccess`.
  - `Unassigned_sees_every_menu` (SQL, rollback): same setup on an Unassigned company → both returned.
  - `Feature_value_comes_from_the_snapshot` (SQL, rollback): change `PlanFeatures` after the snapshot → `fn_Company_FeatureValue` still returns the old value.
  - `New_company_has_one_user_and_one_branch` (SQL, rollback): Managed company, no purchases → `fn_Company_LicensedUsers = 1`, `fn_Company_LicensedBranches = 1`.
  - `Branch_limit_reads_licenses` (C# text check): `PlatformService.cs` contains `fn_Company_LicensedBranches` and no `N'MaxBranches'`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the procs/functions and the `BranchLimit` change.
- [ ] **Step 4: Before/after menu check** (test `No_menu_lost_for_any_company`, SQL): for every company and member, `sp_User_GetMenusForCompany` row counts on the dev DB before applying section 4 and after → equal. Then `dotnet test EncryptzTests --filter "PlanTiersScriptTests|SubscriptionTests"` → PASS.

### Task 4: MenuRightFilter refuses actions outside the plan

**Files:**
- Modify: `EncryptzBL/Infrastructure/User/Modules/MenuRightsService.cs`, its `UserMenuRights` record, `EncryptzAPI/Middleware/MenuRightAttribute.cs`
- Modify: `66_Plan_Tiers_And_Licenses.sql` section 5: new `sp_Company_MenusOutsidePlan @CompanyId INT, @ModuleKey NVARCHAR(50)` returning `MenuPath` of the module's menus where `fn_Company_MenuInPlan = 0`
- Test: `EncryptzTests/MenuRightRulesTests.cs`

**Interfaces:**
- `UserMenuRights` gains `IReadOnlySet<string> OutsidePlan` (normalised paths; empty for platform admins and unfiltered companies).
- `GetRights(...)` fills `OutsidePlan` for every non-platform caller, tenant admin included, before returning.
- `MenuRightFilter`: if `rights.OutsidePlan.Contains(NormalizePath(menuPath))` → 403 with body message `This screen is not in your plan. Ask your administrator to upgrade.`; then the existing FullAccess/role check.

- [ ] **Step 1: Failing tests** (fake `IMenuRightsService` like the existing ones):
  - `Tenant_admin_is_refused_outside_the_plan`: rights `FullAccess = true`, `OutsidePlan = {"/crm/campaigns"}` → 403 with the exact message.
  - `Platform_admin_is_not_refused`: `OutsidePlan` empty, FullAccess → passes.
  - `Inside_the_plan_the_role_still_decides`: path not outside, role lacks `CanEdit` → existing refusal unchanged.
- [ ] **Step 2: Run** `dotnet test EncryptzTests --filter MenuRightRulesTests` → FAIL.
- [ ] **Step 3: Implement.** Read `sp_Company_MenusOutsidePlan` once per request (same caching as the rows today).
- [ ] **Step 4: Run** → PASS; also the full `dotnet test EncryptzTests` once.

### Task 5: Catalogue API: plan tier, remove, release rule, give to existing, branch licenses, menu tier

**Files:**
- Modify: `EncryptzBL/DTO's/PlatformCatalogueDtos.cs`, `PlatformCatalogueService.cs` (+ interface), `EncryptzAPI/Controllers/PlatformCatalogueController.cs`, `PlatformService.SaveApplication` / `sp_Platform_SaveModule` (release rule), `sp_Platform_SaveMenu` + menu DTO (TierId), `PlatformConsoleAdminController` (menu give)
- Modify: `66_Plan_Tiers_And_Licenses.sql` sections 6–8: `sp_Plan_Save` (+`@TierId`), `sp_Plan_Remove`, `sp_Catalogue_Get` (+TierId, tiers result set, branch price), `sp_Platform_SaveModule` (release rule), `sp_Platform_SaveMenu` (+`@TierId`), `sp_Platform_GetMenus` (+TierId), `sp_Menu_GrantPreview`, `sp_Menu_Grant`, `sp_Feature_GrantPreview`, `sp_Feature_Grant`, `sp_BranchLicensePrice_Set`, `sp_BranchLicensePrice_List`
- Test: `EncryptzTests/PlanTiersScriptTests.cs`, new `EncryptzTests/PlanCatalogueTests.cs`

**Interfaces (HTTP, all `[PlatformStepUp]` except GETs, permission `plans.manage`, audit row each):**
- `SavePlanRequest` gains `int TierId` (1–4, default 4); `IncludedUsers` ignored by the server.
- `POST api/sa/catalogue/plans/{planId}/remove` → `ApiResponse<string>` data `"deleted"` or `"deactivated"`.
- `GET api/sa/catalogue/menus/{menuId}/grant-preview` → `{ companies: int }`; `POST .../menus/{menuId}/grant` → `{ companies: int }`. Preview = open subscriptions of the menu's module whose plan tier ≥ the menu's effective tier and that lack it.
- `GET api/sa/catalogue/features/{planId}/{featureKey}/grant-preview`, `POST .../grant` → same shape; raises `SubscriptionFeatures.Value` to the plan's value where lower (Source `Granted`).
- `GET api/sa/catalogue/branch-license-prices`, `POST api/sa/catalogue/branch-license-prices/set` (`SetPriceRequest`).
- Company licenses request gains `int? PurchasedBranches`.
- Release rule messages, exactly: `A commercial application needs at least one active plan before it is released.` and `This is the last active plan of a released application. Add another plan or stop the release first.`
- Grants raise `EntitlementVersion` of every company touched.

- [ ] **Step 1: Failing tests:**
  - `Last_plan_of_a_released_app_cannot_go` (SQL, rollback): released commercial module with one active plan → `sp_Plan_Remove` and `sp_Plan_Save @IsActive = 0` return Success 0 with the second message.
  - `Commercial_app_needs_a_plan_to_release` (SQL, rollback): module without active plan → `sp_Platform_SaveModule` with released status returns the first message; a personal module releases.
  - `Used_plan_is_switched_off_not_deleted` (SQL, rollback): plan with a subscription row → remove returns `deactivated`, row still exists; unused plan → `deleted`.
  - `Grant_preview_matches_grant` (SQL, rollback): new tier-2 menu, two Standard and one Basic subscribers → preview 2, grant 2, two `Granted` rows, one audit row.
  - `Catalogue_endpoints_need_step_up` (C# reflection like `PlatformConsoleTests`): the new POST actions carry `PlatformStepUp`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** procs, service methods, controller actions.
- [ ] **Step 4: Rebuild dev DB, run** `dotnet test EncryptzTests --filter "PlanTiersScriptTests|PlanCatalogueTests|PlatformConsoleTests"` → PASS; restart the API (stop task, `dotnet run` on 5092 with the dev connection strings).

### Task 6: Console UI: Edit Application plans, menu tier, plans page, branch licenses

**Files:**
- Modify: `encryptzUI/src/app/Encryptz/components/platform-admin-component/platform-admin-component.{ts,html,scss}` and `platform-admin-applications.spec.ts`
- Modify: `encryptzUI/src/app/Encryptz/Platform/plans/platform-plans.{ts,html,scss,spec.ts}`
- Modify: `encryptzUI/src/app/Encryptz/Platform/tenants/*` (licenses part and its spec)
- Modify: `encryptzUI/src/app/Encryptz/Platform/platform-api.ts` (new calls)

**Interfaces:**
- Consumes the Task 5 endpoints. `platform-api.ts` gains `removePlan(planId)`, `menuGrantPreview(menuId)`, `grantMenu(menuId)`, `featureGrantPreview(planId, key)`, `grantFeature(planId, key)`, `branchLicensePrices()`, `setBranchLicensePrice(req)`.
- Edit Application: Plans table (Plan, Kind, Tier, Monthly price, Status, Edit / Prices… / Remove), Add plan; no Users column or field; Save blocked with the release message when the status is Released, the app is commercial and no active plan exists.
- Menus: Tier column + select; "Give to existing subscribers…" shows `n companies on plans of tier <TierName> or above will get it`, then the step-up code.
- Plans page: Tier on each card; "Users included" removed; raising a feature value offers Give.
- Catalogue: "Branch license price" tab next to "User license price". Tenant licenses: branches next to users.

- [ ] **Step 1: Failing specs:**
  - `platform-admin-applications.spec.ts`: `shows plans with tier and no users column`; `refuses release of a commercial app without an active plan`; `remove asks and calls removePlan`.
  - menus spec: `tier select saves TierId`; `give shows the company count before the code`.
  - `platform-plans.spec.ts`: `plan card shows the tier`; `no Users included field`; `branch license price tab lists prices`.
  - tenants spec: `branch licenses saved with users`.
- [ ] **Step 2: Run** `NODE_OPTIONS=--no-experimental-webstorage NG_CACHE=false npx ng test --watch=false --include "src/app/Encryptz/{Platform,components/platform-admin-component}/**/*.spec.ts"` → new tests FAIL.
- [ ] **Step 3: Implement** to match the mock (desktop width; the console is desktop only).
- [ ] **Step 4: Run** the same command → PASS.

### Task 7: Tenant side: role editor and Subscription page

**Files:**
- Modify: the tenant role editor that calls `GetMenuAccess`, the tenant Subscription page reading the entitlement, the location (branch) and user add screens' limit messages; their specs

**Interfaces:**
- Consumes `InPlan` (Task 3) and `LicensedBranches`, `TierName` (Task 3 entitlement).
- Role editor: rows with `InPlan = false` greyed, checkboxes disabled, note `Not in your plan`.
- Subscription page: `Tier`, `Users <used> of <licensed>`, `Branches <used> of <licensed>`.

- [ ] **Step 1: Failing specs:** `out-of-plan menu is greyed and cannot be ticked`; `subscription page shows tier, users and branches`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; check the pages at 390px in Task 8.

### Task 8: Docs, schema workbook, end-to-end verification

**Files:**
- Modify: `tools/schema-doc/notes.json` (all Task 1–5 objects), regenerate `docs/Database-Schema.{xlsx,json}`, `docs/schema-doc.hash` with `node tools/schema-doc/build-schema-doc.js`
- Modify: `docs/System-Workflow.html`: Platform console sections for Applications (plans, release rule), Menus (tier, give), Plans and prices (tier, branch license), Tenants (branch licenses); tenant Subscription and Roles sections; Test checklists; Change log line `2026-12-11 Plan tiers, subscription snapshots, user and branch licenses`.

- [ ] **Step 1: Run** `dotnet test EncryptzTests` (all) and the full UI spec command → PASS (the 44 known selector failures excepted).
- [ ] **Step 2: Browser, `http://localhost:4200`, dev DB, walk the spec §7 journeys:** tier filter for a new subscription (sidebar, role editor, 403 for the tenant admin); older subscription unchanged; Give to existing (count, code, rows, audit); sweep to Free; second user and second branch refused until licensed; release rule both ways; Unassigned company unchanged; tenant pages at 390px. Screenshots compared with the mock.
- [ ] **Step 3: Report** with the CLAUDE.md status line. Commit only when the user asks: code, script 66, tests and both docs together.
