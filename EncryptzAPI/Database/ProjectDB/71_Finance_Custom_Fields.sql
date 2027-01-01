/* =============================================================================
   ProjectDB (company database) · 71 · Finance: custom fields (page 8)
   -----------------------------------------------------------------------------
   A tenant's own fields. Set up by the owner in Finance Settings › Custom fields and
   filled in on the ledger form (More details). Ledgers only for now; items and voucher
   types use the same tables later (Entity).

     fin.CustomField        label once per tenant and entity, type (1 Text, 2 Number, 3 Date,
                            4 List, 5 Yes/No), list options, for all ledgers or one group and
                            its sub-groups, required, order; deactivated, never deleted
     fin.CustomFieldValue   one value per field per record (NULL = cleared)

     fin.sp_CustomField_List, fin.sp_CustomField_Save, fin.sp_CustomField_Move,
     fin.sp_CustomFieldValue_List, fin.sp_CustomFieldValue_Save
     fin.sp_Ledger_List     again: Find also searches the custom values (replaces script 63's)
     fin.sp_MasterAudit_Search again: names a custom field on the Audit Trail (replaces script 70's)
     A change to either procedure is made here from now on (71 runs after 63 and 70).

   Runs AFTER 62, 63 and 70. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: only adds. No data is seeded.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the company database first.';
ELSE IF OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('fin.AccountGroup') IS NULL OR OBJECT_ID('fin.Ledger') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers yet. Run 62_Finance_Foundation.sql and 63_Finance_Ledgers.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.CustomField') IS NULL
CREATE TABLE fin.CustomField
(
    CustomFieldId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_CustomField PRIMARY KEY,
    CompanyId     INT            NOT NULL,
    Entity        VARCHAR(20)    NOT NULL,              -- 'Ledger' (later 'Item', 'Voucher')
    Label         NVARCHAR(40)   NOT NULL,
    Kind          TINYINT        NOT NULL,              -- 1 Text, 2 Number, 3 Date, 4 List, 5 Yes/No
    Options       NVARCHAR(1000) NULL,                  -- List: the options, one per line
    GroupId       INT            NULL CONSTRAINT FK_fin_CustomField_Group REFERENCES fin.AccountGroup (GroupId),   -- NULL = every ledger
    IsRequired    BIT            NOT NULL CONSTRAINT DF_fin_CustomField_Required DEFAULT (0),
    SortOrder     SMALLINT       NOT NULL CONSTRAINT DF_fin_CustomField_Sort DEFAULT (0),
    IsActive      BIT            NOT NULL CONSTRAINT DF_fin_CustomField_Active DEFAULT (1),
    CreatedBy     INT            NULL,
    CreatedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_CustomField_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy    INT            NULL,
    ModifiedAt    DATETIME2(0)   NULL,
    RowVer        ROWVERSION     NOT NULL,
    CONSTRAINT UX_fin_CustomField_Label UNIQUE (CompanyId, Entity, Label),
    CONSTRAINT CK_fin_CustomField_Kind CHECK (Kind IN (1, 2, 3, 4, 5)),
    CONSTRAINT CK_fin_CustomField_Options CHECK (Kind <> 4 OR LEN(ISNULL(Options, N'')) > 0)
);
GO

IF OBJECT_ID('fin.CustomFieldValue') IS NULL
CREATE TABLE fin.CustomFieldValue
(
    CompanyId     INT           NOT NULL,
    CustomFieldId INT           NOT NULL CONSTRAINT FK_fin_CustomFieldValue_Field REFERENCES fin.CustomField (CustomFieldId),
    RecordId      INT           NOT NULL,               -- Entity Ledger: fin.Ledger.LedgerId
    Value         NVARCHAR(200) NULL,                   -- number with a dot, date yyyy-MM-dd, Yes/No 1/0; NULL = cleared
    ModifiedBy    INT           NULL,
    ModifiedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_CustomFieldValue_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_fin_CustomFieldValue PRIMARY KEY (CustomFieldId, RecordId)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_CustomFieldValue_Record' AND object_id = OBJECT_ID('fin.CustomFieldValue'))
    CREATE INDEX IX_fin_CustomFieldValue_Record ON fin.CustomFieldValue (CompanyId, RecordId) INCLUDE (CustomFieldId, Value);
GO

/* -----------------------------------------------------------------------------
   2. Fields
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_CustomField_List
    @CompanyId INT,
    @Entity    VARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.CustomFieldId, f.Entity, f.Label, f.Kind, f.Options, f.GroupId, g.Name AS GroupName, f.IsRequired, f.SortOrder, f.IsActive,
           (SELECT COUNT(*) FROM fin.CustomFieldValue v WHERE v.CustomFieldId = f.CustomFieldId AND v.Value IS NOT NULL) AS UsedBy,
           CONVERT(BIGINT, f.RowVer) AS Version
    FROM fin.CustomField f
    LEFT JOIN fin.AccountGroup g ON g.GroupId = f.GroupId
    WHERE f.CompanyId = @CompanyId AND f.Entity = @Entity
    ORDER BY f.SortOrder, f.CustomFieldId;
END
GO

/* @Options: one per line (the API trims them). Answers Success, Message, Id. */
CREATE OR ALTER PROCEDURE fin.sp_CustomField_Save
    @CompanyId     INT,
    @CustomFieldId INT = 0,
    @Version       BIGINT = NULL,
    @Entity        VARCHAR(20),
    @Label         NVARCHAR(40),
    @Kind          TINYINT,
    @Options       NVARCHAR(1000) = NULL,
    @GroupId       INT = NULL,
    @IsRequired    BIT = 0,
    @IsActive      BIT = 1,
    @UserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Label = LTRIM(RTRIM(@Label));
    SET @Options = CASE WHEN @Kind = 4 THEN NULLIF(LTRIM(RTRIM(@Options)), N'') END;
    DECLARE @MaxActive INT = 20;

    IF @Entity NOT IN ('Ledger')
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Custom fields are for ledgers only.' AS Message, 0 AS Id; RETURN; END
    IF ISNULL(@Label, N'') = N''
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter the label.' AS Message, 0 AS Id; RETURN; END
    IF @Kind NOT IN (1, 2, 3, 4, 5)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the type.' AS Message, 0 AS Id; RETURN; END
    IF @Kind = 4 AND @Options IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Type the options of the list, one per line.' AS Message, 0 AS Id; RETURN; END
    IF @GroupId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the group.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.CustomField WHERE CompanyId = @CompanyId AND Entity = @Entity AND Label = @Label AND CustomFieldId <> @CustomFieldId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Label + N'" is already a custom field.' AS Message, 0 AS Id; RETURN; END
    IF @IsActive = 1 AND (SELECT COUNT(*) FROM fin.CustomField WHERE CompanyId = @CompanyId AND Entity = @Entity AND IsActive = 1 AND CustomFieldId <> @CustomFieldId) >= @MaxActive
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Up to 20 custom fields can be active. Deactivate one first.' AS Message, 0 AS Id; RETURN; END

    IF @CustomFieldId = 0
    BEGIN
        INSERT INTO fin.CustomField (CompanyId, Entity, Label, Kind, Options, GroupId, IsRequired, SortOrder, IsActive, CreatedBy)
        VALUES (@CompanyId, @Entity, @Label, @Kind, @Options, @GroupId, @IsRequired,
                ISNULL((SELECT MAX(SortOrder) FROM fin.CustomField WHERE CompanyId = @CompanyId AND Entity = @Entity), 0) + 1, 1, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Custom field added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @OldVersion BIGINT, @OldKind TINYINT, @OldEntity VARCHAR(20);
    SELECT @OldVersion = CONVERT(BIGINT, RowVer), @OldKind = Kind, @OldEntity = Entity
    FROM fin.CustomField WHERE CustomFieldId = @CustomFieldId AND CompanyId = @CompanyId;
    IF @OldKind IS NULL OR @OldEntity <> @Entity
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Custom field not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @OldVersion
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This custom field was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END

    DECLARE @Used INT = (SELECT COUNT(*) FROM fin.CustomFieldValue WHERE CustomFieldId = @CustomFieldId AND Value IS NOT NULL);
    IF @Kind <> @OldKind AND @Used > 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The type cannot change: ' + CAST(@Used AS NVARCHAR(10)) + N' ledger' + CASE WHEN @Used = 1 THEN N' has' ELSE N's have' END + N' a value.' AS Message, 0 AS Id;
        RETURN;
    END
    IF @Kind = 4
    BEGIN
        DECLARE @Missing NVARCHAR(200), @MissingUse INT;
        SELECT TOP (1) @Missing = v.Value, @MissingUse = COUNT(*)
        FROM fin.CustomFieldValue v
        WHERE v.CustomFieldId = @CustomFieldId AND v.Value IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM STRING_SPLIT(REPLACE(@Options, CHAR(13), N''), CHAR(10)) o WHERE LTRIM(RTRIM(o.value)) = v.Value)
        GROUP BY v.Value
        ORDER BY COUNT(*) DESC;
        IF @Missing IS NOT NULL
        BEGIN
            SELECT CAST(0 AS BIT) AS Success, N'"' + @Missing + N'" is used by ' + CAST(@MissingUse AS NVARCHAR(10)) + N' ledger' + CASE WHEN @MissingUse = 1 THEN N'' ELSE N's' END + N' and cannot be removed.' AS Message, 0 AS Id;
            RETURN;
        END
    END

    UPDATE fin.CustomField
    SET Label = @Label, Kind = @Kind, Options = @Options, GroupId = @GroupId, IsRequired = @IsRequired, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CustomFieldId = @CustomFieldId AND CompanyId = @CompanyId;
    SELECT CAST(1 AS BIT) AS Success, N'Custom field saved.' AS Message, @CustomFieldId AS Id;
