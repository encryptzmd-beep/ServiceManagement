/* =============================================================================
   ProjectDB · 85 · Finance: the tenant's own HSN / SAC list
   -----------------------------------------------------------------------------
   A tenant chooses (Finance › Settings, key Gst.HsnList) between the Encryptz standard list (MainDB 109,
   the default: read only, always the latest) and its own list kept here. Its own list starts as a copy
   of the standard list (the API reads MainDB and passes it in); from then on the tenant adds codes and
   rate changes itself. Changes Encryptz makes later are shown as "Standard changes": the tenant takes
   each into its list or ignores it (fin.HsnStdDecision). Gst.HsnCopyChangeId holds the last standard
   change the copy already had.

   The list is for the whole tenant (all branches), like the ledgers' groups: no LocationId.

   ADDS   fin.HsnSac, fin.HsnSacRate, fin.HsnStdDecision; fin.sp_Hsn_* procedures.
   Safe to re-run. Nothing changes for a tenant until it switches to its own list.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF SCHEMA_ID('fin') IS NULL OR OBJECT_ID('fin.Setting') IS NULL OR OBJECT_ID('fin.sp_Setting_Save') IS NULL
BEGIN
    RAISERROR('Run the Finance scripts (62 onwards) on this tenant database first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('fin.HsnSac') IS NULL
CREATE TABLE fin.HsnSac
(
    HsnSacId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_HsnSac PRIMARY KEY,
    CompanyId   INT            NOT NULL,
    Code        VARCHAR(20)    NOT NULL,                 -- standard codes are digits; an own code may be e.g. ZEL-AMC
    Kind        CHAR(1)        NOT NULL,                 -- G goods, S services
    Description NVARCHAR(2000) NOT NULL,
    Uqc         VARCHAR(10)    NULL,
    IsActive    BIT            NOT NULL CONSTRAINT DF_fin_HsnSac_Active DEFAULT (1),
    IsOwn       BIT            NOT NULL CONSTRAINT DF_fin_HsnSac_Own DEFAULT (0),     -- 1 = added by the tenant, not in the standard list
    CreatedBy   INT            NULL,
    CreatedAt   DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_HsnSac_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy  INT            NULL,
    ModifiedAt  DATETIME2(0)   NULL,
    RowVer      ROWVERSION     NOT NULL,
    CONSTRAINT UQ_fin_HsnSac UNIQUE (CompanyId, Code),
    CONSTRAINT CK_fin_HsnSac_Kind CHECK (Kind IN ('G', 'S'))
);
GO

IF OBJECT_ID('fin.HsnSacRate') IS NULL
CREATE TABLE fin.HsnSacRate
(
    HsnSacRateId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_HsnSacRate PRIMARY KEY,
    CompanyId    INT            NOT NULL,
    HsnSacId     INT            NOT NULL CONSTRAINT FK_fin_HsnSacRate_Code REFERENCES fin.HsnSac(HsnSacId),
    FromDate     DATE           NOT NULL,
    ToDate       DATE           NULL,
    CondType     TINYINT        NOT NULL CONSTRAINT DF_fin_HsnSacRate_Cond DEFAULT (0),
    CondValue    DECIMAL(18,2)  NULL,
    CondText     NVARCHAR(300)  NULL,
    GstRate      DECIMAL(5,3)   NOT NULL,
    CessType     TINYINT        NOT NULL CONSTRAINT DF_fin_HsnSacRate_CessType DEFAULT (0),
    CessPercent  DECIMAL(7,3)   NULL,
    CessPerUnit  DECIMAL(18,4)  NULL,
    Source       NVARCHAR(200)  NULL,
    Note         NVARCHAR(300)  NULL,
    IsVerified   BIT            NOT NULL CONSTRAINT DF_fin_HsnSacRate_Verified DEFAULT (0),   -- copied from the standard list
    StdRateId    INT            NULL,                    -- the standard rate (MainDB) it came from
    CreatedBy    INT            NULL,
    CreatedAt    DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_HsnSacRate_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_fin_HsnSacRate_Dates CHECK (ToDate IS NULL OR ToDate >= FromDate),
    CONSTRAINT CK_fin_HsnSacRate_Rate CHECK (GstRate >= 0 AND GstRate <= 40)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_HsnSacRate_Code' AND object_id = OBJECT_ID('fin.HsnSacRate'))
    CREATE INDEX IX_fin_HsnSacRate_Code ON fin.HsnSacRate (HsnSacId, FromDate) INCLUDE (ToDate, GstRate, IsVerified, CondType);
GO

IF OBJECT_ID('fin.HsnStdDecision') IS NULL
CREATE TABLE fin.HsnStdDecision
(
    CompanyId      INT          NOT NULL,
    StdChangeId    BIGINT       NOT NULL,               -- MainDB dbo.HsnSacChange
    Decision       TINYINT      NOT NULL,               -- 1 taken into the own list, 2 ignored
    DecidedBy      INT          NULL,
    DecidedAt      DATETIME2(0) NOT NULL CONSTRAINT DF_fin_HsnStdDecision_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_fin_HsnStdDecision PRIMARY KEY (CompanyId, StdChangeId),
    CONSTRAINT CK_fin_HsnStdDecision CHECK (Decision IN (1, 2))
);
GO

/*
  The copy of the standard list: @Codes [{code,kind,description,uqc,isActive}], @Rates [{code,fromDate,toDate,
  condType,condValue,condText,gstRate,cessType,cessPercent,cessPerUnit,source,isVerified,stdRateId}].
  Only when the tenant has no own list yet (switching back and forth keeps the first one).
*/
CREATE OR ALTER PROCEDURE fin.sp_Hsn_Copy
    @CompanyId    INT,
    @Codes        NVARCHAR(MAX),
    @Rates        NVARCHAR(MAX),
    @LastChangeId BIGINT,
    @UserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF EXISTS (SELECT 1 FROM fin.HsnSac WHERE CompanyId = @CompanyId) BEGIN SELECT CAST(0 AS INT) AS Copied; RETURN; END

    BEGIN TRANSACTION;
    INSERT INTO fin.HsnSac (CompanyId, Code, Kind, Description, Uqc, IsActive, CreatedBy)
    SELECT @CompanyId, j.code, j.kind, j.description, j.uqc, ISNULL(j.isActive, 1), @UserId
    FROM OPENJSON(@Codes) WITH (code VARCHAR(20), kind CHAR(1), description NVARCHAR(2000), uqc VARCHAR(10), isActive BIT) j;
    DECLARE @N INT = @@ROWCOUNT;

    INSERT INTO fin.HsnSacRate (CompanyId, HsnSacId, FromDate, ToDate, CondType, CondValue, CondText, GstRate, CessType, CessPercent, CessPerUnit,
                                Source, IsVerified, StdRateId, CreatedBy)
    SELECT @CompanyId, h.HsnSacId, j.fromDate, j.toDate, j.condType, j.condValue, j.condText, j.gstRate, ISNULL(j.cessType, 0), j.cessPercent, j.cessPerUnit,
           j.source, ISNULL(j.isVerified, 0), j.stdRateId, @UserId
    FROM OPENJSON(@Rates) WITH (code VARCHAR(20), fromDate DATE, toDate DATE, condType TINYINT, condValue DECIMAL(18,2), condText NVARCHAR(300),
                                gstRate DECIMAL(5,3), cessType TINYINT, cessPercent DECIMAL(7,3), cessPerUnit DECIMAL(18,4), source NVARCHAR(200),
                                isVerified BIT, stdRateId INT) j
    JOIN fin.HsnSac h ON h.CompanyId = @CompanyId AND h.Code = j.code;

    EXEC fin.sp_Setting_Save @CompanyId = @CompanyId, @LocationId = 0, @SettingKey = 'Gst.HsnCopyChangeId', @Value = @LastChangeId, @UserId = @UserId;
    COMMIT TRANSACTION;
    SELECT @N AS Copied;
