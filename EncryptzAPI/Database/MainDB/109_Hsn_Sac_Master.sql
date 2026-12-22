/* =============================================================================
   MainDB · 109 · Standard HSN / SAC list with GST rates (platform console) + Finance menu entry
   -----------------------------------------------------------------------------
   One list for every tenant, kept by the platform admin (platform console › HSN / SAC). A tenant on
   the standard list reads it (always the latest); a tenant on its own list keeps a copy in its own
   database (ProjectDB 85) and sees the changes made here under "Standard changes".

   A rate is valid from FromDate to ToDate (empty = still valid). Adding a rate change closes the open
   rate with the same condition the day before. One code can have several rates at a time:
   CondType 0 always, 1 sale value per unit up to CondValue, 2 above CondValue, 3 as described (CondText).
   GstRate is the full (IGST) rate: CGST = SGST = half. A voucher keeps the rate of its own date.

   ADDS
     dbo.HsnSac               the codes (HSN goods, SAC services)
     dbo.HsnSacRate           the rates with their dates, conditions, cess, source and verification
     dbo.HsnSacChange         every change (also what a tenant on its own list is told about)
     dbo.sp_Hsn_*             list, get, save, rate change, verify, changes, export
     dbo.PlatformPermissions  hsn.manage (given to those who manage plans and prices)
     dbo.MenuItems            Finance HSN / SAC (/finance/masters/hsn) for user rights

   The codes and rates themselves are seeded by 110_Hsn_Sac_Seed.sql.
   Run in the SaaS main database AFTER 108. SAFE TO RE-RUN. No existing row is changed.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.MenuItems') IS NULL OR OBJECT_ID('dbo.PlatformPermissions') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (scripts 21, 32 and 42 run) before running this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.HsnSac') IS NULL
CREATE TABLE dbo.HsnSac
(
    HsnSacId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_HsnSac PRIMARY KEY,
    Code        VARCHAR(8)     NOT NULL,
    Kind        CHAR(1)        NOT NULL,                 -- G goods (HSN), S services (SAC)
    Description NVARCHAR(2000) NOT NULL,
    Uqc         VARCHAR(10)    NULL,                     -- default unit quantity code (NOS, KGS …)
    IsActive    BIT            NOT NULL CONSTRAINT DF_HsnSac_Active DEFAULT (1),
    CreatedBy   INT            NULL,                     -- platform user; NULL = the seed
    CreatedAt   DATETIME2(0)   NOT NULL CONSTRAINT DF_HsnSac_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy  INT            NULL,
    ModifiedAt  DATETIME2(0)   NULL,
    RowVer      ROWVERSION     NOT NULL,
    CONSTRAINT UQ_HsnSac_Code UNIQUE (Code),
    CONSTRAINT CK_HsnSac_Kind CHECK (Kind IN ('G', 'S')),
    CONSTRAINT CK_HsnSac_Code CHECK (LEN(Code) IN (2, 4, 6, 8) AND Code NOT LIKE '%[^0-9]%')
);
GO

IF OBJECT_ID('dbo.HsnSacRate') IS NULL
CREATE TABLE dbo.HsnSacRate
(
    HsnSacRateId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_HsnSacRate PRIMARY KEY,
    HsnSacId     INT            NOT NULL CONSTRAINT FK_HsnSacRate_Code REFERENCES dbo.HsnSac(HsnSacId),
    FromDate     DATE           NOT NULL,
    ToDate       DATE           NULL,                    -- NULL = still valid
    CondType     TINYINT        NOT NULL CONSTRAINT DF_HsnSacRate_Cond DEFAULT (0),   -- 0 always, 1 value up to, 2 value above, 3 as described
    CondValue    DECIMAL(18,2)  NULL,                    -- the sale value per unit for 1 / 2
    CondText     NVARCHAR(300)  NULL,                    -- the description for 3
    GstRate      DECIMAL(5,3)   NOT NULL,                -- full rate (IGST); CGST = SGST = half
    CessType     TINYINT        NOT NULL CONSTRAINT DF_HsnSacRate_CessType DEFAULT (0),  -- 0 none, 1 %, 2 per unit, 3 % + per unit
    CessPercent  DECIMAL(7,3)   NULL,
    CessPerUnit  DECIMAL(18,4)  NULL,
    Source       NVARCHAR(200)  NULL,                    -- notification
    Note         NVARCHAR(300)  NULL,
    IsVerified   BIT            NOT NULL CONSTRAINT DF_HsnSacRate_Verified DEFAULT (0),
    VerifiedBy   INT            NULL,
    VerifiedAt   DATETIME2(0)   NULL,
    CreatedBy    INT            NULL,                    -- NULL = the seed
    CreatedAt    DATETIME2(0)   NOT NULL CONSTRAINT DF_HsnSacRate_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_HsnSacRate_Dates CHECK (ToDate IS NULL OR ToDate >= FromDate),
    CONSTRAINT CK_HsnSacRate_Cond CHECK (CondType IN (0, 1, 2, 3)),
    CONSTRAINT CK_HsnSacRate_Cess CHECK (CessType IN (0, 1, 2, 3)),
    CONSTRAINT CK_HsnSacRate_Rate CHECK (GstRate >= 0 AND GstRate <= 40)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_HsnSacRate_Code' AND object_id = OBJECT_ID('dbo.HsnSacRate'))
    CREATE INDEX IX_HsnSacRate_Code ON dbo.HsnSacRate (HsnSacId, FromDate) INCLUDE (ToDate, GstRate, IsVerified, CondType);
GO

IF OBJECT_ID('dbo.HsnSacChange') IS NULL
CREATE TABLE dbo.HsnSacChange
(
    HsnSacChangeId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_HsnSacChange PRIMARY KEY,
    HsnSacId       INT           NOT NULL,
    HsnSacRateId   INT           NULL,
    Action         VARCHAR(20)   NOT NULL,              -- Created, Edited, RateAdded, Verified
    Detail         NVARCHAR(MAX) NULL,                  -- JSON: what changed
    ChangedBy      INT           NULL,
    ChangedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_HsnSacChange_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_HsnSacChange_At' AND object_id = OBJECT_ID('dbo.HsnSacChange'))
    CREATE INDEX IX_HsnSacChange_At ON dbo.HsnSacChange (ChangedAt) INCLUDE (HsnSacId, HsnSacRateId, Action);
GO

/* -----------------------------------------------------------------------------
   2. Permission and menu
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM dbo.PlatformPermissions WHERE PermissionKey = N'hsn.manage')
BEGIN
    INSERT INTO dbo.PlatformPermissions (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
    VALUES (N'hsn.manage', N'Manage the HSN / SAC list and GST rates', N'Catalogue', 0, 115);

    INSERT INTO dbo.PlatformUserPermissions (PlatformUserId, PermissionKey)
    SELECT p.PlatformUserId, N'hsn.manage'
    FROM dbo.PlatformUserPermissions p
    WHERE p.PermissionKey = N'plans.manage'
      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions x WHERE x.PlatformUserId = p.PlatformUserId AND x.PermissionKey = N'hsn.manage');
END
GO

DECLARE @Fin INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'ACCOUNTS');
IF @Fin IS NOT NULL AND COL_LENGTH('dbo.MenuItems', 'AppModuleId') IS NOT NULL
BEGIN
    BEGIN TRANSACTION;
    INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
    SELECT N'Finance', NULL, N'account_balance', NULL, 90, 1, @Fin
    WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.ParentMenuId IS NULL AND m.AppModuleId = @Fin AND m.MenuPath IS NULL);
    DECLARE @Group INT = (SELECT TOP (1) MenuId FROM dbo.MenuItems WHERE ParentMenuId IS NULL AND AppModuleId = @Fin AND MenuPath IS NULL ORDER BY MenuId);

    INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
    SELECT N'Finance HSN / SAC', N'/finance/masters/hsn', N'qr_code_2', @Group, 7, 1, @Fin
    WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = N'/finance/masters/hsn');

    INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
    SELECT r.RoleId, m.MenuId, 1, 1, 1, 1
    FROM dbo.Roles r INNER JOIN dbo.MenuItems m ON m.MenuPath = N'/finance/masters/hsn'
    WHERE r.RoleName IN ('Admin', 'CompanyAdmin')
      AND NOT EXISTS (SELECT 1 FROM dbo.RoleMenuAccess x WHERE x.RoleId = r.RoleId AND x.MenuId = m.MenuId);

    IF OBJECT_ID('dbo.SubscriptionMenus') IS NOT NULL AND OBJECT_ID('dbo.CompanySubscriptions') IS NOT NULL
        INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source)
        SELECT s.SubscriptionId, m.MenuId, N'Plan'
        FROM dbo.CompanySubscriptions s INNER JOIN dbo.MenuItems m ON m.MenuPath = N'/finance/masters/hsn'
        WHERE s.ModuleId = @Fin AND s.State <> N'Cancelled'
          AND EXISTS (SELECT 1 FROM dbo.SubscriptionMenus y WHERE y.SubscriptionId = s.SubscriptionId)
          AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId AND x.MenuId = m.MenuId);
    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   3. Procedures
   ----------------------------------------------------------------------------- */