END
GO

/* moves a field one place up (-1) or down (+1) in the order of the ledger form */
CREATE OR ALTER PROCEDURE fin.sp_CustomField_Move
    @CompanyId     INT,
    @CustomFieldId INT,
    @Direction     SMALLINT,
    @UserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Entity VARCHAR(20), @Sort SMALLINT, @OtherId INT, @OtherSort SMALLINT;
    SELECT @Entity = Entity, @Sort = SortOrder FROM fin.CustomField WHERE CustomFieldId = @CustomFieldId AND CompanyId = @CompanyId;
    IF @Entity IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Custom field not found.' AS Message, 0 AS Id; RETURN; END

    /* the order is renumbered 1, 2, 3 … first, so two fields never share a place */
    ;WITH o AS (SELECT SortOrder, ROW_NUMBER() OVER (ORDER BY SortOrder, CustomFieldId) AS n
                FROM fin.CustomField WHERE CompanyId = @CompanyId AND Entity = @Entity)
    UPDATE o SET SortOrder = n;
    SELECT @Sort = SortOrder FROM fin.CustomField WHERE CustomFieldId = @CustomFieldId;

    SELECT TOP (1) @OtherId = CustomFieldId, @OtherSort = SortOrder
    FROM fin.CustomField
    WHERE CompanyId = @CompanyId AND Entity = @Entity
      AND ((@Direction < 0 AND SortOrder < @Sort) OR (@Direction > 0 AND SortOrder > @Sort))
    ORDER BY CASE WHEN @Direction < 0 THEN -SortOrder ELSE SortOrder END;
    IF @OtherId IS NULL
    BEGIN SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @CustomFieldId AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE fin.CustomField SET SortOrder = @OtherSort, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE CustomFieldId = @CustomFieldId;
    UPDATE fin.CustomField SET SortOrder = @Sort, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE CustomFieldId = @OtherId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @CustomFieldId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   3. Values
   ----------------------------------------------------------------------------- */
