/* =============================================================================
   MainDB · 71 · Tenant page: full details
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-tenant-details.html

   The tenant page of the platform console shows the company's address and billing
   details, its members with their contacts, and its database and server.

   ADDS
     sp_PlatformTenant_Profile   2 result sets for one tenant
       1 one row: address, phone, first branch, billing name / GSTIN / state / address,
         created by, last activity; database (server, name, login, password stored,
         options, test database, set-up status and start, read only) and the
         database server it was built on (default, active, tenants on it)
       2 the members (active and inactive): name, e-mail, mobile, Individual ID, role,
         creator, active, added on, last activity in this company and the applications
         each one can open
     (the API hides the server, login and options from a platform user without
      tenants.database; the password is never read)

   LIVE CLIENTS: read only; no table changes, no company affected.

   Run in the SaaS main database AFTER 70. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.CompanyUserActivity') IS NULL
   OR OBJECT_ID('dbo.DbServers') IS NULL OR COL_LENGTH('dbo.Companies', 'BillingGstin') IS NULL
   OR COL_LENGTH('dbo.Companies', 'MaintenanceReadOnly') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 52_Tenant_Usage.sql and the billing and maintenance scripts) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_Profile
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    /* 1. The company, its database and server */
    SELECT
        c.CompanyId,
        ISNULL(c.Address, N'')          AS Address,
        ISNULL(c.City, N'')             AS City,
        ISNULL(c.PhoneNumber, N'')      AS PhoneNumber,
        ISNULL(c.FirstBranchName, N'')  AS FirstBranchName,
        ISNULL(c.BillingName, N'')      AS BillingName,
        ISNULL(c.BillingGstin, N'')     AS BillingGstin,
        LTRIM(RTRIM(ISNULL(c.BillingStateCode, N''))) AS BillingStateCode,
        ISNULL(c.BillingAddress, N'')   AS BillingAddress,
        c.CreatedAt,
        ISNULL(cb.FullName, N'')        AS CreatedByName,
        ISNULL(cb.Email, N'')           AS CreatedByEmail,
        c.LastActivityAt,
        ISNULL(c.ServerName, N'')       AS ServerName,
        ISNULL(c.DatabaseName, N'')     AS DatabaseName,
        ISNULL(c.DbUser, N'')           AS DbUser,
        CAST(CASE WHEN c.DbPasswordEnc IS NULL OR DATALENGTH(c.DbPasswordEnc) = 0 THEN 0 ELSE 1 END AS BIT) AS HasPassword,
        ISNULL(c.ExtraOptions, N'')     AS ExtraOptions,
        CAST(ISNULL(c.IsTestDatabase, 0) AS BIT)      AS IsTestDatabase,
        ISNULL(c.ProvisionStatus, N'None')            AS ProvisionStatus,
        c.ProvisionStartedAt,
        CAST(ISNULL(c.MaintenanceReadOnly, 0) AS BIT) AS MaintenanceReadOnly,
        ISNULL(c.DbServerId, 0)                       AS DbServerId,
        ISNULL(ds.ServerName, N'')                    AS DbServerName,
        CAST(ISNULL(ds.IsDefault, 0) AS BIT)          AS DbServerIsDefault,
        CAST(ISNULL(ds.IsActive, 0) AS BIT)           AS DbServerIsActive,
        (SELECT COUNT(*) FROM dbo.Companies o
         WHERE c.DbServerId IS NOT NULL AND o.DbServerId = c.DbServerId AND ISNULL(o.Status, N'Active') <> N'Deleted') AS TenantsOnServer
    FROM dbo.Companies c
    LEFT JOIN dbo.Users cb     ON cb.UserId = c.CreatedBy
    LEFT JOIN dbo.DbServers ds ON ds.DbServerId = c.DbServerId
    WHERE c.CompanyId = @CompanyId;

    /* 2. The members, administrators first */
    SELECT
        u.UserId, u.FullName,
        ISNULL(u.Email, N'')        AS Email,
        ISNULL(u.MobileNumber, N'') AS MobileNumber,
        CASE WHEN u.IndividualId LIKE 'EZ%' THEN u.IndividualId ELSE N'' END AS IndividualId,
        ISNULL(cu.RoleInCompany, N'') AS RoleInCompany,
        CAST(CASE WHEN c.CreatedBy = u.UserId THEN 1 ELSE 0 END AS BIT) AS IsCreator,
        CAST(CASE WHEN cu.IsActive = 1 AND u.IsActive = 1 THEN 1 ELSE 0 END AS BIT) AS IsActive,
        cu.AssignedAt,
        (SELECT MAX(a.LastAt) FROM dbo.CompanyUserActivity a WHERE a.CompanyId = cu.CompanyId AND a.UserId = u.UserId) AS LastActiveAt,
        ISNULL((SELECT STRING_AGG(m.ModuleName, N', ') WITHIN GROUP (ORDER BY m.SortOrder)
                FROM dbo.Modules m
                INNER JOIN dbo.CompanyModules cm ON cm.CompanyId = cu.CompanyId AND cm.ModuleId = m.ModuleId AND cm.IsEnabled = 1
                WHERE m.IsActive = 1 AND m.AppType = 'Commercial' AND cu.IsActive = 1
                  AND (   LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin')
                       OR EXISTS (SELECT 1 FROM dbo.UserModuleAccess uma
                                  WHERE uma.CompanyId = cu.CompanyId AND uma.UserId = u.UserId AND uma.ModuleId = m.ModuleId))), N'') AS Applications
    FROM dbo.CompanyUsers cu
    INNER JOIN dbo.Users u     ON u.UserId = cu.UserId
    INNER JOIN dbo.Companies c ON c.CompanyId = cu.CompanyId
    WHERE cu.CompanyId = @CompanyId
    ORDER BY CASE WHEN cu.IsActive = 1 AND u.IsActive = 1 THEN 0 ELSE 1 END,
             CASE WHEN LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin') THEN 0 ELSE 1 END,
             u.FullName;
END
GO
