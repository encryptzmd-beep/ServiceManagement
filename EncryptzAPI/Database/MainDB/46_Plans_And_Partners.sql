/* =============================================================================
   MainDB · 46 · Plans, prices, features, user license price and sales partners
   -----------------------------------------------------------------------------
   SaaS plan, Phase 2 (docs/SaaS-Platform-Plan.md). The catalogue only: nothing here
   limits, bills or changes a company. Subscriptions and limits come in Phase 3.

   ADDS
     Plans                  the plans of each product (dbo.Modules, commercial applications)
     PlanPrices             price per billing cycle with history; a price in use is never edited
     ModuleFeatures         what a plan of a product can switch on (Flag) or limit (Limit)
     PlanFeatures           the value of each feature in a plan; no row = off / 0
     UserLicensePrices      one platform-wide price of an extra user, with history
     SalesPartners          partners who bring companies; system partner Direct (self sign-up)
     Companies.PartnerId    every company's partner; existing companies get Direct.
                            NOT NULL with a default of Direct, so every existing insert
                            (company creation, provisioning) keeps working unchanged.
     CompanyPartnerHistory  each change of a company's partner
     procedures             sp_Catalogue_Get, sp_Plan_Save, sp_PlanPrice_Set,
                            sp_ModuleFeature_Save, sp_UserLicensePrice_Set, sp_UserLicensePrice_List,
                            sp_SalesPartner_List, sp_SalesPartner_Save, fn_SalesPartner_DirectId
     seed                   a Free plan (1 user, ads, MaxBranches 1) for each commercial product
                            that has no plan yet; the feature MaxBranches for each such product

   Every save writes its platform audit row in the same transaction.

   Run in the SaaS main database AFTER 42_Platform_Users.sql. SAFE TO RE-RUN. The old API
   ignores everything here.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Modules') IS NULL OR OBJECT_ID('dbo.Companies') IS NULL
   OR OBJECT_ID('dbo.PlatformAuditLog') IS NULL OR COL_LENGTH('dbo.Modules', 'AppType') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 21_Applications.sql and 42_Platform_Users.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Plans
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.Plans') IS NULL
CREATE TABLE dbo.Plans
(
    PlanId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Plans PRIMARY KEY,
    ModuleId        INT           NOT NULL CONSTRAINT FK_Plans_Module REFERENCES dbo.Modules(ModuleId),
    PlanCode        NVARCHAR(40)  NOT NULL,
    PlanName        NVARCHAR(100) NOT NULL,
    SortOrder       INT           NOT NULL CONSTRAINT DF_Plans_Sort DEFAULT (0),
    Description     NVARCHAR(400) NULL,
    IsFree          BIT           NOT NULL CONSTRAINT DF_Plans_IsFree DEFAULT (0),
    IsDefaultTrial  BIT           NOT NULL CONSTRAINT DF_Plans_IsDefaultTrial DEFAULT (0),
    TrialDays       INT           NOT NULL CONSTRAINT DF_Plans_TrialDays DEFAULT (0),
    GraceDays       INT           NOT NULL CONSTRAINT DF_Plans_GraceDays DEFAULT (7),
    IncludedUsers   INT           NOT NULL CONSTRAINT DF_Plans_IncludedUsers DEFAULT (1),
    ShowAds         BIT           NOT NULL CONSTRAINT DF_Plans_ShowAds DEFAULT (0),
    IsPublic        BIT           NOT NULL CONSTRAINT DF_Plans_IsPublic DEFAULT (1),
    IsActive        BIT           NOT NULL CONSTRAINT DF_Plans_IsActive DEFAULT (1),
    CreatedBy       INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_Plans_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy       INT           NULL,
    UpdatedAt       DATETIME2(0)  NULL,
    RowVer          ROWVERSION,
    CONSTRAINT UQ_Plans_Module_Code UNIQUE (ModuleId, PlanCode),
    CONSTRAINT CK_Plans_Days    CHECK (TrialDays BETWEEN 0 AND 365 AND GraceDays BETWEEN 0 AND 90),
    CONSTRAINT CK_Plans_Users   CHECK (IncludedUsers BETWEEN 1 AND 100000),
    CONSTRAINT CK_Plans_FreeTrial CHECK (NOT (IsFree = 1 AND IsDefaultTrial = 1)),
    CONSTRAINT CK_Plans_Trial   CHECK (IsDefaultTrial = 0 OR TrialDays >= 1)
);
GO

/* one active Free plan per product (the plan a company drops to), at most one default trial */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Plans_Free' AND object_id = OBJECT_ID('dbo.Plans'))
    CREATE UNIQUE INDEX UX_Plans_Free ON dbo.Plans(ModuleId) WHERE IsFree = 1 AND IsActive = 1;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Plans_DefaultTrial' AND object_id = OBJECT_ID('dbo.Plans'))
    CREATE UNIQUE INDEX UX_Plans_DefaultTrial ON dbo.Plans(ModuleId) WHERE IsDefaultTrial = 1 AND IsActive = 1;
GO