-- The counts on top of the list, as on a date.
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Stats
    @AsOn DATE
AS
BEGIN
    SET NOCOUNT ON;
    ;WITH cur AS (
        SELECT r.HsnSacId, MIN(CAST(r.IsVerified AS INT)) AS AllVerified
        FROM dbo.HsnSacRate r
        WHERE r.FromDate <= @AsOn AND (r.ToDate IS NULL OR r.ToDate >= @AsOn)
        GROUP BY r.HsnSacId)
    SELECT COUNT(*) AS Codes,
           SUM(CASE WHEN h.Kind = 'G' THEN 1 ELSE 0 END) AS Goods,
           SUM(CASE WHEN h.Kind = 'S' THEN 1 ELSE 0 END) AS Services,
           SUM(CASE WHEN c.AllVerified = 1 THEN 1 ELSE 0 END) AS Verified,
           SUM(CASE WHEN c.AllVerified = 0 THEN 1 ELSE 0 END) AS NotVerified,
           SUM(CASE WHEN c.HsnSacId IS NULL AND LEN(h.Code) >= 4 THEN 1 ELSE 0 END) AS NoRate,
           (SELECT COUNT(DISTINCT r.HsnSacId) FROM dbo.HsnSacRate r WHERE r.FromDate > @AsOn) AS Coming
    FROM dbo.HsnSac h
    LEFT JOIN cur c ON c.HsnSacId = h.HsnSacId
    WHERE h.IsActive = 1;