END
GO

-- The own list (same shape as MainDB dbo.sp_Hsn_List; @Status own | notverified | norate | coming; @Codes JSON limits it to those codes).
CREATE OR ALTER PROCEDURE fin.sp_Hsn_List
    @CompanyId INT,
    @Search    NVARCHAR(100) = NULL,
    @Kind      CHAR(1)       = NULL,
    @Status    VARCHAR(12)   = NULL,
    @AsOn      DATE,
    @Skip      INT = 0,
    @Take      INT = 50,
    @Codes     NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @W1 NVARCHAR(100), @W2 NVARCHAR(100), @W3 NVARCHAR(100);
    IF @Search IS NOT NULL
        SELECT @W1 = MAX(CASE WHEN n = 1 THEN value END), @W2 = MAX(CASE WHEN n = 2 THEN value END), @W3 = MAX(CASE WHEN n = 3 THEN value END)
        FROM (SELECT value, ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS n FROM STRING_SPLIT(@Search, N' ') WHERE value <> N'') w;

    ;WITH cur AS (
        SELECT r.HsnSacId, MIN(r.GstRate) AS MinRate, MAX(r.GstRate) AS MaxRate, COUNT(*) AS RateCount,
               MAX(CASE WHEN r.CessType > 0 THEN 1 ELSE 0 END) AS HasCess, MIN(CAST(r.IsVerified AS INT)) AS AllVerified, MAX(r.FromDate) AS SinceDate
        FROM fin.HsnSacRate r
        WHERE r.CompanyId = @CompanyId AND r.FromDate <= @AsOn AND (r.ToDate IS NULL OR r.ToDate >= @AsOn)
        GROUP BY r.HsnSacId),
    fut AS (
        SELECT r.HsnSacId, MIN(r.FromDate) AS ComingFrom FROM fin.HsnSacRate r WHERE r.CompanyId = @CompanyId AND r.FromDate > @AsOn GROUP BY r.HsnSacId),
    hit AS (
        SELECT h.HsnSacId, h.Code, h.Kind, h.Description, h.Uqc, h.IsActive, h.IsOwn,
               c.MinRate, c.MaxRate, ISNULL(c.RateCount, 0) AS RateCount, ISNULL(c.HasCess, 0) AS HasCess,
               CASE WHEN c.HsnSacId IS NULL THEN NULL ELSE c.AllVerified END AS AllVerified, c.SinceDate, f.ComingFrom
        FROM fin.HsnSac h
        LEFT JOIN cur c ON c.HsnSacId = h.HsnSacId
        LEFT JOIN fut f ON f.HsnSacId = h.HsnSacId
        WHERE h.CompanyId = @CompanyId
          AND (@Kind IS NULL OR h.Kind = @Kind)
          AND (@Codes IS NULL OR h.Code IN (SELECT value FROM OPENJSON(@Codes)))
          AND (@Search IS NULL OR h.Code LIKE REPLACE(@Search, N' ', N'') + '%'
               OR (h.Description LIKE N'%' + @W1 + N'%' AND (@W2 IS NULL OR h.Description LIKE N'%' + @W2 + N'%') AND (@W3 IS NULL OR h.Description LIKE N'%' + @W3 + N'%')))
          AND (@Status IS NULL
               OR (@Status = 'own' AND h.IsOwn = 1)
               OR (@Status = 'notverified' AND c.AllVerified = 0)
               OR (@Status = 'norate' AND c.HsnSacId IS NULL)
               OR (@Status = 'coming' AND f.HsnSacId IS NOT NULL)))
    SELECT *, COUNT(*) OVER () AS Total FROM hit ORDER BY Code OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;