/* -----------------------------------------------------------------------------
   2. PlanPrices: a row in use (EffectiveFrom on or before today) is only ever ended
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlanPrices') IS NULL
CREATE TABLE dbo.PlanPrices
(
    PlanPriceId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlanPrices PRIMARY KEY,
    PlanId         INT           NOT NULL CONSTRAINT FK_PlanPrices_Plan REFERENCES dbo.Plans(PlanId),
    BillingCycle   NVARCHAR(12)  NOT NULL,
    Price          DECIMAL(12,2) NOT NULL,
    GstPercent     DECIMAL(5,2)  NOT NULL,
    EffectiveFrom  DATE          NOT NULL,
    EffectiveTo    DATE          NULL,
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_PlanPrices_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_PlanPrices_Cycle  CHECK (BillingCycle IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')),
    CONSTRAINT CK_PlanPrices_Amount CHECK (Price >= 0 AND GstPercent BETWEEN 0 AND 28),
    CONSTRAINT CK_PlanPrices_Dates  CHECK (EffectiveTo IS NULL OR EffectiveTo >= EffectiveFrom)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlanPrices_Plan' AND object_id = OBJECT_ID('dbo.PlanPrices'))
    CREATE INDEX IX_PlanPrices_Plan ON dbo.PlanPrices(PlanId, BillingCycle, EffectiveFrom);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlanPrices_Open' AND object_id = OBJECT_ID('dbo.PlanPrices'))
    CREATE UNIQUE INDEX UX_PlanPrices_Open ON dbo.PlanPrices(PlanId, BillingCycle) WHERE EffectiveTo IS NULL;
GO

/* -----------------------------------------------------------------------------
   3. ModuleFeatures and PlanFeatures
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.ModuleFeatures') IS NULL
CREATE TABLE dbo.ModuleFeatures
(
    ModuleId     INT           NOT NULL CONSTRAINT FK_ModuleFeatures_Module REFERENCES dbo.Modules(ModuleId),
    FeatureKey   NVARCHAR(50)  NOT NULL,
    Name         NVARCHAR(100) NOT NULL,
    ValueType    NVARCHAR(10)  NOT NULL,
    Description  NVARCHAR(400) NULL,
    SortOrder    INT           NOT NULL CONSTRAINT DF_ModuleFeatures_Sort DEFAULT (0),
    IsActive     BIT           NOT NULL CONSTRAINT DF_ModuleFeatures_IsActive DEFAULT (1),
    CONSTRAINT PK_ModuleFeatures PRIMARY KEY (ModuleId, FeatureKey),
    CONSTRAINT CK_ModuleFeatures_Type CHECK (ValueType IN (N'Flag', N'Limit'))
);
GO

/* Value: a Flag is 0 or 1; a Limit is a number, -1 = no limit. */
IF OBJECT_ID('dbo.PlanFeatures') IS NULL
CREATE TABLE dbo.PlanFeatures
(
    PlanId      INT          NOT NULL CONSTRAINT FK_PlanFeatures_Plan REFERENCES dbo.Plans(PlanId),
    FeatureKey  NVARCHAR(50) NOT NULL,
    Value       INT          NOT NULL,
    CONSTRAINT PK_PlanFeatures PRIMARY KEY (PlanId, FeatureKey),
    CONSTRAINT CK_PlanFeatures_Value CHECK (Value >= -1)
);
GO

/* -----------------------------------------------------------------------------
   4. UserLicensePrices (platform-wide)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.UserLicensePrices') IS NULL
CREATE TABLE dbo.UserLicensePrices
(
    UserLicensePriceId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserLicensePrices PRIMARY KEY,
    BillingCycle   NVARCHAR(12)  NOT NULL,
    Price          DECIMAL(12,2) NOT NULL,
    GstPercent     DECIMAL(5,2)  NOT NULL,
    EffectiveFrom  DATE          NOT NULL,
    EffectiveTo    DATE          NULL,
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_UserLicensePrices_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_UserLicensePrices_Cycle  CHECK (BillingCycle IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')),
    CONSTRAINT CK_UserLicensePrices_Amount CHECK (Price >= 0 AND GstPercent BETWEEN 0 AND 28),
    CONSTRAINT CK_UserLicensePrices_Dates  CHECK (EffectiveTo IS NULL OR EffectiveTo >= EffectiveFrom)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_UserLicensePrices_Cycle' AND object_id = OBJECT_ID('dbo.UserLicensePrices'))
    CREATE INDEX IX_UserLicensePrices_Cycle ON dbo.UserLicensePrices(BillingCycle, EffectiveFrom);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_UserLicensePrices_Open' AND object_id = OBJECT_ID('dbo.UserLicensePrices'))
    CREATE UNIQUE INDEX UX_UserLicensePrices_Open ON dbo.UserLicensePrices(BillingCycle) WHERE EffectiveTo IS NULL;
GO

/* -----------------------------------------------------------------------------
   5. SalesPartners, with the system partner Direct
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.SalesPartners') IS NULL
CREATE TABLE dbo.SalesPartners
(
    PartnerId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SalesPartners PRIMARY KEY,
    PartnerCode    NVARCHAR(30)  NOT NULL,
    PartnerName    NVARCHAR(200) NOT NULL,
    ContactPerson  NVARCHAR(150) NULL,
    Mobile         NVARCHAR(20)  NULL,
    Email          NVARCHAR(256) NULL,
    GSTIN          NVARCHAR(15)  NULL,
    Address        NVARCHAR(400) NULL,
    City           NVARCHAR(100) NULL,
    State          NVARCHAR(100) NULL,
    ReferralCode   VARCHAR(16)   NOT NULL,
    IsSystem       BIT           NOT NULL CONSTRAINT DF_SalesPartners_IsSystem DEFAULT (0),
    IsActive       BIT           NOT NULL CONSTRAINT DF_SalesPartners_IsActive DEFAULT (1),
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_SalesPartners_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy      INT           NULL,
    UpdatedAt      DATETIME2(0)  NULL,
    RowVer         ROWVERSION,
    CONSTRAINT UQ_SalesPartners_Code UNIQUE (PartnerCode),
    CONSTRAINT UQ_SalesPartners_Referral UNIQUE (ReferralCode),
    CONSTRAINT CK_SalesPartners_SystemActive CHECK (IsSystem = 0 OR IsActive = 1)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SalesPartners_Name' AND object_id = OBJECT_ID('dbo.SalesPartners'))
    CREATE INDEX IX_SalesPartners_Name ON dbo.SalesPartners(IsActive, PartnerName);
GO

/* A random referral code: 10 letters and digits without look-alikes (no 0, O, 1, I, L). */
CREATE OR ALTER PROCEDURE dbo.sp_SalesPartner_NewReferralCode
    @Code VARCHAR(16) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Alphabet VARCHAR(32) = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', @Try INT = 0;
    WHILE @Try < 20
    BEGIN
        DECLARE @Bytes VARBINARY(10) = CRYPT_GEN_RANDOM(10), @i INT = 1;
        SET @Code = '';
        WHILE @i <= 10
        BEGIN
            SET @Code = @Code + SUBSTRING(@Alphabet, (CAST(SUBSTRING(@Bytes, @i, 1) AS INT) % LEN(@Alphabet)) + 1, 1);
            SET @i += 1;
        END
        IF NOT EXISTS (SELECT 1 FROM dbo.SalesPartners WHERE ReferralCode = @Code) RETURN;
        SET @Try += 1;
    END
    RAISERROR('Could not make a free referral code.', 16, 1);
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SalesPartners WHERE IsSystem = 1 AND PartnerCode = N'DIRECT')
BEGIN
    DECLARE @DirectCode VARCHAR(16);
    EXEC dbo.sp_SalesPartner_NewReferralCode @Code = @DirectCode OUTPUT;
    INSERT INTO dbo.SalesPartners (PartnerCode, PartnerName, ReferralCode, IsSystem, IsActive)
    VALUES (N'DIRECT', N'Direct', @DirectCode, 1, 1);