END
GO

/*
  The list: @Search is a code (its start) or words of the description; @Kind G / S;
  @Status notverified | norate | coming | verified; @Codes JSON ["8415","6403"] limits it to those codes.
  Rates are those valid on @AsOn.
*/
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_List
    @Search NVARCHAR(100) = NULL,
    @Kind   CHAR(1)       = NULL,
    @Status VARCHAR(12)   = NULL,
    @AsOn   DATE,
    @Codes  NVARCHAR(MAX) = NULL,
    @Skip   INT = 0,
    @Take   INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Digits BIT = CASE WHEN @Search IS NOT NULL AND @Search NOT LIKE N'%[^0-9 ]%' THEN 1 ELSE 0 END;
    DECLARE @Code VARCHAR(8) = CASE WHEN @Digits = 1 THEN LEFT(REPLACE(@Search, N' ', N''), 8) END;
    DECLARE @W1 NVARCHAR(100), @W2 NVARCHAR(100), @W3 NVARCHAR(100);
    IF @Digits = 0 AND @Search IS NOT NULL
    BEGIN
        SELECT @W1 = MAX(CASE WHEN n = 1 THEN value END), @W2 = MAX(CASE WHEN n = 2 THEN value END), @W3 = MAX(CASE WHEN n = 3 THEN value END)
        FROM (SELECT value, ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS n FROM STRING_SPLIT(@Search, N' ') WHERE value <> N'') w;
    END

    ;WITH cur AS (
        SELECT r.HsnSacId, MIN(r.GstRate) AS MinRate, MAX(r.GstRate) AS MaxRate, COUNT(*) AS RateCount,
               MAX(CASE WHEN r.CessType > 0 THEN 1 ELSE 0 END) AS HasCess, MIN(CAST(r.IsVerified AS INT)) AS AllVerified,
               MAX(r.FromDate) AS SinceDate
        FROM dbo.HsnSacRate r
        WHERE r.FromDate <= @AsOn AND (r.ToDate IS NULL OR r.ToDate >= @AsOn)
        GROUP BY r.HsnSacId),
    fut AS (
        SELECT r.HsnSacId, MIN(r.FromDate) AS ComingFrom FROM dbo.HsnSacRate r WHERE r.FromDate > @AsOn GROUP BY r.HsnSacId),
    hit AS (
        SELECT h.HsnSacId, h.Code, h.Kind, h.Description, h.Uqc, h.IsActive,
               c.MinRate, c.MaxRate, ISNULL(c.RateCount, 0) AS RateCount, ISNULL(c.HasCess, 0) AS HasCess,
               CASE WHEN c.HsnSacId IS NULL THEN NULL ELSE c.AllVerified END AS AllVerified, c.SinceDate, f.ComingFrom
        FROM dbo.HsnSac h
        LEFT JOIN cur c ON c.HsnSacId = h.HsnSacId
        LEFT JOIN fut f ON f.HsnSacId = h.HsnSacId
        WHERE (@Kind IS NULL OR h.Kind = @Kind)
          AND (@Codes IS NULL OR h.Code IN (SELECT value FROM OPENJSON(@Codes)))
          AND (@Search IS NULL
               OR (@Digits = 1 AND h.Code LIKE @Code + '%')
               OR (@Digits = 0 AND h.Description LIKE N'%' + @W1 + N'%'
                   AND (@W2 IS NULL OR h.Description LIKE N'%' + @W2 + N'%')
                   AND (@W3 IS NULL OR h.Description LIKE N'%' + @W3 + N'%')))
          AND (@Status IS NULL
               OR (@Status = 'notverified' AND c.AllVerified = 0)
               OR (@Status = 'verified' AND c.AllVerified = 1)
               OR (@Status = 'norate' AND c.HsnSacId IS NULL AND LEN(h.Code) >= 4)
               OR (@Status = 'coming' AND f.HsnSacId IS NOT NULL)))
    SELECT *, COUNT(*) OVER () AS Total
    FROM hit
    ORDER BY Code
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;
END
GO