END
GO

-- One code of the own list: head (1), rates (2).
CREATE OR ALTER PROCEDURE fin.sp_Hsn_Get
    @CompanyId INT,
    @Code      VARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Id INT = (SELECT HsnSacId FROM fin.HsnSac WHERE CompanyId = @CompanyId AND Code = @Code);
    SELECT h.HsnSacId, h.Code, h.Kind, h.Description, h.Uqc, h.IsActive, h.IsOwn, h.CreatedAt, h.ModifiedAt, CONVERT(BIGINT, h.RowVer) AS Version
    FROM fin.HsnSac h WHERE h.HsnSacId = @Id;
    SELECT r.HsnSacRateId, r.HsnSacId, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate, r.CessType, r.CessPercent, r.CessPerUnit,
           r.Source, r.Note, r.IsVerified, r.StdRateId, r.CreatedAt, u.FullName AS CreatedByName
    FROM fin.HsnSacRate r LEFT JOIN dbo.Users u ON u.UserId = r.CreatedBy
    WHERE r.HsnSacId = @Id
    ORDER BY r.FromDate DESC, r.CondType, r.CondValue, r.HsnSacRateId;
END
GO

-- A new code (@HsnSacId 0; @IsOwn 0 when taken from the standard list) or a change to one.
CREATE OR ALTER PROCEDURE fin.sp_Hsn_Save
    @CompanyId   INT,
    @HsnSacId    INT,
    @Code        VARCHAR(20),
    @Kind        CHAR(1),
    @Description NVARCHAR(2000),
    @Uqc         VARCHAR(10) = NULL,
    @IsActive    BIT = 1,
    @Version     BIGINT = NULL,
    @UserId      INT,
    @IsOwn       BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    IF @HsnSacId = 0
    BEGIN
        IF EXISTS (SELECT 1 FROM fin.HsnSac WHERE CompanyId = @CompanyId AND Code = @Code) THROW 50010, 'This code is already in your list.', 1;
        INSERT INTO fin.HsnSac (CompanyId, Code, Kind, Description, Uqc, IsActive, IsOwn, CreatedBy) VALUES (@CompanyId, @Code, @Kind, @Description, @Uqc, @IsActive, @IsOwn, @UserId);
        SET @HsnSacId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        UPDATE fin.HsnSac SET Description = @Description, Uqc = @Uqc, IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId AND HsnSacId = @HsnSacId AND (@Version IS NULL OR CONVERT(BIGINT, RowVer) = @Version);
        IF @@ROWCOUNT = 0 THROW 50012, 'Someone changed this code meanwhile. Open it again.', 1;
    END
    SELECT @HsnSacId AS HsnSacId;
