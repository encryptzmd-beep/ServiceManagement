/* =============================================================================
   MainDB · 41 · A company's customer links carry a code nobody can guess
   -----------------------------------------------------------------------------
   Run in the SaaS main database. SAFE TO RE-RUN.

   The quick complaint page and the customer portal were opened with the company's
   TenantKey (?project=T001010). The keys run in order, so changing one digit of a
   link opened another company: its name and logo, its complaint form, its portal.
   Now each company has one random code (Companies.PublicLinkCode, ~95 bits, made by
   the API) and the links name it: /customer/public-complaint?c=<code> and
   /customer/login?c=<code>. A company admin sees the links in Admin > Customer Links
   and can make a new code, which stops the old links at once.

   The code is made when the links are first read, so existing companies need no
   back-fill. No filtered index on Companies: an older procedure created with
   QUOTED_IDENTIFIER OFF that writes Companies would then fail. The procedures
   below keep the codes unique instead.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Companies') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Companies', 'PublicLinkCode') IS NULL
    ALTER TABLE dbo.Companies ADD PublicLinkCode VARCHAR(32) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.Companies') AND name = 'IX_Companies_PublicLinkCode')
    CREATE NONCLUSTERED INDEX IX_Companies_PublicLinkCode ON dbo.Companies (PublicLinkCode);
GO

/* The company of a customer link: only an active company whose database is Ready.
   The code is compared exactly (upper and lower case differ). */
CREATE OR ALTER PROCEDURE dbo.sp_Company_GetByPublicLinkCode
    @Code VARCHAR(32)
AS
BEGIN
    SET NOCOUNT ON;
    IF LEN(ISNULL(@Code, '')) < 12 RETURN;   -- nothing to look up: no row

    SELECT TOP 1 c.CompanyId, c.CompanyName, c.TenantKey
    FROM dbo.Companies c
    WHERE c.PublicLinkCode = @Code COLLATE Latin1_General_BIN2
      AND c.IsActive = 1
      AND c.ProvisionStatus = 'Ready'
      AND c.TenantKey IS NOT NULL;
END
GO

/* The company's link code. @NewCode (made by the API) is stored when the company has
   none yet, or always when @Renew = 1 (the old links stop working). Refused when another
   company already has @NewCode: the API then tries a new one. */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetPublicLinkCode
    @CompanyId INT,
    @NewCode   VARCHAR(32),
    @Renew     BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF LEN(ISNULL(@NewCode, '')) < 12
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The link code is too short' AS Message, CAST(NULL AS VARCHAR(32)) AS Code; RETURN;
    END

    BEGIN TRANSACTION;

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Company not found' AS Message, CAST(NULL AS VARCHAR(32)) AS Code; RETURN;
    END

    IF EXISTS (SELECT 1 FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK)
               WHERE PublicLinkCode = @NewCode COLLATE Latin1_General_BIN2 AND CompanyId <> @CompanyId)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Taken' AS Message, CAST(NULL AS VARCHAR(32)) AS Code; RETURN;
    END

    UPDATE dbo.Companies
    SET PublicLinkCode = @NewCode
    WHERE CompanyId = @CompanyId AND (ISNULL(@Renew, 0) = 1 OR PublicLinkCode IS NULL);

    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Saved' AS Message, PublicLinkCode AS Code
    FROM dbo.Companies WHERE CompanyId = @CompanyId;
END
GO

PRINT '41_Public_Link_Code.sql applied.';
GO
