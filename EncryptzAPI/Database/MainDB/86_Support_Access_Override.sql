/* =============================================================================
   MainDB · 86 · Support access without the tenant's consent (override)
   -----------------------------------------------------------------------------
   When a tenant calls support and has not given support access, a platform user with
   the permission tenants.support.override may still open the tenant: read-only or full,
   for 1 to 4 hours, with a reason. The session works as the tenant's main administrator.
   The tenant is not told: no bell, no e-mail, and its Help page and the strip at the top of
   its pages do not show this access. It ends by itself after the hours chosen. Every request
   is logged and the opening is audited, shown in the platform console only (MainDB 55).

   ADDS
     SupportAccessGrants.Kind        Given (the tenant gave it) or Override (support opened it)
     SupportAccessGrants.Reason      why support opened it without consent
     SupportAccessGrants.OverrideBy  the platform user who opened it without consent
     permission tenants.support.override   given to nobody by this script
     setting SupportAccessOverride        false (off) until switched on in Platform settings
     sp_SupportAccess_Override       makes the access, the one-time code of the tab and the audit
                                     row, in one transaction
     sp_SupportAccess_ForCompany     also returns Kind, Reason and who opened it; @ForTenant = 1
                                     (the tenant's own view) leaves out the accesses opened without consent

   LIVE CLIENTS: nothing changes while the setting is off and nobody has the permission.

   Run in the SaaS main database AFTER 55_Support_Access.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.SupportAccessGrants') IS NULL
   OR OBJECT_ID('dbo.PlatformPermissions') IS NULL
   OR OBJECT_ID('dbo.PlatformSettings') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 55_Support_Access.sql) before running this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.SupportAccessGrants', 'Kind') IS NULL
    ALTER TABLE dbo.SupportAccessGrants ADD Kind NVARCHAR(10) NOT NULL
        CONSTRAINT DF_SupportAccessGrants_Kind DEFAULT (N'Given') WITH VALUES;
GO
IF COL_LENGTH('dbo.SupportAccessGrants', 'Reason') IS NULL
    ALTER TABLE dbo.SupportAccessGrants ADD Reason NVARCHAR(500) NULL;
GO
IF COL_LENGTH('dbo.SupportAccessGrants', 'OverrideBy') IS NULL
    ALTER TABLE dbo.SupportAccessGrants ADD OverrideBy INT NULL
        CONSTRAINT FK_SupportAccessGrants_OverrideBy REFERENCES dbo.PlatformUsers(PlatformUserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_SupportAccessGrants_Kind')
    ALTER TABLE dbo.SupportAccessGrants ADD CONSTRAINT CK_SupportAccessGrants_Kind CHECK (Kind IN (N'Given', N'Override'));
GO

/* -----------------------------------------------------------------------------
   2. Permission and setting (both off)
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM dbo.PlatformPermissions WHERE PermissionKey = N'tenants.support.override')
    INSERT INTO dbo.PlatformPermissions (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
    VALUES (N'tenants.support.override', N'Open a tenant without its consent', N'Tenants', 1, 55);
GO
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'SupportAccessOverride', 'false'
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'SupportAccessOverride');
GO

/* -----------------------------------------------------------------------------
   3. Procedures
   ----------------------------------------------------------------------------- */