END
GO

-- A rate change in the own list (same rules as MainDB dbo.sp_Hsn_RateAdd).
CREATE OR ALTER PROCEDURE fin.sp_Hsn_RateAdd
    @CompanyId   INT,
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
    @StdRateId   INT = NULL,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM fin.HsnSac WHERE CompanyId = @CompanyId AND HsnSacId = @HsnSacId) THROW 50011, 'Code not found.', 1;
    IF EXISTS (SELECT 1 FROM fin.HsnSacRate WHERE HsnSacId = @HsnSacId AND FromDate = @FromDate AND CondType = @CondType
               AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N''))
        THROW 50013, 'A rate with this condition already starts on that date.', 1;
    BEGIN TRANSACTION;
    UPDATE fin.HsnSacRate SET ToDate = DATEADD(DAY, -1, @FromDate)
    WHERE HsnSacId = @HsnSacId AND FromDate < @FromDate AND (ToDate IS NULL OR ToDate >= @FromDate)
      AND CondType = @CondType AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N'');
    DECLARE @To DATE = (SELECT DATEADD(DAY, -1, MIN(FromDate)) FROM fin.HsnSacRate WHERE HsnSacId = @HsnSacId AND FromDate > @FromDate
                        AND CondType = @CondType AND ISNULL(CondValue, -1) = ISNULL(@CondValue, -1) AND ISNULL(CondText, N'') = ISNULL(@CondText, N''));
    INSERT INTO fin.HsnSacRate (CompanyId, HsnSacId, FromDate, ToDate, CondType, CondValue, CondText, GstRate, CessType, CessPercent, CessPerUnit,
                                Source, Note, IsVerified, StdRateId, CreatedBy)
    VALUES (@CompanyId, @HsnSacId, @FromDate, @To, @CondType, @CondValue, @CondText, @GstRate, @CessType, @CessPercent, @CessPerUnit,
            @Source, @Note, @IsVerified, @StdRateId, @UserId);
    DECLARE @Id INT = SCOPE_IDENTITY();
    COMMIT TRANSACTION;
    SELECT @Id AS HsnSacRateId;
END
GO

-- Take (1) or ignore (2) a standard change; the decided ones are left out of "Standard changes".
CREATE OR ALTER PROCEDURE fin.sp_Hsn_Decide
    @CompanyId   INT,
    @StdChangeId BIGINT,
    @Decision    TINYINT,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    IF EXISTS (SELECT 1 FROM fin.HsnStdDecision WHERE CompanyId = @CompanyId AND StdChangeId = @StdChangeId)
        UPDATE fin.HsnStdDecision SET Decision = @Decision, DecidedBy = @UserId, DecidedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId AND StdChangeId = @StdChangeId;
    ELSE
        INSERT INTO fin.HsnStdDecision (CompanyId, StdChangeId, Decision, DecidedBy) VALUES (@CompanyId, @StdChangeId, @Decision, @UserId);
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Hsn_Decisions
    @CompanyId INT,
    @SinceId   BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT StdChangeId, Decision FROM fin.HsnStdDecision WHERE CompanyId = @CompanyId AND StdChangeId > @SinceId;
END
GO

-- Which list the tenant uses (Gst.HsnList: Standard | Own; empty = Standard), the copy's last standard change, the own list size.
CREATE OR ALTER PROCEDURE fin.sp_Hsn_Mode
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ISNULL((SELECT SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Gst.HsnList'), N'Standard') AS Mode,
           TRY_CAST((SELECT SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Gst.HsnCopyChangeId') AS BIGINT) AS CopyChangeId,
           (SELECT COUNT(*) FROM fin.HsnSac WHERE CompanyId = @CompanyId) AS OwnCount,
           (SELECT COUNT(*) FROM fin.HsnSac WHERE CompanyId = @CompanyId AND IsOwn = 1) AS OwnCodes;
END
GO

SET NOEXEC OFF;
GO
