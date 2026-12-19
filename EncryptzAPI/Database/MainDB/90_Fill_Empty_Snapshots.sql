/* =============================================================================
   MainDB · 90 · Fill the empty screen list of open subscriptions
   -----------------------------------------------------------------------------
   A subscription lists the screens its plan gives (dbo.SubscriptionMenus, written
   when the subscription is made). A subscription made while its application had no
   screens yet got an empty list. Later menu scripts (88, 89) add screens only to
   subscriptions that already list some, so the list stayed empty: once subscriptions
   are enforced, that tenant would see none of the application's screens.

   Example: a Finance (ACCOUNTS) subscription made before Finance had any menus.

   ADDS
     dbo.SubscriptionMenus  for each open subscription with NO screen listed whose
                            application now has active screens: the screens of its
                            plan tier (the tenant's own tier for a Free plan), as
                            dbo.sp_Subscription_Snapshot takes them from the plan.
     dbo.Companies          EntitlementVersion + 1 for those tenants (menus refresh
                            on the next request; nobody is signed out).

   A subscription that already lists screens is not touched. Features are not touched.
   No row is changed or removed.

   Run in the SaaS main database AFTER 89. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.CompanySubscriptions') IS NULL
   OR OBJECT_ID('dbo.SubscriptionMenus') IS NULL OR OBJECT_ID('dbo.fn_Menu_EffectiveTier') IS NULL
   OR COL_LENGTH('dbo.Companies', 'FreePlanTierId') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (scripts 66 and 84 run) before running this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

BEGIN TRANSACTION;

DECLARE @Subs TABLE (SubscriptionId INT PRIMARY KEY, CompanyId INT NOT NULL, ModuleId INT NOT NULL, Tier INT NOT NULL);

INSERT INTO @Subs (SubscriptionId, CompanyId, ModuleId, Tier)
SELECT s.SubscriptionId, s.CompanyId, s.ModuleId,
       CASE WHEN p.IsFree = 1 AND c.FreePlanTierId < p.TierId THEN c.FreePlanTierId ELSE p.TierId END
FROM dbo.CompanySubscriptions s
INNER JOIN dbo.Plans p ON p.PlanId = s.PlanId
INNER JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
WHERE s.State <> N'Cancelled'
  AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId)
  AND EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.AppModuleId = s.ModuleId AND m.IsActive = 1);

INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source)
SELECT t.SubscriptionId, mi.MenuId, N'Plan'
FROM @Subs t
INNER JOIN dbo.MenuItems mi ON mi.AppModuleId = t.ModuleId AND mi.IsActive = 1
WHERE dbo.fn_Menu_EffectiveTier(mi.MenuId) <= t.Tier
  AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = t.SubscriptionId AND x.MenuId = mi.MenuId);

UPDATE c SET EntitlementVersion = EntitlementVersion + 1
FROM dbo.Companies c
WHERE c.CompanyId IN (SELECT t.CompanyId FROM @Subs t
                      WHERE EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = t.SubscriptionId));

DECLARE @Filled INT = (SELECT COUNT(*) FROM @Subs t WHERE EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = t.SubscriptionId));

COMMIT TRANSACTION;

PRINT CONCAT('Subscriptions whose empty screen list was filled from their plan: ', @Filled, '.');
GO
