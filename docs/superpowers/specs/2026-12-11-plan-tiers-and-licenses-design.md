# Plan tiers, grandfathered subscriptions, user and branch licenses

Date: 2026-12-11 · Status: for approval

## 1. Intent

Encryptz sells each commercial application (CRM, Sales, Supply Chain, Service, …) by plan.
Today a plan decides the number of users (`Plans.IncludedUsers`) and the number of branches
(plan feature `MaxBranches`), and every plan of an application opens every menu of it.
The platform owner wants:

- **Plans to decide which menus a company gets**, through tiers, so a cheaper plan opens fewer
  screens and a dearer one more.
- **Users and branches sold separately from plans**, as licenses, because they are counted per
  company, not per application.
- **A promise to customers:** what a company subscribed to keeps working as it was. Later
  changes to a plan never take anything away from an existing subscription, and never give
  anything new to it unless a platform administrator decides so.
- **Plans managed where the application is managed** (Platform console › Applications › Edit),
  and no commercial application released without a plan to sell.

## 2. Decisions (from the conversation)

| # | Topic | Decision |
|---|---|---|
| 1 | Tiers | One platform-wide ladder: **Basic < Standard < Professional < Enterprise**. A higher tier includes every lower one. |
| 2 | Menus | Each menu of an application has a tier. |
| 3 | Plans | Each plan chooses one tier. A plan opens the menus of its application whose tier is at or below the plan's tier. |
| 4 | Users | A plan has no users. A company gets **one user** when it is created; more users are bought as **user licenses** (platform-wide price, already in the catalogue). |
| 5 | User access | Every licensed user can open every application the company subscribed to, as far as the tenant administrator's roles allow (unchanged). |
| 6 | Branches | A company gets **one branch**; more branches are bought as **branch licenses**, like users. A plan has no branch limit. |
| 7 | Grandfathering | A subscription keeps the menus and feature values it had when it was set. Lowering a plan's tier, raising a menu's tier, or lowering a feature value never affects an existing subscription. |
| 8 | New things for existing subscribers | A new menu, or a raised feature value, reaches existing subscribers **only when a platform administrator confirms it** (with the e-mailed code). Otherwise only new subscriptions get it. |
| 9 | Plans in Edit Application | Add, Edit, Prices…, Remove per plan inside the Edit Application dialog (mock: `docs/mockups/platform-application-plans.html`, approved layout except the Users column and field, which go). |
| 10 | Release rule | A **commercial** application needs at least one active plan to be released; the last active plan of a released commercial application cannot be removed or switched off. Personal applications are free and need no plan. |
| 11 | Remove | A plan no subscription has ever used is deleted; a plan in use is switched off (Inactive): its companies keep it until they change plan. |

## 3. Goals, non-goals, anti-goals

Goals
- Platform staff can sell the same application at several tiers, and price users and branches separately.
- A customer's screens never disappear because the platform edited a plan.
- Server-side refusal of a menu's actions that are above the company's subscription, not only a hidden button.

Non-goals (this round)
- Renaming tiers or adding a fifth tier from the console (the four are seeded data; a later change).
- Per-application tier names (option B) or per-plan menu ticking (option C).
- Online payment; licenses keep being recorded by platform staff as today.
- Automatic deactivation of users or branches over the limit (unchanged rule: nobody is deactivated automatically).

Anti-goals (a failure even if it works)
- Any menu disappearing for NNV or any current tenant on the day this ships.
- A tenant administrator (full access) bypassing the tier check: full access means "every right within the subscription", not "every menu of the platform".
- Snapshots that silently change when a plan is edited.

## 4. Constraints