END
GO

/* The id of Direct: the default partner of a company (self sign-up and every older insert).
   Created once: the default of Companies.PartnerId uses it, so it cannot be altered later. */
IF OBJECT_ID('dbo.fn_SalesPartner_DirectId') IS NULL
    EXEC (N'CREATE FUNCTION dbo.fn_SalesPartner_DirectId()
RETURNS INT
AS
BEGIN
    RETURN (SELECT TOP 1 PartnerId FROM dbo.SalesPartners WHERE IsSystem = 1 AND PartnerCode = N''DIRECT'' ORDER BY PartnerId);
END');
GO

/* -----------------------------------------------------------------------------
   6. Companies.PartnerId (Direct for every existing company) and its history
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'PartnerId') IS NULL
    ALTER TABLE dbo.Companies ADD PartnerId INT NOT NULL
        CONSTRAINT DF_Companies_PartnerId DEFAULT (dbo.fn_SalesPartner_DirectId()) WITH VALUES;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_Companies_Partner')
    ALTER TABLE dbo.Companies ADD CONSTRAINT FK_Companies_Partner FOREIGN KEY (PartnerId) REFERENCES dbo.SalesPartners(PartnerId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Companies_Partner' AND object_id = OBJECT_ID('dbo.Companies'))
    CREATE INDEX IX_Companies_Partner ON dbo.Companies(PartnerId);
GO

IF OBJECT_ID('dbo.CompanyPartnerHistory') IS NULL
CREATE TABLE dbo.CompanyPartnerHistory
(
    CompanyPartnerHistoryId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CompanyPartnerHistory PRIMARY KEY,
    CompanyId     INT            NOT NULL CONSTRAINT FK_CompanyPartnerHistory_Company REFERENCES dbo.Companies(CompanyId),
    OldPartnerId  INT            NULL     CONSTRAINT FK_CompanyPartnerHistory_Old REFERENCES dbo.SalesPartners(PartnerId),
    NewPartnerId  INT            NOT NULL CONSTRAINT FK_CompanyPartnerHistory_New REFERENCES dbo.SalesPartners(PartnerId),
    ChangedBy     INT            NULL,
    ChangedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_CompanyPartnerHistory_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Reason        NVARCHAR(400)  NULL
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanyPartnerHistory_Company' AND object_id = OBJECT_ID('dbo.CompanyPartnerHistory'))
    CREATE INDEX IX_CompanyPartnerHistory_Company ON dbo.CompanyPartnerHistory(CompanyId, ChangedAt);
GO

/* -----------------------------------------------------------------------------
   7. Seed: MaxBranches for each commercial product, and a Free plan where a product has none
   ----------------------------------------------------------------------------- */
INSERT INTO dbo.ModuleFeatures (ModuleId, FeatureKey, Name, ValueType, Description, SortOrder)
SELECT m.ModuleId, N'MaxBranches', N'Branches', N'Limit', N'How many branches the company can have (-1 = no limit).', 10
FROM dbo.Modules m
WHERE m.AppType = N'Commercial'
  AND NOT EXISTS (SELECT 1 FROM dbo.ModuleFeatures f WHERE f.ModuleId = m.ModuleId AND f.FeatureKey = N'MaxBranches');
GO

INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, SortOrder, Description, IsFree, IsDefaultTrial, TrialDays, GraceDays, IncludedUsers, ShowAds, IsPublic, IsActive)
SELECT m.ModuleId, N'FREE', N'Free', 0, N'Free for ever, with ads. A company drops to this plan when a trial or paid period ends.', 1, 0, 0, 0, 1, 1, 1, 1
FROM dbo.Modules m
WHERE m.AppType = N'Commercial'
  AND NOT EXISTS (SELECT 1 FROM dbo.Plans p WHERE p.ModuleId = m.ModuleId);