-- One code: the head (1), all its rates newest first (2), its last 50 changes (3).
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Get
    @Code VARCHAR(8)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Id INT = (SELECT HsnSacId FROM dbo.HsnSac WHERE Code = @Code);
    SELECT h.HsnSacId, h.Code, h.Kind, h.Description, h.Uqc, h.IsActive, h.CreatedAt, h.ModifiedAt, CONVERT(BIGINT, h.RowVer) AS Version
    FROM dbo.HsnSac h WHERE h.HsnSacId = @Id;

    SELECT r.HsnSacRateId, r.HsnSacId, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate, r.CessType, r.CessPercent,
           r.CessPerUnit, r.Source, r.Note, r.IsVerified, r.VerifiedAt, v.FullName AS VerifiedByName, r.CreatedAt, c.FullName AS CreatedByName
    FROM dbo.HsnSacRate r
    LEFT JOIN dbo.PlatformUsers v ON v.PlatformUserId = r.VerifiedBy
    LEFT JOIN dbo.PlatformUsers c ON c.PlatformUserId = r.CreatedBy
    WHERE r.HsnSacId = @Id
    ORDER BY r.FromDate DESC, r.CondType, r.CondValue, r.HsnSacRateId;

    SELECT TOP (50) x.HsnSacChangeId, x.HsnSacRateId, x.Action, x.Detail, x.ChangedAt, u.FullName AS ChangedByName
    FROM dbo.HsnSacChange x LEFT JOIN dbo.PlatformUsers u ON u.PlatformUserId = x.ChangedBy
    WHERE x.HsnSacId = @Id
    ORDER BY x.HsnSacChangeId DESC;
END
GO