/* @RecordId NULL: every record of the entity (the ledger list and its Excel) */
CREATE OR ALTER PROCEDURE fin.sp_CustomFieldValue_List
    @CompanyId INT,
    @Entity    VARCHAR(20),
    @RecordId  INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.CustomFieldId, v.RecordId, v.Value
    FROM fin.CustomFieldValue v
    JOIN fin.CustomField f ON f.CustomFieldId = v.CustomFieldId
    WHERE v.CompanyId = @CompanyId AND f.CompanyId = @CompanyId AND f.Entity = @Entity
      AND (@RecordId IS NULL OR v.RecordId = @RecordId) AND v.Value IS NOT NULL;
END
GO

/* @Values: JSON [{ "customFieldId": 1, "value": "…" }], checked by the API first (type, options,
   required, group). Here: only the tenant's fields of the entity, a record of the tenant, and no
   value longer than 200. An empty value clears it. Answers Success, Message, Id. */
CREATE OR ALTER PROCEDURE fin.sp_CustomFieldValue_Save
    @CompanyId INT,
    @Entity    VARCHAR(20),
    @RecordId  INT,
    @Values    NVARCHAR(MAX),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Entity <> 'Ledger' OR NOT EXISTS (SELECT 1 FROM fin.Ledger WHERE LedgerId = @RecordId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Ledger not found.' AS Message, 0 AS Id; RETURN; END

    DECLARE @v TABLE (CustomFieldId INT PRIMARY KEY, Value NVARCHAR(MAX) NULL);
    INSERT INTO @v (CustomFieldId, Value)
    SELECT j.CustomFieldId, NULLIF(LTRIM(RTRIM(j.Value)), N'')
    FROM OPENJSON(ISNULL(@Values, N'[]')) WITH (CustomFieldId INT '$.customFieldId', Value NVARCHAR(MAX) '$.value') j
    WHERE j.CustomFieldId IS NOT NULL;

    IF EXISTS (SELECT 1 FROM @v x WHERE NOT EXISTS (SELECT 1 FROM fin.CustomField f WHERE f.CustomFieldId = x.CustomFieldId AND f.CompanyId = @CompanyId AND f.Entity = @Entity))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Custom field not found.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @v WHERE LEN(Value) > 200)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A custom value is at most 200 characters.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE t SET Value = x.Value, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM fin.CustomFieldValue t JOIN @v x ON x.CustomFieldId = t.CustomFieldId
    WHERE t.RecordId = @RecordId AND t.CompanyId = @CompanyId AND ISNULL(t.Value, N'') <> ISNULL(x.Value, N'');
    INSERT INTO fin.CustomFieldValue (CompanyId, CustomFieldId, RecordId, Value, ModifiedBy)
    SELECT @CompanyId, x.CustomFieldId, @RecordId, x.Value, @UserId
    FROM @v x
    WHERE x.Value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.CustomFieldValue t WHERE t.CustomFieldId = x.CustomFieldId AND t.RecordId = @RecordId);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @RecordId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. The ledger list again (script 63's, and Find also searches the custom values)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_List
    @CompanyId  INT,
    @Search     NVARCHAR(100) = NULL,
    @GroupId    INT = NULL,                 -- this group and its sub-groups
    @Filter     VARCHAR(10) = NULL,         -- party, bank, tax, income, expense
    @Inactive   BIT = 0,                    -- 1: the inactive ones too
    @AfterName  NVARCHAR(150) = NULL,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take NOT BETWEEN 1 AND 1000 SET @Take = 200;

    DECLARE @groups TABLE (GroupId INT PRIMARY KEY);
    IF @GroupId IS NOT NULL
    BEGIN
        ;WITH d AS (SELECT GroupId FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId
                    UNION ALL
                    SELECT c.GroupId FROM fin.AccountGroup c JOIN d ON c.ParentGroupId = d.GroupId)
        INSERT INTO @groups SELECT GroupId FROM d;
    END

    SELECT TOP (@Take)
           l.LedgerId, l.Name, l.Alias, l.GroupId, g.Name AS GroupName, g.LedgerKind, g.Nature, l.PartyRole, l.GSTIN, l.Mobile,
           l.TaxType, l.TaxSide, l.TaxRate, l.IsSystem, l.IsActive,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END)
                   FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId
      AND (@Inactive = 1 OR l.IsActive = 1)
      AND (@AfterName IS NULL OR l.Name > @AfterName)
      AND (@GroupId IS NULL OR l.GroupId IN (SELECT GroupId FROM @groups))
      AND (@Filter IS NULL
           OR (@Filter = 'party'   AND g.LedgerKind = 1)
           OR (@Filter = 'bank'    AND g.LedgerKind IN (2, 3))
           OR (@Filter = 'tax'     AND g.LedgerKind = 4)
           OR (@Filter = 'income'  AND g.Nature = 3)
           OR (@Filter = 'expense' AND g.Nature = 4))
      AND (@Search IS NULL OR l.Name LIKE N'%' + @Search + N'%' OR l.Alias LIKE N'%' + @Search + N'%'
           OR l.GSTIN LIKE @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%'
           OR EXISTS (SELECT 1 FROM fin.CustomFieldValue v JOIN fin.CustomField f ON f.CustomFieldId = v.CustomFieldId
                      WHERE v.RecordId = l.LedgerId AND v.CompanyId = @CompanyId AND f.Entity = 'Ledger' AND f.IsActive = 1
                        AND v.Value LIKE N'%' + @Search + N'%'))
    ORDER BY l.Name;