GO

INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value)
SELECT p.PlanId, N'MaxBranches', 1
FROM dbo.Plans p
WHERE p.IsFree = 1 AND p.PlanCode = N'FREE'
  AND EXISTS (SELECT 1 FROM dbo.ModuleFeatures f WHERE f.ModuleId = p.ModuleId AND f.FeatureKey = N'MaxBranches')
  AND NOT EXISTS (SELECT 1 FROM dbo.PlanFeatures pf WHERE pf.PlanId = p.PlanId AND pf.FeatureKey = N'MaxBranches');
GO

/* -----------------------------------------------------------------------------
   8. Reading the catalogue (one call for the Plans and prices screen)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Catalogue_Get
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    -- 1. products: the commercial applications
    SELECT m.ModuleId, m.ModuleKey, m.ModuleName, m.Icon, m.IsReleased, m.IsActive, m.SortOrder
    FROM dbo.Modules m
    WHERE m.AppType = N'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;

    -- 2. plans
    SELECT p.PlanId, p.ModuleId, p.PlanCode, p.PlanName, p.SortOrder, ISNULL(p.Description, N'') AS Description,
           p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays, p.IncludedUsers, p.ShowAds, p.IsPublic, p.IsActive,
           CONVERT(VARCHAR(20), CAST(p.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.Plans p
    INNER JOIN dbo.Modules m ON m.ModuleId = p.ModuleId AND m.AppType = N'Commercial'
    ORDER BY p.ModuleId, p.SortOrder, p.PlanName;

    -- 3. prices: every row (history included), newest first per cycle
    SELECT pp.PlanPriceId, pp.PlanId, pp.BillingCycle, pp.Price, pp.GstPercent, pp.EffectiveFrom, pp.EffectiveTo,
           CAST(CASE WHEN pp.EffectiveFrom <= @Today AND (pp.EffectiveTo IS NULL OR pp.EffectiveTo >= @Today) THEN 1 ELSE 0 END AS BIT) AS IsCurrent
    FROM dbo.PlanPrices pp
    ORDER BY pp.PlanId, pp.BillingCycle, pp.EffectiveFrom DESC;

    -- 4. features of each product
    SELECT f.ModuleId, f.FeatureKey, f.Name, f.ValueType, ISNULL(f.Description, N'') AS Description, f.SortOrder, f.IsActive
    FROM dbo.ModuleFeatures f
    ORDER BY f.ModuleId, f.SortOrder, f.Name;

    -- 5. feature values of each plan
    SELECT pf.PlanId, pf.FeatureKey, pf.Value
    FROM dbo.PlanFeatures pf;
END
GO

/* -----------------------------------------------------------------------------
   9. Saving a plan with its feature values
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Plan_Save
    @PlanId          INT,
    @ModuleId        INT,
    @PlanCode        NVARCHAR(40),
    @PlanName        NVARCHAR(100),
    @SortOrder       INT           = 0,
    @Description     NVARCHAR(400) = NULL,
    @IsFree          BIT           = 0,
    @IsDefaultTrial  BIT           = 0,
    @TrialDays       INT           = 0,
    @GraceDays       INT           = 7,
    @IncludedUsers   INT           = 1,
    @ShowAds         BIT           = 0,
    @IsPublic        BIT           = 1,
    @IsActive        BIT           = 1,
    @RowVer          VARCHAR(20)   = NULL,
    @FeaturesJson    NVARCHAR(MAX) = NULL,
    @SavedBy         INT,
    @Ip              NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SET @PlanId    = ISNULL(@PlanId, 0);
    SET @PlanCode  = UPPER(LTRIM(RTRIM(ISNULL(@PlanCode, N''))));
    SET @PlanName  = LTRIM(RTRIM(ISNULL(@PlanName, N'')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, N''))), N'');
    SET @IsFree = ISNULL(@IsFree, 0);
    SET @IsDefaultTrial = CASE WHEN @IsFree = 1 THEN 0 ELSE ISNULL(@IsDefaultTrial, 0) END;
    SET @TrialDays = CASE WHEN @IsFree = 1 THEN 0 ELSE ISNULL(@TrialDays, 0) END;
    SET @IsActive = ISNULL(@IsActive, 1);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @PlanCode = N'' OR @PlanCode LIKE N'%[^A-Z0-9_-]%' OR LEN(@PlanCode) < 2
        SET @Fail = N'The plan code needs 2 to 40 letters, digits, - or _.';
    ELSE IF @PlanName = N''
        SET @Fail = N'Give the plan a name.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial')
        SET @Fail = N'Plans belong to a commercial application.';
    ELSE IF ISNULL(@TrialDays, -1) NOT BETWEEN 0 AND 365 OR ISNULL(@GraceDays, -1) NOT BETWEEN 0 AND 90
        SET @Fail = N'Trial days are 0 to 365 and grace days 0 to 90.';
    ELSE IF ISNULL(@IncludedUsers, 0) NOT BETWEEN 1 AND 100000
        SET @Fail = N'A plan includes at least 1 user.';
    ELSE IF @IsDefaultTrial = 1 AND @TrialDays < 1
        SET @Fail = N'The default trial plan needs at least 1 trial day.';
    ELSE IF @IsDefaultTrial = 1 AND @IsActive = 0
        SET @Fail = N'An inactive plan cannot be the default trial.';
    ELSE IF @FeaturesJson IS NOT NULL AND ISJSON(@FeaturesJson) = 0
        SET @Fail = N'The feature values are not valid.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS PlanId; RETURN; END

    DECLARE @Features TABLE (FeatureKey NVARCHAR(50) PRIMARY KEY, Value INT NOT NULL);
    INSERT INTO @Features (FeatureKey, Value)
    SELECT f.FeatureKey, MAX(TRY_CAST(j.[value] AS INT))
    FROM OPENJSON(ISNULL(@FeaturesJson, N'[]')) WITH (featureKey NVARCHAR(50) '$.featureKey', [value] NVARCHAR(20) '$.value') j
    INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = j.featureKey
    GROUP BY f.FeatureKey;

    IF EXISTS (SELECT 1 FROM @Features w
               INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = w.FeatureKey
               WHERE w.Value IS NULL OR w.Value < -1 OR (f.ValueType = N'Flag' AND w.Value NOT IN (0, 1)))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'A switch is on or off; a limit is a number (-1 = no limit).' AS Message, 0 AS PlanId; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = NULL, @IsNew BIT = CASE WHEN @PlanId = 0 THEN 1 ELSE 0 END;

    IF @IsNew = 0
    BEGIN
        DECLARE @OldModule INT, @OldVer VARCHAR(20), @OldFree BIT, @OldActive BIT;
        SELECT @OldModule = ModuleId, @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1), @OldFree = IsFree, @OldActive = IsActive
        FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE PlanId = @PlanId;

        IF @OldModule IS NULL
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Plan not found.' AS Message, 0 AS PlanId; RETURN; END
        IF @OldModule <> @ModuleId
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A plan cannot move to another application.' AS Message, 0 AS PlanId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @OldVer
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this plan meanwhile. Open it again and repeat your change.' AS Message, 0 AS PlanId; RETURN; END

        -- the product's Free plan stays: a company drops to it when a period ends
        IF @OldFree = 1 AND @OldActive = 1 AND (@IsFree = 0 OR @IsActive = 0)
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This is the Free plan of the application; it stays free and active. Make another plan Free first.' AS Message, 0 AS PlanId; RETURN; END

        SET @Before = (SELECT p.PlanCode, p.PlanName, p.SortOrder, p.Description, p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays,
                              p.IncludedUsers, p.ShowAds, p.IsPublic, p.IsActive,
                              (SELECT pf.FeatureKey, pf.Value FROM dbo.PlanFeatures pf WHERE pf.PlanId = p.PlanId ORDER BY pf.FeatureKey FOR JSON PATH) AS Features
                       FROM dbo.Plans p WHERE p.PlanId = @PlanId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    END

    IF EXISTS (SELECT 1 FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE ModuleId = @ModuleId AND PlanCode = @PlanCode AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Another plan of this application has this code.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsFree = 1 AND @IsActive = 1 AND EXISTS (SELECT 1 FROM dbo.Plans WHERE ModuleId = @ModuleId AND IsFree = 1 AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This application already has a Free plan.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsDefaultTrial = 1 AND EXISTS (SELECT 1 FROM dbo.Plans WHERE ModuleId = @ModuleId AND IsDefaultTrial = 1 AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Another plan of this application is already the default trial.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsFree = 1 AND EXISTS (SELECT 1 FROM dbo.PlanPrices WHERE PlanId = @PlanId AND (EffectiveTo IS NULL OR EffectiveTo >= CAST(@Now AS DATE)))
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A Free plan has no price: end its prices first.' AS Message, 0 AS PlanId; RETURN; END

    IF @IsNew = 1
    BEGIN
        INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, SortOrder, Description, IsFree, IsDefaultTrial, TrialDays, GraceDays,
                               IncludedUsers, ShowAds, IsPublic, IsActive, CreatedBy)
        VALUES (@ModuleId, @PlanCode, @PlanName, ISNULL(@SortOrder, 0), @Description, @IsFree, @IsDefaultTrial, @TrialDays, @GraceDays,
                @IncludedUsers, ISNULL(@ShowAds, 0), ISNULL(@IsPublic, 1), @IsActive, @SavedBy);
        SET @PlanId = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE dbo.Plans
        SET PlanCode = @PlanCode, PlanName = @PlanName, SortOrder = ISNULL(@SortOrder, 0), Description = @Description,
            IsFree = @IsFree, IsDefaultTrial = @IsDefaultTrial, TrialDays = @TrialDays, GraceDays = @GraceDays,
            IncludedUsers = @IncludedUsers, ShowAds = ISNULL(@ShowAds, 0), IsPublic = ISNULL(@IsPublic, 1), IsActive = @IsActive,
            UpdatedBy = @SavedBy, UpdatedAt = @Now
        WHERE PlanId = @PlanId;

    IF @FeaturesJson IS NOT NULL
    BEGIN
        DELETE FROM dbo.PlanFeatures WHERE PlanId = @PlanId AND FeatureKey NOT IN (SELECT FeatureKey FROM @Features);
        UPDATE pf SET Value = w.Value FROM dbo.PlanFeatures pf INNER JOIN @Features w ON w.FeatureKey = pf.FeatureKey WHERE pf.PlanId = @PlanId;
        INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value)
        SELECT @PlanId, w.FeatureKey, w.Value FROM @Features w
        WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanFeatures pf WHERE pf.PlanId = @PlanId AND pf.FeatureKey = w.FeatureKey);
    END

    DECLARE @After NVARCHAR(MAX) = (SELECT p.PlanCode, p.PlanName, p.SortOrder, p.Description, p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays,
                                           p.IncludedUsers, p.ShowAds, p.IsPublic, p.IsActive,
                                           (SELECT pf.FeatureKey, pf.Value FROM dbo.PlanFeatures pf WHERE pf.PlanId = p.PlanId ORDER BY pf.FeatureKey FOR JSON PATH) AS Features
                                    FROM dbo.Plans p WHERE p.PlanId = @PlanId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @EntityId NVARCHAR(60) = CAST(@PlanId AS NVARCHAR(60)),
            @AuditAction NVARCHAR(80) = CASE WHEN @IsNew = 1 THEN N'plan.create' ELSE N'plan.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'Plan',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Plan saved.' AS Message, @PlanId AS PlanId;
END
GO

/* -----------------------------------------------------------------------------
   10. Setting a price from a date (plans and user licenses)
       @Price NULL ends the cycle's price from @EffectiveFrom (the cycle is no longer sold).
       A price that has started is only ended, never changed; one that starts later and
       has not been used yet is replaced.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlanPrice_Set
    @PlanId         INT,
    @BillingCycle   NVARCHAR(12),
    @Price          DECIMAL(12,2) = NULL,
    @GstPercent     DECIMAL(5,2)  = 18,
    @EffectiveFrom  DATE,
    @SavedBy        INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF ISNULL(@BillingCycle, N'') NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')
        SET @Fail = N'Choose the billing cycle.';
    ELSE IF @EffectiveFrom IS NULL OR @EffectiveFrom < @Today
        SET @Fail = N'A price starts today or later.';
    ELSE IF @Price IS NOT NULL AND (@Price < 0 OR ISNULL(@GstPercent, -1) NOT BETWEEN 0 AND 28)
        SET @Fail = N'The price cannot be negative and GST is 0 to 28 %.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Plans WHERE PlanId = @PlanId)
        SET @Fail = N'Plan not found.';
    ELSE IF @Price IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Plans WHERE PlanId = @PlanId AND IsFree = 1)
        SET @Fail = N'A Free plan has no price.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = (SELECT pp.Price, pp.GstPercent, pp.EffectiveFrom, pp.EffectiveTo
                                     FROM dbo.PlanPrices pp WITH (UPDLOCK, HOLDLOCK)
                                     WHERE pp.PlanId = @PlanId AND pp.BillingCycle = @BillingCycle AND (pp.EffectiveTo IS NULL OR pp.EffectiveTo >= @Today)
                                     ORDER BY pp.EffectiveFrom FOR JSON PATH);

    IF EXISTS (SELECT 1 FROM dbo.PlanPrices WHERE PlanId = @PlanId AND BillingCycle = @BillingCycle
               AND EffectiveFrom >= @EffectiveFrom AND EffectiveFrom <= @Today)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A price already started on that date. Choose a later date.' AS Message; RETURN; END

    -- later prices that have not started are replaced
    DELETE FROM dbo.PlanPrices WHERE PlanId = @PlanId AND BillingCycle = @BillingCycle AND EffectiveFrom >= @EffectiveFrom;

    DECLARE @Ended INT;
    UPDATE dbo.PlanPrices SET EffectiveTo = DATEADD(DAY, -1, @EffectiveFrom)
    WHERE PlanId = @PlanId AND BillingCycle = @BillingCycle AND EffectiveFrom < @EffectiveFrom
      AND (EffectiveTo IS NULL OR EffectiveTo >= @EffectiveFrom);
    SET @Ended = @@ROWCOUNT;

    IF @Price IS NULL AND @Ended = 0 AND @Before IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'There is no price to end.' AS Message; RETURN; END

    IF @Price IS NOT NULL
        INSERT INTO dbo.PlanPrices (PlanId, BillingCycle, Price, GstPercent, EffectiveFrom, CreatedBy)
        VALUES (@PlanId, @BillingCycle, @Price, @GstPercent, @EffectiveFrom, @SavedBy);

    DECLARE @After NVARCHAR(MAX) = (SELECT @BillingCycle AS BillingCycle, @Price AS Price, @GstPercent AS GstPercent, @EffectiveFrom AS EffectiveFrom
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);
    DECLARE @EntityId NVARCHAR(60) = CAST(@PlanId AS NVARCHAR(60)),
            @AuditAction NVARCHAR(80) = CASE WHEN @Price IS NULL THEN N'plan.price.end' ELSE N'plan.price.set' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'Plan',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Price IS NULL THEN N'Price ended.' ELSE N'Price saved.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UserLicensePrice_Set
    @BillingCycle   NVARCHAR(12),
    @Price          DECIMAL(12,2) = NULL,
    @GstPercent     DECIMAL(5,2)  = 18,
    @EffectiveFrom  DATE,
    @SavedBy        INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF ISNULL(@BillingCycle, N'') NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')
        SET @Fail = N'Choose the billing cycle.';
    ELSE IF @EffectiveFrom IS NULL OR @EffectiveFrom < @Today
        SET @Fail = N'A price starts today or later.';
    ELSE IF @Price IS NOT NULL AND (@Price < 0 OR ISNULL(@GstPercent, -1) NOT BETWEEN 0 AND 28)
        SET @Fail = N'The price cannot be negative and GST is 0 to 28 %.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = (SELECT lp.Price, lp.GstPercent, lp.EffectiveFrom, lp.EffectiveTo
                                     FROM dbo.UserLicensePrices lp WITH (UPDLOCK, HOLDLOCK)
                                     WHERE lp.BillingCycle = @BillingCycle AND (lp.EffectiveTo IS NULL OR lp.EffectiveTo >= @Today)
                                     ORDER BY lp.EffectiveFrom FOR JSON PATH);

    IF EXISTS (SELECT 1 FROM dbo.UserLicensePrices WHERE BillingCycle = @BillingCycle AND EffectiveFrom >= @EffectiveFrom AND EffectiveFrom <= @Today)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A price already started on that date. Choose a later date.' AS Message; RETURN; END

    DELETE FROM dbo.UserLicensePrices WHERE BillingCycle = @BillingCycle AND EffectiveFrom >= @EffectiveFrom;

    DECLARE @Ended INT;
    UPDATE dbo.UserLicensePrices SET EffectiveTo = DATEADD(DAY, -1, @EffectiveFrom)
    WHERE BillingCycle = @BillingCycle AND EffectiveFrom < @EffectiveFrom AND (EffectiveTo IS NULL OR EffectiveTo >= @EffectiveFrom);
    SET @Ended = @@ROWCOUNT;

    IF @Price IS NULL AND @Ended = 0 AND @Before IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'There is no price to end.' AS Message; RETURN; END

    IF @Price IS NOT NULL
        INSERT INTO dbo.UserLicensePrices (BillingCycle, Price, GstPercent, EffectiveFrom, CreatedBy)
        VALUES (@BillingCycle, @Price, @GstPercent, @EffectiveFrom, @SavedBy);

    DECLARE @After NVARCHAR(MAX) = (SELECT @BillingCycle AS BillingCycle, @Price AS Price, @GstPercent AS GstPercent, @EffectiveFrom AS EffectiveFrom
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);
    DECLARE @AuditAction NVARCHAR(80) = CASE WHEN @Price IS NULL THEN N'licenseprice.end' ELSE N'licenseprice.set' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'UserLicensePrice',
         @EntityId = @BillingCycle, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Price IS NULL THEN N'Price ended.' ELSE N'Price saved.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UserLicensePrice_List
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SELECT lp.UserLicensePriceId, lp.BillingCycle, lp.Price, lp.GstPercent, lp.EffectiveFrom, lp.EffectiveTo,
           CAST(CASE WHEN lp.EffectiveFrom <= @Today AND (lp.EffectiveTo IS NULL OR lp.EffectiveTo >= @Today) THEN 1 ELSE 0 END AS BIT) AS IsCurrent
    FROM dbo.UserLicensePrices lp
    ORDER BY lp.BillingCycle, lp.EffectiveFrom DESC;
END
GO

/* -----------------------------------------------------------------------------
   11. Features of a product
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

/* -----------------------------------------------------------------------------
   12. Sales partners
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_SalesPartner_List
    @Search          NVARCHAR(100) = NULL,
    @IncludeInactive BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT TOP (500)
           sp.PartnerId, sp.PartnerCode, sp.PartnerName, ISNULL(sp.ContactPerson, N'') AS ContactPerson,
           ISNULL(sp.Mobile, N'') AS Mobile, ISNULL(sp.Email, N'') AS Email, ISNULL(sp.GSTIN, N'') AS GSTIN,
           ISNULL(sp.Address, N'') AS Address, ISNULL(sp.City, N'') AS City, ISNULL(sp.State, N'') AS State,
           sp.ReferralCode, sp.IsSystem, sp.IsActive,
           (SELECT COUNT(*) FROM dbo.Companies c WHERE c.PartnerId = sp.PartnerId) AS CompanyCount,
           CONVERT(VARCHAR(20), CAST(sp.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.SalesPartners sp
    WHERE (@IncludeInactive = 1 OR sp.IsActive = 1)
      AND (@Search IS NULL OR sp.PartnerName LIKE @Like OR sp.PartnerCode LIKE @Like OR sp.Mobile LIKE @Like
           OR sp.Email LIKE @Like OR sp.City LIKE @Like OR sp.ContactPerson LIKE @Like)
    ORDER BY sp.IsSystem DESC, sp.IsActive DESC, sp.PartnerName;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SalesPartner_Save
    @PartnerId      INT,
    @PartnerCode    NVARCHAR(30),
    @PartnerName    NVARCHAR(200),
    @ContactPerson  NVARCHAR(150) = NULL,
    @Mobile         NVARCHAR(20)  = NULL,
    @Email          NVARCHAR(256) = NULL,
    @GSTIN          NVARCHAR(15)  = NULL,
    @Address        NVARCHAR(400) = NULL,
    @City           NVARCHAR(100) = NULL,
    @State          NVARCHAR(100) = NULL,
    @IsActive       BIT           = 1,
    @RowVer         VARCHAR(20)   = NULL,
    @SavedBy        INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SET @PartnerId = ISNULL(@PartnerId, 0);
    SET @PartnerCode = UPPER(LTRIM(RTRIM(ISNULL(@PartnerCode, N''))));
    SET @PartnerName = LTRIM(RTRIM(ISNULL(@PartnerName, N'')));
    SET @ContactPerson = NULLIF(LTRIM(RTRIM(ISNULL(@ContactPerson, N''))), N'');
    SET @Mobile = NULLIF(LTRIM(RTRIM(ISNULL(@Mobile, N''))), N'');
    SET @Email = NULLIF(LOWER(LTRIM(RTRIM(ISNULL(@Email, N'')))), N'');
    SET @GSTIN = NULLIF(UPPER(LTRIM(RTRIM(ISNULL(@GSTIN, N'')))), N'');
    SET @Address = NULLIF(LTRIM(RTRIM(ISNULL(@Address, N''))), N'');
    SET @City = NULLIF(LTRIM(RTRIM(ISNULL(@City, N''))), N'');
    SET @State = NULLIF(LTRIM(RTRIM(ISNULL(@State, N''))), N'');
    SET @IsActive = ISNULL(@IsActive, 1);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF LEN(@PartnerCode) < 2 OR @PartnerCode LIKE N'%[^A-Z0-9_-]%'
        SET @Fail = N'The partner code needs 2 to 30 letters, digits, - or _.';
    ELSE IF @PartnerName = N''
        SET @Fail = N'Give the partner''s name.';
    ELSE IF @Email IS NOT NULL AND @Email NOT LIKE N'_%@_%._%'
        SET @Fail = N'The e-mail is not valid.';
    ELSE IF @GSTIN IS NOT NULL AND (LEN(@GSTIN) <> 15 OR @GSTIN LIKE N'%[^A-Z0-9]%')
        SET @Fail = N'A GSTIN has 15 letters and digits.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS PartnerId; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = NULL, @IsNew BIT = CASE WHEN @PartnerId = 0 THEN 1 ELSE 0 END;

    IF @IsNew = 0
    BEGIN
        DECLARE @OldVer VARCHAR(20), @IsSystem BIT, @OldCode NVARCHAR(30);
        SELECT @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1), @IsSystem = IsSystem, @OldCode = PartnerCode
        FROM dbo.SalesPartners WITH (UPDLOCK, HOLDLOCK) WHERE PartnerId = @PartnerId;

        IF @OldVer IS NULL
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Partner not found.' AS Message, 0 AS PartnerId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @OldVer
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this partner meanwhile. Open it again and repeat your change.' AS Message, 0 AS PartnerId; RETURN; END
        IF @IsSystem = 1 AND (@IsActive = 0 OR @PartnerCode <> @OldCode)
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Direct is the partner of self sign-ups: it stays active and keeps its code.' AS Message, 0 AS PartnerId; RETURN; END

        SET @Before = (SELECT sp.PartnerCode, sp.PartnerName, sp.ContactPerson, sp.Mobile, sp.Email, sp.GSTIN, sp.Address, sp.City, sp.State, sp.IsActive
                       FROM dbo.SalesPartners sp WHERE sp.PartnerId = @PartnerId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    END

    IF EXISTS (SELECT 1 FROM dbo.SalesPartners WITH (UPDLOCK, HOLDLOCK) WHERE PartnerCode = @PartnerCode AND PartnerId <> @PartnerId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Another partner has this code.' AS Message, 0 AS PartnerId; RETURN; END

    IF @IsNew = 1
    BEGIN
        DECLARE @Referral VARCHAR(16);
        EXEC dbo.sp_SalesPartner_NewReferralCode @Code = @Referral OUTPUT;
        INSERT INTO dbo.SalesPartners (PartnerCode, PartnerName, ContactPerson, Mobile, Email, GSTIN, Address, City, State, ReferralCode, IsActive, CreatedBy)
        VALUES (@PartnerCode, @PartnerName, @ContactPerson, @Mobile, @Email, @GSTIN, @Address, @City, @State, @Referral, @IsActive, @SavedBy);
        SET @PartnerId = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE dbo.SalesPartners
        SET PartnerCode = @PartnerCode, PartnerName = @PartnerName, ContactPerson = @ContactPerson, Mobile = @Mobile, Email = @Email,
            GSTIN = @GSTIN, Address = @Address, City = @City, State = @State, IsActive = @IsActive, UpdatedBy = @SavedBy, UpdatedAt = @Now
        WHERE PartnerId = @PartnerId;

    DECLARE @After NVARCHAR(MAX) = (SELECT sp.PartnerCode, sp.PartnerName, sp.ContactPerson, sp.Mobile, sp.Email, sp.GSTIN, sp.Address, sp.City, sp.State, sp.IsActive
                                    FROM dbo.SalesPartners sp WHERE sp.PartnerId = @PartnerId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @EntityId NVARCHAR(60) = CAST(@PartnerId AS NVARCHAR(60)),
            @AuditAction NVARCHAR(80) = CASE WHEN @IsNew = 1 THEN N'partner.create' ELSE N'partner.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'SalesPartner',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Partner saved.' AS Message, @PartnerId AS PartnerId;
END
GO

PRINT '46_Plans_And_Partners.sql: plans, prices, features, user license price and sales partners are ready.';
GO