-- A new code (@HsnSacId 0) or a change to one. Returns the id; refuses a code that exists.
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Save
    @HsnSacId    INT,
    @Code        VARCHAR(8),
    @Kind        CHAR(1),
    @Description NVARCHAR(2000),
    @Uqc         VARCHAR(10) = NULL,
    @IsActive    BIT = 1,
    @Version     BIGINT = NULL,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @HsnSacId = 0
    BEGIN
        IF EXISTS (SELECT 1 FROM dbo.HsnSac WHERE Code = @Code) THROW 50010, 'This code is already in the list.', 1;
        INSERT INTO dbo.HsnSac (Code, Kind, Description, Uqc, IsActive, CreatedBy) VALUES (@Code, @Kind, @Description, @Uqc, @IsActive, @UserId);
        SET @HsnSacId = SCOPE_IDENTITY();
        INSERT INTO dbo.HsnSacChange (HsnSacId, Action, Detail, ChangedBy)
        VALUES (@HsnSacId, 'Created', (SELECT @Code AS code, @Kind AS kind, @Description AS description FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId);
    END
    ELSE
    BEGIN
        DECLARE @Old NVARCHAR(MAX) = (SELECT Description AS description, Uqc AS uqc, IsActive AS isActive FROM dbo.HsnSac WHERE HsnSacId = @HsnSacId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        IF @Old IS NULL THROW 50011, 'Code not found.', 1;
        UPDATE dbo.HsnSac SET Description = @Description, Uqc = @Uqc, IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE HsnSacId = @HsnSacId AND (@Version IS NULL OR CONVERT(BIGINT, RowVer) = @Version);
        IF @@ROWCOUNT = 0 THROW 50012, 'Someone changed this code meanwhile. Open it again.', 1;
        INSERT INTO dbo.HsnSacChange (HsnSacId, Action, Detail, ChangedBy)
        VALUES (@HsnSacId, 'Edited', N'{"old":' + @Old + N',"new":' + (SELECT @Description AS description, @Uqc AS uqc, @IsActive AS isActive FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) + N'}', @UserId);
    END
    SELECT @HsnSacId AS HsnSacId;
END
GO

/*
  A rate change from @FromDate. The open rate with the same condition that started earlier ends the day
  before; a rate with the same condition already starting on @FromDate is refused. Returns the new id.
*/
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_RateAdd
    @HsnSacId    INT,
    @FromDate    DATE,
    @CondType    TINYINT,
    @CondValue   DECIMAL(18,2) = NULL,
    @CondText    NVARCHAR(300) = NULL,
    @GstRate     DECIMAL(5,3),
    @CessType    TINYINT = 0,
    @CessPercent DECIMAL(7,3) = NULL,
    @CessPerUnit DECIMAL(18,4) = NULL,
    @Source      NVARCHAR(200) = NULL,
    @Note        NVARCHAR(300) = NULL,
    @IsVerified  BIT = 0,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.HsnSac WHERE HsnSacId = @HsnSacId) THROW 50011, 'Code not found.', 1;
    IF EXISTS (SELECT 1 FROM dbo.HsnSacRate WHERE HsnSacId = @HsnSacId AND FromDate = @FromDate AND CondType = @CondType
               AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N''))
        THROW 50013, 'A rate with this condition already starts on that date.', 1;

    BEGIN TRANSACTION;
    DECLARE @Closed TABLE (HsnSacRateId INT, GstRate DECIMAL(5,3));
    UPDATE dbo.HsnSacRate SET ToDate = DATEADD(DAY, -1, @FromDate)
    OUTPUT inserted.HsnSacRateId, inserted.GstRate INTO @Closed
    WHERE HsnSacId = @HsnSacId AND FromDate < @FromDate AND (ToDate IS NULL OR ToDate >= @FromDate)
      AND CondType = @CondType AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N'');

    -- a later rate with the same condition caps this one
    DECLARE @To DATE = (SELECT DATEADD(DAY, -1, MIN(FromDate)) FROM dbo.HsnSacRate WHERE HsnSacId = @HsnSacId AND FromDate > @FromDate
                        AND CondType = @CondType AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N''));

    INSERT INTO dbo.HsnSacRate (HsnSacId, FromDate, ToDate, CondType, CondValue, CondText, GstRate, CessType, CessPercent, CessPerUnit, Source, Note,
                                IsVerified, VerifiedBy, VerifiedAt, CreatedBy)
    VALUES (@HsnSacId, @FromDate, @To, @CondType, @CondValue, @CondText, @GstRate, @CessType, @CessPercent, @CessPerUnit, @Source, @Note,
            @IsVerified, CASE WHEN @IsVerified = 1 THEN @UserId END, CASE WHEN @IsVerified = 1 THEN DATEADD(MINUTE, 330, GETUTCDATE()) END, @UserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO dbo.HsnSacChange (HsnSacId, HsnSacRateId, Action, Detail, ChangedBy)
    VALUES (@HsnSacId, @Id, 'RateAdded',
            (SELECT @FromDate AS fromDate, @CondType AS condType, @CondValue AS condValue, @CondText AS condText, @GstRate AS gstRate,
                    @CessType AS cessType, @CessPercent AS cessPercent, @CessPerUnit AS cessPerUnit, @Source AS source,
                    (SELECT TOP (1) GstRate FROM @Closed) AS previousRate FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId);
    COMMIT TRANSACTION;
    SELECT @Id AS HsnSacRateId;
END
GO

-- Mark the rates of a code verified: those valid on @AsOn and later (older ones stay as they were).
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Verify
    @HsnSacId INT,
    @AsOn     DATE,
    @UserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.HsnSacRate SET IsVerified = 1, VerifiedBy = @UserId, VerifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE HsnSacId = @HsnSacId AND IsVerified = 0 AND (ToDate IS NULL OR ToDate >= @AsOn);
    DECLARE @N INT = @@ROWCOUNT;
    IF @N > 0
        INSERT INTO dbo.HsnSacChange (HsnSacId, Action, Detail, ChangedBy) VALUES (@HsnSacId, 'Verified', N'{"rates":' + CAST(@N AS NVARCHAR(10)) + N'}', @UserId);
    SELECT @N AS Verified;
END
GO

/*
  What changed in the list after change @SinceId (codes created, rates added): for a tenant on its own
  list (@SinceId = the last change when it took its copy). @Skip / @Take page it, oldest first.
*/
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Changes
    @SinceId BIGINT,
    @Skip  INT = 0,
    @Take  INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SELECT x.HsnSacChangeId, x.Action, x.ChangedAt, h.Code, h.Kind, h.Description, h.Uqc,
           r.HsnSacRateId, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate, r.CessType, r.CessPercent, r.CessPerUnit,
           r.Source, r.IsVerified, COUNT(*) OVER () AS Total
    FROM dbo.HsnSacChange x
    JOIN dbo.HsnSac h ON h.HsnSacId = x.HsnSacId
    LEFT JOIN dbo.HsnSacRate r ON r.HsnSacRateId = x.HsnSacRateId
    WHERE x.HsnSacChangeId > @SinceId AND x.Action IN ('Created', 'RateAdded')
    ORDER BY x.HsnSacChangeId
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;
END
GO

-- Every code (1) and every rate (2): the copy a tenant takes when it starts its own list.
CREATE OR ALTER PROCEDURE dbo.sp_Hsn_Export
AS
BEGIN
    SET NOCOUNT ON;
    SELECT HsnSacId, Code, Kind, Description, Uqc, IsActive FROM dbo.HsnSac ORDER BY Code;
    SELECT r.HsnSacRateId, h.Code, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate, r.CessType, r.CessPercent, r.CessPerUnit,
           r.Source, r.IsVerified
    FROM dbo.HsnSacRate r JOIN dbo.HsnSac h ON h.HsnSacId = r.HsnSacId
    ORDER BY h.Code, r.FromDate;
    SELECT ISNULL(MAX(HsnSacChangeId), 0) AS LastChangeId, DATEADD(MINUTE, 330, GETUTCDATE()) AS TakenAt FROM dbo.HsnSacChange;
END
GO

PRINT 'HSN / SAC master ready. Run 110_Hsn_Sac_Seed.sql for the codes and rates.';
GO
SET NOEXEC OFF;
GO
