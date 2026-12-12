/* =============================================================================
   MainDB · 68 · A feature in one, several or no application
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-features-shared.html

   One key = one feature. A feature can be in one or more applications (a ModuleFeatures
   row in each, the same name and kind, the same tier values) or in none: a platform
   feature, kept in PlatformFeatures. A key is never both.

   ADDS
     PlatformFeatures        features that are not part of any application
     PlatformFeatureTiers    their value in each tier (Flag: 1 = on; Limit: a number,
                             -1 = no limit; no row = off / 0)
     sp_Feature_SaveShared   saves a feature with the applications it is in (none = platform)
   CHANGES (CREATE OR ALTER, same parameters)
     sp_FeatureTier_List     also lists the platform features, as application 0
     sp_FeatureTier_Save     application 0 = platform; a value of a shared feature is saved
                             in every application the feature is in
     sp_ModuleFeature_Save   refuses a key that is a platform feature

   Tier of a platform feature for a company (when features are read, later): the highest
   tier among the company's plans.

   LIVE CLIENTS: nothing reads these tables yet. Existing features (MaxBranches) are not
   touched; no company gains or loses anything.

   Run in the SaaS main database AFTER 67. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.ModuleFeatureTiers') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 67_Feature_Tiers.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformFeatures') IS NULL
CREATE TABLE dbo.PlatformFeatures
(
    FeatureKey   NVARCHAR(50)  NOT NULL CONSTRAINT PK_PlatformFeatures PRIMARY KEY,
    Name         NVARCHAR(100) NOT NULL,
    ValueType    NVARCHAR(10)  NOT NULL CONSTRAINT CK_PlatformFeatures_Type CHECK (ValueType IN (N'Flag', N'Limit')),
    Description  NVARCHAR(400) NULL,
    SortOrder    INT           NOT NULL CONSTRAINT DF_PlatformFeatures_Sort DEFAULT (0),
    IsActive     BIT           NOT NULL CONSTRAINT DF_PlatformFeatures_Active DEFAULT (1),
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformFeatures_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedAt    DATETIME2(0)  NULL
);
GO

IF OBJECT_ID('dbo.PlatformFeatureTiers') IS NULL
CREATE TABLE dbo.PlatformFeatureTiers
(
    FeatureKey  NVARCHAR(50) NOT NULL CONSTRAINT FK_PlatformFeatureTiers_Feature REFERENCES dbo.PlatformFeatures(FeatureKey),
    TierId      INT          NOT NULL CONSTRAINT FK_PlatformFeatureTiers_Tier REFERENCES dbo.PlanTiers(TierId),
    Value       INT          NOT NULL,
    UpdatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_PlatformFeatureTiers_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy   INT          NULL,
    CONSTRAINT PK_PlatformFeatureTiers PRIMARY KEY (FeatureKey, TierId),
    CONSTRAINT CK_PlatformFeatureTiers_Value CHECK (Value >= -1)
);
GO

/* -----------------------------------------------------------------------------
   2. Reading the Features screen (platform features as application 0)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_FeatureTier_List
AS
BEGIN
    SET NOCOUNT ON;

    -- 1. applications that can have features (commercial), with their feature count
    SELECT m.ModuleId, m.ModuleKey, m.ModuleName, m.IsReleased, m.IsActive, m.SortOrder,
           (SELECT COUNT(*) FROM dbo.ModuleFeatures f WHERE f.ModuleId = m.ModuleId AND f.FeatureKey <> N'MaxBranches') AS FeatureCount
    FROM dbo.Modules m
    WHERE m.AppType = N'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;

    -- 2. features of the applications (MaxBranches is a license now: not listed), then the platform features as ModuleId 0
    SELECT f.ModuleId, f.FeatureKey, f.Name, f.ValueType, ISNULL(f.Description, N'') AS Description, f.SortOrder, f.IsActive
    FROM dbo.ModuleFeatures f
    INNER JOIN dbo.Modules m ON m.ModuleId = f.ModuleId AND m.AppType = N'Commercial'
    WHERE f.FeatureKey <> N'MaxBranches'
    UNION ALL
    SELECT 0, p.FeatureKey, p.Name, p.ValueType, ISNULL(p.Description, N''), p.SortOrder, p.IsActive
    FROM dbo.PlatformFeatures p
    ORDER BY 1, 6, 3;

    -- 3. the value of each feature in each tier
    SELECT t.ModuleId, t.FeatureKey, t.TierId, t.Value FROM dbo.ModuleFeatureTiers t
    UNION ALL
    SELECT 0, p.FeatureKey, p.TierId, p.Value FROM dbo.PlatformFeatureTiers p;

    -- 4. tiers
    SELECT TierId, TierKey, TierName, SortOrder FROM dbo.PlanTiers ORDER BY SortOrder;
END
GO

/* -----------------------------------------------------------------------------
   3. Saving tier values, from the table of one application (0 = platform).
      @ValuesJson: [{ "featureKey": "CustomerPortal", "tierId": 2, "value": 1 }, ...]
      value null (or 0 for a Flag) removes the row: off / 0.
      A feature in several applications gets the value in all of them.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_FeatureTier_Save
    @ModuleId    INT,
    @ValuesJson  NVARCHAR(MAX),
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF ISNULL(@ModuleId, -1) <> 0 AND NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Features belong to a commercial application, or to the platform.' AS Message; RETURN; END

    IF ISJSON(ISNULL(@ValuesJson, N'')) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Nothing to save.' AS Message; RETURN; END

    DECLARE @In TABLE (FeatureKey NVARCHAR(50) NOT NULL, TierId INT NOT NULL, Value INT NULL, PRIMARY KEY (FeatureKey, TierId));
    BEGIN TRY
        INSERT INTO @In (FeatureKey, TierId, Value)
        SELECT j.featureKey, j.tierId, MAX(j.value)
        FROM OPENJSON(@ValuesJson) WITH (featureKey NVARCHAR(50) '$.featureKey', tierId INT '$.tierId', value INT '$.value') j
        WHERE j.featureKey IS NOT NULL AND j.tierId IS NOT NULL
        GROUP BY j.featureKey, j.tierId;
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS INT) AS Success, N'Nothing to save.' AS Message; RETURN;
    END CATCH

    IF NOT EXISTS (SELECT 1 FROM @In)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Nothing to save.' AS Message; RETURN; END

    -- the features of the table that was edited, with their kind
    DECLARE @Kind TABLE (FeatureKey NVARCHAR(50) NOT NULL PRIMARY KEY, ValueType NVARCHAR(10) NOT NULL);
    IF @ModuleId = 0
        INSERT INTO @Kind SELECT p.FeatureKey, p.ValueType FROM dbo.PlatformFeatures p WHERE p.FeatureKey IN (SELECT FeatureKey FROM @In);
    ELSE
        INSERT INTO @Kind SELECT f.FeatureKey, f.ValueType FROM dbo.ModuleFeatures f WHERE f.ModuleId = @ModuleId AND f.FeatureKey IN (SELECT FeatureKey FROM @In);

    IF EXISTS (SELECT 1 FROM @In i WHERE NOT EXISTS (SELECT 1 FROM @Kind k WHERE k.FeatureKey = i.FeatureKey))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'A feature is not one of this application. Reload the page.' AS Message; RETURN; END

    IF EXISTS (SELECT 1 FROM @In i WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanTiers t WHERE t.TierId = i.TierId))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Unknown tier.' AS Message; RETURN; END

    IF EXISTS (SELECT 1 FROM @In i INNER JOIN @Kind k ON k.FeatureKey = i.FeatureKey
               WHERE (k.ValueType = N'Flag' AND i.Value NOT IN (0, 1)) OR (k.ValueType = N'Limit' AND i.Value < -1))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'An on / off feature takes on or off; a number feature takes 0 or more (no limit = -1).' AS Message; RETURN; END

    -- a Flag that is off has no row
    UPDATE i SET Value = NULL FROM @In i INNER JOIN @Kind k ON k.FeatureKey = i.FeatureKey
    WHERE k.ValueType = N'Flag' AND i.Value = 0;

    -- where the values go: the platform, or every application each feature is in
    DECLARE @Places TABLE (ModuleId INT NOT NULL, FeatureKey NVARCHAR(50) NOT NULL, PRIMARY KEY (ModuleId, FeatureKey));
    IF @ModuleId <> 0
        INSERT INTO @Places SELECT f.ModuleId, f.FeatureKey FROM dbo.ModuleFeatures f WHERE f.FeatureKey IN (SELECT FeatureKey FROM @In);

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX), @After NVARCHAR(MAX);

    IF @ModuleId = 0
    BEGIN
        SET @Before = (SELECT t.FeatureKey, t.TierId, t.Value FROM dbo.PlatformFeatureTiers t WITH (UPDLOCK, HOLDLOCK)
                       INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                       ORDER BY t.FeatureKey, t.TierId FOR JSON PATH);

        DELETE t FROM dbo.PlatformFeatureTiers t INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId WHERE i.Value IS NULL;

        UPDATE t SET Value = i.Value, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()), UpdatedBy = @SavedBy
        FROM dbo.PlatformFeatureTiers t INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
        WHERE i.Value IS NOT NULL AND t.Value <> i.Value;

        INSERT INTO dbo.PlatformFeatureTiers (FeatureKey, TierId, Value, UpdatedBy)
        SELECT i.FeatureKey, i.TierId, i.Value, @SavedBy FROM @In i
        WHERE i.Value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.PlatformFeatureTiers t WHERE t.FeatureKey = i.FeatureKey AND t.TierId = i.TierId);

        SET @After = (SELECT t.FeatureKey, t.TierId, t.Value FROM dbo.PlatformFeatureTiers t
                      INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                      ORDER BY t.FeatureKey, t.TierId FOR JSON PATH);
    END
    ELSE
    BEGIN
        SET @Before = (SELECT t.ModuleId, t.FeatureKey, t.TierId, t.Value FROM dbo.ModuleFeatureTiers t WITH (UPDLOCK, HOLDLOCK)
                       INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                       ORDER BY t.FeatureKey, t.TierId, t.ModuleId FOR JSON PATH);

        DELETE t FROM dbo.ModuleFeatureTiers t INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId WHERE i.Value IS NULL;

        UPDATE t SET Value = i.Value, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()), UpdatedBy = @SavedBy
        FROM dbo.ModuleFeatureTiers t INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
        WHERE i.Value IS NOT NULL AND t.Value <> i.Value;

        INSERT INTO dbo.ModuleFeatureTiers (ModuleId, FeatureKey, TierId, Value, UpdatedBy)
        SELECT p.ModuleId, i.FeatureKey, i.TierId, i.Value, @SavedBy
        FROM @In i INNER JOIN @Places p ON p.FeatureKey = i.FeatureKey
        WHERE i.Value IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM dbo.ModuleFeatureTiers t WHERE t.ModuleId = p.ModuleId AND t.FeatureKey = i.FeatureKey AND t.TierId = i.TierId);

        SET @After = (SELECT t.ModuleId, t.FeatureKey, t.TierId, t.Value FROM dbo.ModuleFeatureTiers t
                      INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                      ORDER BY t.FeatureKey, t.TierId, t.ModuleId FOR JSON PATH);
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@ModuleId AS NVARCHAR(10));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'feature.tiers', @EntityType = N'Module',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Features saved.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   4. Saving a feature with the applications it is in
      @ModuleIdsJson: [1, 4]; [] = a platform feature (no application).
      @TiersJson (optional): [{ "tierId": 2, "value": 1 }, ...] sets the tier values;
      null keeps the values the feature has (a new application gets them too).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Feature_SaveShared
    @FeatureKey     NVARCHAR(50),
    @Name           NVARCHAR(100),
    @ValueType      NVARCHAR(10),
    @Description    NVARCHAR(400) = NULL,
    @SortOrder      INT           = 0,
    @IsActive       BIT           = 1,
    @ModuleIdsJson  NVARCHAR(MAX) = N'[]',
    @TiersJson      NVARCHAR(MAX) = NULL,
    @SavedBy        INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @FeatureKey = LTRIM(RTRIM(ISNULL(@FeatureKey, N'')));
    SET @Name = LTRIM(RTRIM(ISNULL(@Name, N'')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, N''))), N'');

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF LEN(@FeatureKey) < 2 OR @FeatureKey LIKE N'%[^A-Za-z0-9_]%'
        SET @Fail = N'The feature key needs 2 to 50 letters, digits or _ (for example CustomerPortal).';
    ELSE IF @FeatureKey = N'MaxBranches'
        SET @Fail = N'MaxBranches is a branch license now; choose another key.';
    ELSE IF @Name = N''
        SET @Fail = N'Give the feature a name.';
    ELSE IF ISNULL(@ValueType, N'') NOT IN (N'Flag', N'Limit')
        SET @Fail = N'A feature is a switch (Flag) or a number (Limit).';
    ELSE IF ISJSON(ISNULL(@ModuleIdsJson, N'[]')) = 0 OR (@TiersJson IS NOT NULL AND ISJSON(@TiersJson) = 0)
        SET @Fail = N'Nothing to save.';
    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    DECLARE @New TABLE (ModuleId INT NOT NULL PRIMARY KEY);
    INSERT INTO @New SELECT DISTINCT CAST(j.value AS INT) FROM OPENJSON(ISNULL(@ModuleIdsJson, N'[]')) j WHERE TRY_CAST(j.value AS INT) IS NOT NULL;

    IF EXISTS (SELECT 1 FROM @New n WHERE NOT EXISTS (SELECT 1 FROM dbo.Modules m WHERE m.ModuleId = n.ModuleId AND m.AppType = N'Commercial'))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Features belong to commercial applications. Reload the page.' AS Message; RETURN; END

    DECLARE @Tiers TABLE (TierId INT NOT NULL PRIMARY KEY, Value INT NULL);
    IF @TiersJson IS NOT NULL
    BEGIN
        INSERT INTO @Tiers (TierId, Value)
        SELECT j.tierId, MAX(j.value) FROM OPENJSON(@TiersJson) WITH (tierId INT '$.tierId', value INT '$.value') j
        WHERE j.tierId IS NOT NULL GROUP BY j.tierId;
        IF EXISTS (SELECT 1 FROM @Tiers t WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanTiers p WHERE p.TierId = t.TierId))
        BEGIN SELECT CAST(0 AS INT) AS Success, N'Unknown tier.' AS Message; RETURN; END
        IF EXISTS (SELECT 1 FROM @Tiers WHERE (@ValueType = N'Flag' AND Value NOT IN (0, 1)) OR (@ValueType = N'Limit' AND Value < -1))
        BEGIN SELECT CAST(0 AS INT) AS Success, N'An on / off feature takes on or off; a number feature takes 0 or more (no limit = -1).' AS Message; RETURN; END
        DELETE FROM @Tiers WHERE Value IS NULL OR (@ValueType = N'Flag' AND Value = 0) OR (@ValueType = N'Limit' AND Value = 0);
    END

    BEGIN TRANSACTION;

    DECLARE @Old TABLE (ModuleId INT NOT NULL PRIMARY KEY);
    INSERT INTO @Old SELECT f.ModuleId FROM dbo.ModuleFeatures f WITH (UPDLOCK, HOLDLOCK) WHERE f.FeatureKey = @FeatureKey;
    DECLARE @WasPlatform BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.PlatformFeatures WITH (UPDLOCK, HOLDLOCK) WHERE FeatureKey = @FeatureKey) THEN 1 ELSE 0 END;
    DECLARE @OldType NVARCHAR(10) = COALESCE((SELECT ValueType FROM dbo.PlatformFeatures WHERE FeatureKey = @FeatureKey),
                                             (SELECT TOP (1) ValueType FROM dbo.ModuleFeatures WHERE FeatureKey = @FeatureKey ORDER BY ModuleId));

    DECLARE @Before NVARCHAR(MAX) = CASE WHEN @OldType IS NULL THEN NULL ELSE
        (SELECT COALESCE(p.Name, f.Name) AS Name, @OldType AS ValueType, COALESCE(p.Description, f.Description) AS Description,
                COALESCE(p.SortOrder, f.SortOrder) AS SortOrder, COALESCE(p.IsActive, f.IsActive) AS IsActive,
                JSON_QUERY(N'[' + ISNULL((SELECT STRING_AGG(CAST(ModuleId AS NVARCHAR(10)), N',') FROM @Old), N'') + N']') AS Applications
         FROM (SELECT 1 AS x) d
         LEFT JOIN dbo.PlatformFeatures p ON p.FeatureKey = @FeatureKey
         OUTER APPLY (SELECT TOP (1) * FROM dbo.ModuleFeatures mf WHERE mf.FeatureKey = @FeatureKey ORDER BY mf.ModuleId) f
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) END;

    -- a plan of an application keeps its value: the feature cannot leave it, or change kind
    DECLARE @Busy NVARCHAR(100) = (SELECT TOP (1) m.ModuleName FROM @Old o
                                   INNER JOIN dbo.Modules m ON m.ModuleId = o.ModuleId
                                   WHERE NOT EXISTS (SELECT 1 FROM @New n WHERE n.ModuleId = o.ModuleId)
                                     AND EXISTS (SELECT 1 FROM dbo.PlanFeatures pf INNER JOIN dbo.Plans pl ON pl.PlanId = pf.PlanId
                                                 WHERE pl.ModuleId = o.ModuleId AND pf.FeatureKey = @FeatureKey));
    IF @Busy IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A plan of ' + @Busy + N' uses this feature: take it out of that plan first.' AS Message; RETURN; END

    IF @OldType IS NOT NULL AND @OldType <> @ValueType
       AND EXISTS (SELECT 1 FROM dbo.PlanFeatures pf INNER JOIN dbo.Plans pl ON pl.PlanId = pf.PlanId
                   WHERE pf.FeatureKey = @FeatureKey AND pl.ModuleId IN (SELECT ModuleId FROM @Old))
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Plans already use this feature: its type cannot change. Add a new feature instead.' AS Message; RETURN; END

    -- the tier values: given, or the ones it has (dropped when the kind changes)
    IF @TiersJson IS NULL AND (@OldType IS NULL OR @OldType = @ValueType)
    BEGIN
        IF @WasPlatform = 1
            INSERT INTO @Tiers SELECT TierId, Value FROM dbo.PlatformFeatureTiers WHERE FeatureKey = @FeatureKey;
        ELSE
            INSERT INTO @Tiers SELECT TierId, Value FROM dbo.ModuleFeatureTiers
            WHERE FeatureKey = @FeatureKey AND ModuleId = (SELECT MIN(ModuleId) FROM @Old);
    END

    -- out of the applications no longer ticked
    DELETE t FROM dbo.ModuleFeatureTiers t WHERE t.FeatureKey = @FeatureKey AND t.ModuleId NOT IN (SELECT ModuleId FROM @New);
    DELETE f FROM dbo.ModuleFeatures f WHERE f.FeatureKey = @FeatureKey AND f.ModuleId NOT IN (SELECT ModuleId FROM @New);

    IF NOT EXISTS (SELECT 1 FROM @New)
    BEGIN
        -- a platform feature
        IF @WasPlatform = 1
            UPDATE dbo.PlatformFeatures
            SET Name = @Name, ValueType = @ValueType, Description = @Description, SortOrder = ISNULL(@SortOrder, 0),
                IsActive = ISNULL(@IsActive, 1), UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE FeatureKey = @FeatureKey;
        ELSE
            INSERT INTO dbo.PlatformFeatures (FeatureKey, Name, ValueType, Description, SortOrder, IsActive)
            VALUES (@FeatureKey, @Name, @ValueType, @Description, ISNULL(@SortOrder, 0), ISNULL(@IsActive, 1));
        DELETE FROM dbo.PlatformFeatureTiers WHERE FeatureKey = @FeatureKey;
        INSERT INTO dbo.PlatformFeatureTiers (FeatureKey, TierId, Value, UpdatedBy) SELECT @FeatureKey, TierId, Value, @SavedBy FROM @Tiers;
    END
    ELSE
    BEGIN
        -- in applications: no longer a platform feature
        DELETE FROM dbo.PlatformFeatureTiers WHERE FeatureKey = @FeatureKey;
        DELETE FROM dbo.PlatformFeatures WHERE FeatureKey = @FeatureKey;

        UPDATE f SET Name = @Name, ValueType = @ValueType, Description = @Description, SortOrder = ISNULL(@SortOrder, 0), IsActive = ISNULL(@IsActive, 1)
        FROM dbo.ModuleFeatures f INNER JOIN @New n ON n.ModuleId = f.ModuleId
        WHERE f.FeatureKey = @FeatureKey;

        INSERT INTO dbo.ModuleFeatures (ModuleId, FeatureKey, Name, ValueType, Description, SortOrder, IsActive)
        SELECT n.ModuleId, @FeatureKey, @Name, @ValueType, @Description, ISNULL(@SortOrder, 0), ISNULL(@IsActive, 1)
        FROM @New n WHERE NOT EXISTS (SELECT 1 FROM dbo.ModuleFeatures f WHERE f.ModuleId = n.ModuleId AND f.FeatureKey = @FeatureKey);

        -- the same tier values in every application
        DELETE FROM dbo.ModuleFeatureTiers WHERE FeatureKey = @FeatureKey;
        INSERT INTO dbo.ModuleFeatureTiers (ModuleId, FeatureKey, TierId, Value, UpdatedBy)
        SELECT n.ModuleId, @FeatureKey, t.TierId, t.Value, @SavedBy FROM @New n CROSS JOIN @Tiers t;
    END

    DECLARE @After NVARCHAR(MAX) =
        (SELECT @Name AS Name, @ValueType AS ValueType, @Description AS Description, ISNULL(@SortOrder, 0) AS SortOrder, ISNULL(@IsActive, 1) AS IsActive,
                JSON_QUERY(N'[' + ISNULL((SELECT STRING_AGG(CAST(ModuleId AS NVARCHAR(10)), N',') FROM @New), N'') + N']') AS Applications,
                JSON_QUERY(ISNULL((SELECT TierId, Value FROM @Tiers ORDER BY TierId FOR JSON PATH), N'[]')) AS Tiers
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @AuditAction NVARCHAR(80) = CASE WHEN @OldType IS NULL THEN N'feature.create' ELSE N'feature.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'Feature',
         @EntityId = @FeatureKey, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Feature saved.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   5. The older one-application save (Plans and prices before 2026-12-12; kept for
      the API): a key that is a platform feature is refused. Otherwise as script 46.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_ModuleFeature_Save
    @ModuleId     INT,
    @FeatureKey   NVARCHAR(50),
    @Name         NVARCHAR(100),
    @ValueType    NVARCHAR(10),
    @Description  NVARCHAR(400) = NULL,
    @SortOrder    INT           = 0,
    @IsActive     BIT           = 1,
    @SavedBy      INT,
    @Ip           NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @FeatureKey = LTRIM(RTRIM(ISNULL(@FeatureKey, N'')));
    SET @Name = LTRIM(RTRIM(ISNULL(@Name, N'')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, N''))), N'');

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF LEN(@FeatureKey) < 2 OR @FeatureKey LIKE N'%[^A-Za-z0-9_]%'
        SET @Fail = N'The feature key needs 2 to 50 letters, digits or _ (for example MaxBranches).';
    ELSE IF @Name = N''
        SET @Fail = N'Give the feature a name.';
    ELSE IF ISNULL(@ValueType, N'') NOT IN (N'Flag', N'Limit')
        SET @Fail = N'A feature is a switch (Flag) or a number (Limit).';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial')
        SET @Fail = N'Features belong to a commercial application.';
    ELSE IF OBJECT_ID('dbo.PlatformFeatures') IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.PlatformFeatures WHERE FeatureKey = @FeatureKey)
        SET @Fail = N'This key is a platform feature. Edit it on the Features page.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = (SELECT f.Name, f.ValueType, f.Description, f.SortOrder, f.IsActive
                                     FROM dbo.ModuleFeatures f WITH (UPDLOCK, HOLDLOCK)
                                     WHERE f.ModuleId = @ModuleId AND f.FeatureKey = @FeatureKey
                                     FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    IF @Before IS NOT NULL
       AND JSON_VALUE(@Before, '$.ValueType') <> @ValueType
       AND EXISTS (SELECT 1 FROM dbo.PlanFeatures pf INNER JOIN dbo.Plans p ON p.PlanId = pf.PlanId
                   WHERE p.ModuleId = @ModuleId AND pf.FeatureKey = @FeatureKey)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Plans already use this feature: its type cannot change. Add a new feature instead.' AS Message; RETURN; END

    IF @Before IS NULL
        INSERT INTO dbo.ModuleFeatures (ModuleId, FeatureKey, Name, ValueType, Description, SortOrder, IsActive)
        VALUES (@ModuleId, @FeatureKey, @Name, @ValueType, @Description, ISNULL(@SortOrder, 0), ISNULL(@IsActive, 1));
    ELSE
        UPDATE dbo.ModuleFeatures
        SET Name = @Name, ValueType = @ValueType, Description = @Description, SortOrder = ISNULL(@SortOrder, 0), IsActive = ISNULL(@IsActive, 1)
        WHERE ModuleId = @ModuleId AND FeatureKey = @FeatureKey;

    DECLARE @After NVARCHAR(MAX) = (SELECT f.Name, f.ValueType, f.Description, f.SortOrder, f.IsActive
                                    FROM dbo.ModuleFeatures f WHERE f.ModuleId = @ModuleId AND f.FeatureKey = @FeatureKey
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @EntityId NVARCHAR(60) = LEFT(CAST(@ModuleId AS NVARCHAR(10)) + N':' + @FeatureKey, 60),
            @AuditAction NVARCHAR(80) = CASE WHEN @Before IS NULL THEN N'feature.create' ELSE N'feature.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'ModuleFeature',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Feature saved.' AS Message;
END
GO

PRINT 'MainDB shared features applied.';
GO