/* Opens a tenant without its consent: a new access of Kind Override for 1 to 4 hours, working as
   the tenant's main administrator (the first active Admin or CompanyAdmin), and the one-time code
   of the tab (2 minutes). The tenant is not told (it does not see this access). Refused while the setting is off, when the tenant is not active, or when the
   tenant has given access (then it is opened as usual). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_Override
    @CompanyId      INT,
    @PlatformUserId INT,
    @Mode           NVARCHAR(10),
    @Hours          INT,
    @TicketId       INT = NULL,
    @Reason         NVARCHAR(500),
    @CodeHash       BINARY(32),
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Admins TABLE (UserId INT, FullName NVARCHAR(200), Email NVARCHAR(256));
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');

    IF NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = 'SupportAccessOverride' AND LTRIM(RTRIM(SettingValue)) = 'true')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Opening a tenant without its consent is switched off (Platform settings › Support access).' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END
    IF @Mode NOT IN (N'ReadOnly', N'Full') OR @Hours IS NULL OR @Hours NOT BETWEEN 1 AND 4
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose read-only or full, for 1 to 4 hours.' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END
    IF @Reason IS NULL OR LEN(@Reason) < 10
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write why the tenant is opened (at least 10 characters).' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND ISNULL(IsActive, 0) = 1 AND ISNULL(Status, N'Active') = N'Active')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The tenant is not active: it cannot be opened.' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.SupportAccessGrants WHERE CompanyId = @CompanyId AND EndedAt IS NULL AND EndsAt > @Now)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The tenant has support access now: open it with Open the tenant.' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END

    INSERT INTO @Admins (UserId, FullName, Email)
    SELECT u.UserId, u.FullName, u.Email
    FROM dbo.CompanyUsers cu
    JOIN dbo.Users u ON u.UserId = cu.UserId AND u.IsActive = 1
    WHERE cu.CompanyId = @CompanyId AND cu.IsActive = 1 AND LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin');

    DECLARE @MainAdmin INT = (SELECT TOP (1) cu.UserId
                              FROM dbo.CompanyUsers cu
                              JOIN @Admins a ON a.UserId = cu.UserId
                              WHERE cu.CompanyId = @CompanyId
                              ORDER BY cu.CompanyUserId);
    IF @MainAdmin IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The tenant has no active administrator to work as.' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END

    IF @TicketId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.SupportTickets WHERE TicketId = @TicketId AND CompanyId = @CompanyId)
        SET @TicketId = NULL;

    DECLARE @Name NVARCHAR(200) = (SELECT FullName FROM dbo.PlatformUsers WHERE PlatformUserId = @PlatformUserId AND IsActive = 1);
    IF @Name IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Your platform account is not active.' AS Message, CAST(0 AS INT) AS GrantId; SELECT * FROM @Admins; RETURN; END
    DECLARE @EndsAt DATETIME2(0) = DATEADD(HOUR, @Hours, @Now);

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportAccessGrants (CompanyId, GrantedBy, Mode, Hours, TicketId, Note, EndsAt, Kind, Reason, OverrideBy,
                                         OpenCount, LastOpenedAt, LastOpenedBy)
    VALUES (@CompanyId, @MainAdmin, @Mode, @Hours, @TicketId, NULL, @EndsAt, N'Override', @Reason, @PlatformUserId,
            1, @Now, @PlatformUserId);
    DECLARE @GrantId INT = CAST(SCOPE_IDENTITY() AS INT);

    DELETE FROM dbo.SupportAccessCodes WHERE ExpiresAt < DATEADD(DAY, -1, @Now);
    INSERT INTO dbo.SupportAccessCodes (CodeHash, GrantId, PlatformUserId, ExpiresAt)
    VALUES (@CodeHash, @GrantId, @PlatformUserId, DATEADD(MINUTE, 2, @Now));

    DECLARE @EntityId NVARCHAR(60) = CAST(@GrantId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Mode AS Mode, @Hours AS Hours, @EndsAt AS EndsAt, @MainAdmin AS WorksAs,
                                           @TicketId AS TicketId, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'tenant.support.override', @EntityType = N'SupportAccess',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Opening the tenant in a new tab.' AS Message, @GrantId AS GrantId;
    SELECT a.UserId, a.FullName, a.Email, c.CompanyName, @Name AS PlatformUserName, @Mode AS Mode, @EndsAt AS EndsAt, @Reason AS Reason
    FROM @Admins a CROSS JOIN (SELECT CompanyName FROM dbo.Companies WHERE CompanyId = @CompanyId) c;
END
GO

/* The access of a company: the current one, the last 20 and the requests of the last 30 days (up to 200);
   with Kind, Reason and who opened it without consent (MainDB 86). @ForTenant = 1 is the tenant's own
   view: the accesses support opened without consent, and their requests, are left out. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_ForCompany
    @CompanyId INT,
    @WithLog   BIT = 1,
    @ForTenant BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT TOP (20) g.GrantId, g.Mode, g.Hours, g.TicketId, t.TicketNo, g.Note, g.CreatedAt, g.EndsAt, g.EndedAt, g.EndReason,
           u.FullName AS GrantedByName, eu.FullName AS EndedByName, g.OpenCount, g.LastOpenedAt,
           pu.FullName AS LastOpenedByName,
           CAST(CASE WHEN g.EndedAt IS NULL AND g.EndsAt > @Now THEN 1 ELSE 0 END AS BIT) AS IsActive,
           g.Kind, g.Reason, ou.FullName AS OverrideByName
    FROM dbo.SupportAccessGrants g
    LEFT JOIN dbo.Users u ON u.UserId = g.GrantedBy
    LEFT JOIN dbo.Users eu ON eu.UserId = g.EndedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = g.LastOpenedBy
    LEFT JOIN dbo.PlatformUsers ou ON ou.PlatformUserId = g.OverrideBy
    LEFT JOIN dbo.SupportTickets t ON t.TicketId = g.TicketId
    WHERE g.CompanyId = @CompanyId AND (@ForTenant = 0 OR g.Kind = N'Given')
    ORDER BY g.GrantId DESC;

    IF @WithLog = 1
        SELECT TOP (200) l.LogId, l.GrantId, l.At, l.Method, l.Path, l.StatusCode, pu.FullName AS PlatformUserName
        FROM dbo.SupportAccessLog l
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = l.PlatformUserId
        WHERE l.CompanyId = @CompanyId AND l.At > DATEADD(DAY, -30, @Now)
          AND (@ForTenant = 0 OR NOT EXISTS (SELECT 1 FROM dbo.SupportAccessGrants og
                                             WHERE og.GrantId = l.GrantId AND og.Kind = N'Override'))
        ORDER BY l.LogId DESC;
END
GO

PRINT 'MainDB 86: support access without consent ready (off until the setting SupportAccessOverride is true).';
GO