- Live clients first (CLAUDE.md): additive, re-runnable MainDB scripts; new behaviour off by default; no forced logout.
- **Unassigned** companies (BillingState ≠ Managed, NNV today) and companies while `SubscriptionEnforcement` is off: no tier filter, no user or branch limit, exactly as today.
- Menus live in MainDB `dbo.MenuItems` (`AppModuleId` = the application, `ParentMenuId` for the tree). Subscriptions in `dbo.CompanySubscriptions` (one open per company and application), set by `sp_Subscription_Set`, `sp_Company_ApplySignupPlans`, `sp_Platform_CreateTenant`, and changed by `sp_Subscription_Sweep` (drop to the Free plan) and `sp_Subscription_Extend`.
- The sidebar comes from `sp_User_GetMenusForCompany`; the role editor from `sp_Mgmt_GetMenuAccess`; actions are checked by `MenuRightFilter` (123 actions carry `[MenuRight(menuPath, right)]`).
- Every platform change: permission `plans.manage`, step-up code, audit row (existing pattern).

## 5. Approaches considered

1. **Hide in the UI only** (sidebar and route guard read the tier). Cheapest; the API stays open, so a Basic company could call a Professional screen's API. Rejected: anti-goal 2 and the platform security bar.
2. **Chosen: filter the menu procedures and extend the existing `MenuRightFilter`.** The menu procedures leave out menus outside the subscription; the role editor shows them as "not in your plan"; `MenuRightFilter` refuses an action whose menu is outside the subscription, also for the tenant administrator. Reuses the 123 tagged actions. Reads not tagged with a menu are not checked; they only return the company's own data, so the risk is low (listed in §9 as a follow-up).
3. **A new tier attribute on every endpoint.** Complete, but every controller changes and a missed one is a silent hole. Rejected for cost and risk.

Grandfathering was considered two ways: **plan versions** (every edit of a used plan makes a new version; subscriptions point to a version) or **a snapshot per subscription**. Chosen: **snapshot per subscription**: simpler, and it is exactly the rule "what you subscribed to stays" (prices already keep their own history in `PlanPrices`).

## 6. Design

### 6.1 Data (MainDB script 66, additive)

- `PlanTiers` (TierId 1–4, TierKey, TierName, SortOrder): seeded Basic 1, Standard 2, Professional 3, Enterprise 4.
- `MenuItems.TierId INT NOT NULL DEFAULT 1` (every existing menu Basic). A child menu's effective tier is the higher of its own and its parent's.
- `Plans.TierId INT NOT NULL DEFAULT 4` (every existing plan Enterprise, so nothing is lost).
- `SubscriptionMenus (SubscriptionId, MenuId, GrantedAt, GrantedBy, Source)`: Source = `Plan` (snapshot when set) or `Granted` (a platform administrator gave it later).
- `SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source)`: the plan's feature values when set.
- `BranchLicensePrices` (like `UserLicensePrices`) and `CompanyLicenses + PurchasedBranches INT NOT NULL DEFAULT 0` (with `LicenseEvents` rows for branch purchases).
- `Plans.IncludedUsers` stays in the table (old API may still read it) but is no longer used.

### 6.2 When a snapshot is taken

The snapshot of a subscription is written in the same transaction whenever its **plan is set or changed**: `sp_Subscription_Set` (Trial, Paid, Free, plan change), `sp_Company_ApplySignupPlans`, `sp_Platform_CreateTenant`, `sp_Subscription_Sweep` when it drops a subscription to the Free plan. It is **not** retaken by an extension or renewal of the same plan. Existing open subscriptions get a snapshot by the script from their current plan (Enterprise tier → every active menu of the application, current feature values), so nothing changes for them.

### 6.3 Who sees what