END
GO

/* -----------------------------------------------------------------------------
   5. The Audit Trail search again (script 70's, and the name of a custom field)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search
    @CompanyId  INT,
    @From       DATE,
    @To         DATE,
    @EntityName VARCHAR(40)   = NULL,
    @UserId     INT           = NULL,
    @Action     CHAR(1)       = NULL,
    @Search     NVARCHAR(100) = NULL,
    @BeforeId   BIGINT        = NULL,
    @Take       INT           = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 100;
    IF @Take > 500 SET @Take = 500;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));

    ;WITH a AS
    (
        SELECT m.AuditId, m.EntityName, m.EntityId, m.Action, m.Changes, m.UserId, m.At, m.Ip,
               CASE m.EntityName
                   WHEN 'Setting'       THEN JSON_VALUE(m.Changes, '$[0].field')
                   WHEN 'Branch'        THEN (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = m.EntityId AND l.CompanyId = m.CompanyId)
                   WHEN 'CostCentre'    THEN (SELECT c.Name FROM fin.CostCentre c WHERE c.CostCentreId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Project'       THEN (SELECT p.Name FROM fin.Project p WHERE p.FinProjectId = m.EntityId AND p.CompanyId = m.CompanyId)
                   WHEN 'VoucherSeries' THEN (SELECT s.Name FROM fin.VoucherSeries s WHERE s.SeriesId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'ApprovalRule'  THEN (SELECT t.Name + N' above ' + FORMAT(r.MinAmount, N'0.##')
                                              FROM fin.ApprovalRule r INNER JOIN fin.VoucherType t ON t.VoucherTypeId = r.VoucherTypeId
                                              WHERE r.ApprovalRuleId = m.EntityId AND r.CompanyId = m.CompanyId)
                   WHEN 'FinancialYear' THEN (SELECT CAST(y.Name AS NVARCHAR(150)) FROM fin.FinancialYear y WHERE y.FinYearId = m.EntityId AND y.CompanyId = m.CompanyId)
                   WHEN 'Group'         THEN (SELECT g.Name FROM fin.AccountGroup g WHERE g.GroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'Ledger'        THEN (SELECT d.Name FROM fin.Ledger d WHERE d.LedgerId = m.EntityId AND d.CompanyId = m.CompanyId)
                   WHEN 'Unit'          THEN (SELECT u.Symbol FROM fin.Unit u WHERE u.UnitId = m.EntityId AND u.CompanyId = m.CompanyId)
                   WHEN 'Godown'        THEN (SELECT w.Name FROM fin.Godown w WHERE w.GodownId = m.EntityId AND w.CompanyId = m.CompanyId)
                   WHEN 'Salesman'      THEN (SELECT s.Name FROM fin.Salesman s WHERE s.SalesmanId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'CustomField'   THEN (SELECT c.Label FROM fin.CustomField c WHERE c.CustomFieldId = m.EntityId AND c.CompanyId = m.CompanyId)
               END AS RecordName,
               /* a record that is gone: the name its change carried (a create or a rename) */
               CASE WHEN JSON_VALUE(m.Changes, '$[0].field') IN ('Name', 'Symbol')
                    THEN NULLIF(JSON_VALUE(m.Changes, '$[0].new'), N'') END AS GoneName
        FROM fin.MasterAudit m
        WHERE m.CompanyId = @CompanyId
          AND m.At >= @From AND m.At < @End
          AND (@BeforeId IS NULL OR m.AuditId < @BeforeId)
          AND (@EntityName IS NULL OR m.EntityName = @EntityName)
          AND (@UserId IS NULL OR m.UserId = @UserId)
          AND (@Action IS NULL OR m.Action = @Action)
    )
    SELECT TOP (@Take + 1) a.AuditId, a.EntityName, a.EntityId, a.Action, a.Changes, a.UserId, u.FullName AS UserName, a.At, a.Ip,
           COALESCE(a.RecordName, a.GoneName + N' (removed)', N'#' + CAST(a.EntityId AS NVARCHAR(12))) AS RecordName
    FROM a
    LEFT JOIN dbo.Users u ON u.UserId = a.UserId
    WHERE @Search IS NULL OR a.RecordName LIKE @Like OR a.Changes LIKE @Like
    ORDER BY a.AuditId DESC;
END
GO

PRINT 'Finance custom fields (page 8) are in place.';
GO

SET NOEXEC OFF;
GO
