/* =============================================================================
   MainDB · 67 · Features ticked against the plan tiers
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-features-by-application.html

   ADDS
     ModuleFeatureTiers     the value of each feature of an application in each tier
                            (Flag: 1 = on; Limit: a number, -1 = no limit; no row = off / 0)
     sp_FeatureTier_List    the Features screen: applications, features, tier values, tiers
     sp_FeatureTier_Save    saves a set of tier values of one application, with an audit row

   The feature's key (ModuleFeatures.FeatureKey) is the code the system will check the
   feature by; it cannot change once saved.

   LIVE CLIENTS: nothing reads ModuleFeatureTiers yet. Plans keep their own feature values
   (PlanFeatures) and subscriptions their snapshot; no company gains or loses anything.

   Run in the SaaS main database AFTER 66. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.ModuleFeatures') IS NULL OR OBJECT_ID('dbo.PlanTiers') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 66_Plan_Tiers_And_Licenses.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Table
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.ModuleFeatureTiers') IS NULL
CREATE TABLE dbo.ModuleFeatureTiers
(
    ModuleId    INT          NOT NULL,
    FeatureKey  NVARCHAR(50) NOT NULL,
    TierId      INT          NOT NULL CONSTRAINT FK_ModuleFeatureTiers_Tier REFERENCES dbo.PlanTiers(TierId),
    Value       INT          NOT NULL,
    UpdatedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_ModuleFeatureTiers_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy   INT          NULL,
    CONSTRAINT PK_ModuleFeatureTiers PRIMARY KEY (ModuleId, FeatureKey, TierId),
    CONSTRAINT FK_ModuleFeatureTiers_Feature FOREIGN KEY (ModuleId, FeatureKey) REFERENCES dbo.ModuleFeatures (ModuleId, FeatureKey),
    CONSTRAINT CK_ModuleFeatureTiers_Value CHECK (Value >= -1)
);
GO

/* -----------------------------------------------------------------------------
   2. Reading the Features screen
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

    -- 2. features (MaxBranches is a license now: not listed)
    SELECT f.ModuleId, f.FeatureKey, f.Name, f.ValueType, ISNULL(f.Description, N'') AS Description, f.SortOrder, f.IsActive
    FROM dbo.ModuleFeatures f
    INNER JOIN dbo.Modules m ON m.ModuleId = f.ModuleId AND m.AppType = N'Commercial'
    WHERE f.FeatureKey <> N'MaxBranches'
    ORDER BY f.ModuleId, f.SortOrder, f.Name;

    -- 3. the value of each feature in each tier
    SELECT t.ModuleId, t.FeatureKey, t.TierId, t.Value
    FROM dbo.ModuleFeatureTiers t;

    -- 4. tiers
    SELECT TierId, TierKey, TierName, SortOrder FROM dbo.PlanTiers ORDER BY SortOrder;
END
GO

/* -----------------------------------------------------------------------------
   3. Saving tier values of one application
      @ValuesJson: [{ "featureKey": "CustomerPortal", "tierId": 2, "value": 1 }, ...]
      value null (or 0 for a Flag) removes the row: off / 0.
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

    IF NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Features belong to a commercial application.' AS Message; RETURN; END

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

    IF EXISTS (SELECT 1 FROM @In i WHERE NOT EXISTS (SELECT 1 FROM dbo.ModuleFeatures f WHERE f.ModuleId = @ModuleId AND f.FeatureKey = i.FeatureKey))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'A feature is not one of this application. Reload the page.' AS Message; RETURN; END

    IF EXISTS (SELECT 1 FROM @In i WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanTiers t WHERE t.TierId = i.TierId))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Unknown tier.' AS Message; RETURN; END

    IF EXISTS (SELECT 1 FROM @In i INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = i.FeatureKey
               WHERE (f.ValueType = N'Flag' AND i.Value NOT IN (0, 1)) OR (f.ValueType = N'Limit' AND i.Value < -1))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'An on / off feature takes on or off; a number feature takes 0 or more (no limit = -1).' AS Message; RETURN; END

    -- a Flag that is off has no row
    UPDATE i SET Value = NULL
    FROM @In i INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = i.FeatureKey
    WHERE f.ValueType = N'Flag' AND i.Value = 0;

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = (SELECT t.FeatureKey, t.TierId, t.Value
                                     FROM dbo.ModuleFeatureTiers t WITH (UPDLOCK, HOLDLOCK)
                                     INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                                     WHERE t.ModuleId = @ModuleId
                                     ORDER BY t.FeatureKey, t.TierId FOR JSON PATH);

    DELETE t FROM dbo.ModuleFeatureTiers t
    INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
    WHERE t.ModuleId = @ModuleId AND i.Value IS NULL;

    UPDATE t SET Value = i.Value, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()), UpdatedBy = @SavedBy
    FROM dbo.ModuleFeatureTiers t
    INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
    WHERE t.ModuleId = @ModuleId AND i.Value IS NOT NULL AND t.Value <> i.Value;

    INSERT INTO dbo.ModuleFeatureTiers (ModuleId, FeatureKey, TierId, Value, UpdatedBy)
    SELECT @ModuleId, i.FeatureKey, i.TierId, i.Value, @SavedBy
    FROM @In i
    WHERE i.Value IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.ModuleFeatureTiers t WHERE t.ModuleId = @ModuleId AND t.FeatureKey = i.FeatureKey AND t.TierId = i.TierId);

    DECLARE @After NVARCHAR(MAX) = (SELECT t.FeatureKey, t.TierId, t.Value
                                    FROM dbo.ModuleFeatureTiers t
                                    INNER JOIN @In i ON i.FeatureKey = t.FeatureKey AND i.TierId = t.TierId
                                    WHERE t.ModuleId = @ModuleId
                                    ORDER BY t.FeatureKey, t.TierId FOR JSON PATH);
    DECLARE @EntityId NVARCHAR(60) = CAST(@ModuleId AS NVARCHAR(10));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'feature.tiers', @EntityType = N'Module',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Features saved.' AS Message;
END
GO

PRINT 'MainDB feature tiers applied.';
GO