- Company not Managed, or enforcement off: every menu of the subscribed applications (today's behaviour).
- Managed company: menus of a subscribed application = the rows of its open subscription in `SubscriptionMenus`, parents included. Roles still decide per user, inside that set.
- `MenuRightFilter`: before the role check, refuse (403, "This screen is not in your plan. Ask your administrator to upgrade.") when the action's menu is not in the company's snapshot; the tenant administrator is not exempt from this one check.
- Feature values: `fn_Company_FeatureValue` reads `SubscriptionFeatures` instead of `PlanFeatures`.
- Users: `fn_Company_LicensedUsers` = 1 + purchased users (valid). Branches: licensed branches = 1 + purchased branches (valid); the branch save checks it instead of the plan's `MaxBranches`.
- The entitlement cache key (`EntitlementVersion`) is bumped whenever a snapshot or a license changes.

### 6.4 Platform console

- **Applications › Edit Application**: the Plans part from the mock, without users: plan, kind (Free / Trial n days / Paid), **tier**, monthly price, status, Edit, Prices…, Remove; Add plan / Edit inside the dialog (fields as Plans and prices, plus Tier, minus Users included). Release rule (§2 #10) checked on Save and by the server.
- **Menus**: a Tier column and a tier choice per menu. For a menu whose tier is at or below some existing subscriptions' plan tier but which they lack, **Give to existing subscribers…** shows "n companies on plans of tier Standard or above will get it", asks for the code, writes `SubscriptionMenus` rows (Source Granted) and an audit row.
- **Plans and prices**: Tier on each plan card; Users included removed; feature edits that raise a value offer **Give to existing subscribers…** (same confirmation).
- **Catalogue**: a "Branch license price" tab next to "User license price". The tenant page sells branch licenses next to user licenses.
- Platform docs and the tenant-side Subscription page show tier, users (used / licensed) and branches (used / licensed).

### 6.5 Switches

Nothing new is enforced for a company until it is Managed and `SubscriptionEnforcement` is on (both exist today). The script's defaults (menus Basic, plans Enterprise, snapshot of current plans) make the day-one result identical to today for Managed companies too.

## 7. Testing (end to end, dev database)

- Script 66 twice on a copy: no error, no menu lost for any company (compare `sp_User_GetMenusForCompany` before and after for every company and role).
- A plan set to Standard, a menu set to Professional: a new subscription to that plan does not see it (sidebar, role editor, and the API refuses with 403 for the tenant admin too); an older subscription still does.
- New menu, Give to existing subscribers: the count shown matches, the code is asked, they get it, the audit row exists.
- Drop to Free by the sweep: the snapshot becomes the Free plan's menus.
- Users: a new company has 1 user; adding a second is refused until a user license is bought. Branches the same.
- Release rule: a commercial application without an active plan cannot be released; its last active plan cannot be removed or switched off while released; a personal application releases without a plan.
- Unassigned company (NNV copy): nothing changes.

## 7a. Calls made while writing (check these)

- Menus that belong to no application (general screens such as company settings) and menus of personal applications are never filtered by tier.
- An upgrade or downgrade by the tenant (through an upgrade request handled by staff) is a plan change: the snapshot is retaken from the new plan. A downgrade therefore can remove menus; that is the tenant's own choice, not a platform edit.
- Existing Managed companies that today have more than one user or branch through their plan: converted to licenses (§10, decided A).

## 8. Left to the builder

- Exact procedure names and result columns (follow the existing patterns and the additive rule).
- How the role editor marks menus outside the plan (greyed with a note is enough).
- Splitting the work into steps (suggested: data and snapshots → access checks → licenses → console screens).

## 9. Follow-ups (not in this round)

- Tier check for read-only endpoints that carry no `[MenuRight]`.
- Renaming or adding tiers from the console.

## 10. Companies that already have users or branches through their plan (decided: A)

Today a Managed company's licensed users = the largest `IncludedUsers` of its plans + purchased users,
and its branches follow the plan feature `MaxBranches`. Script 66 converts what a company gets from
its plans today into purchased licenses, so nobody goes over the limit on the day it ships:

- Extra users = (largest `IncludedUsers` of its open subscriptions) − 1, added to `PurchasedUsers`.
- Extra branches = (largest `MaxBranches` of its open subscriptions) − 1, added to `PurchasedBranches`
  (a plan with no limit, -1, counts as the branches the company has today).
- Valid until the latest end date of its open subscriptions (a Free subscription with no end date:
  no end date). At renewal the company buys licenses for what it still needs.
- One `LicenseEvents` row per company with the reason "Converted from plan (MainDB 66)"; the script
  runs this once (it marks the converted companies) so a re-run adds nothing.
- Unassigned companies are not touched.
