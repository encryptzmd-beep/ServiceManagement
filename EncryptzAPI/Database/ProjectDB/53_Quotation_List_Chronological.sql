/* =============================================================================
   ProjectDB (company database) · Quotation list without superseded revisions,
   in quotation-number order
   -----------------------------------------------------------------------------
   1. The quotation list and its status tabs no longer show Superseded revisions (the
      older copies a Revise leaves behind). They are kept in the database for history;
      only the list hides them. There is no Superseded tab any more.
   2. The list and Previous / Next follow the order the quotations were created (by
      quotation number), not the row id. Before, a revised quotation got a new, higher
      id, so Previous from QT-0010 could jump to QT-0003 and then back to QT-0009.

   CHANGES
     crm.sp_Quotation_List          copied from 22_CRM_Lead_Delete.sql: - Superseded rows;
                                    newest quotation number first, then the newest revision
     crm.sp_Quotation_StatusCounts  copied from 22_CRM_Lead_Delete.sql: - Superseded rows
     crm.sp_Quotation_Neighbours    copied from 22_CRM_Lead_Delete.sql: previous / next by the
                                    first id of each quotation number (its creation order)
   Nothing else changes. No table or column is added.

   Runs AFTER 52_Customer_Master_From_Sales.sql. Run in EACH company database (select it in
   SSMS first; no USE on purpose). New company databases created by the API get it
   automatically. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('crm.Quotations') IS NULL OR OBJECT_ID('crm.Leads') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with CRM.';
ELSE IF OBJECT_ID('crm.sp_Quotation_StatusCounts') IS NULL
    SET @problem = 'Run 22_CRM_Lead_Delete.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* 1. The quotation list: no Superseded rows; newest quotation number first. */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_List
    @CompanyId  INT,
    @UserId     INT,
    @IsManager  BIT,
    @LocationId INT,
    @Search     NVARCHAR(100) = NULL,
    @Status     NVARCHAR(20)  = NULL,
    @From       DATE          = NULL,
    @To         DATE          = NULL,
    @Page       INT           = 1,
    @PageSize   INT           = 25
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SET @Search   = NULLIF(LTRIM(RTRIM(ISNULL(@Search, ''))), '');
    SET @Status   = NULLIF(LTRIM(RTRIM(ISNULL(@Status, ''))), '');
    SET @Page     = CASE WHEN ISNULL(@Page, 1) < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN ISNULL(@PageSize, 25) < 1 THEN 25 WHEN @PageSize > 200 THEN 200 ELSE @PageSize END;

    ;WITH firsts AS (
        SELECT QuotationNo, MIN(QuotationId) AS FirstId
        FROM crm.Quotations
        WHERE CompanyId = @CompanyId
        GROUP BY QuotationNo
    )
    SELECT q.QuotationId, q.QuotationNo, q.RevisionNo, q.QuoteDate, l.LeadId, l.LeadNo, l.ContactName,
           ISNULL(u.FullName, N'') AS OwnerName, q.Status, q.GrandTotal, q.SentAt,
           DATEDIFF(DAY, CAST(ISNULL(q.SentAt, q.QuoteDate) AS DATE), @Today) AS AgeDays,
           COUNT(*) OVER () AS TotalCount
    FROM crm.Quotations q
    INNER JOIN firsts f ON f.QuotationNo = q.QuotationNo
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    LEFT JOIN dbo.Users u ON u.UserId = l.OwnerUserId
    WHERE q.CompanyId = @CompanyId
      AND q.Status <> 'Superseded'
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId
      AND (@Status IS NULL OR q.Status = @Status)
      AND (@From IS NULL OR q.QuoteDate >= @From)
      AND (@To IS NULL OR q.QuoteDate <= @To)
      AND (@Search IS NULL OR q.QuotationNo LIKE N'%' + @Search + N'%' OR l.LeadNo LIKE N'%' + @Search + N'%'
           OR l.ContactName LIKE N'%' + @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%')
    ORDER BY f.FirstId DESC, q.RevisionNo DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

/* 2. The status tabs of the quotation list: the same filters, no Superseded rows. */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_StatusCounts
    @CompanyId  INT,
    @UserId     INT,
    @IsManager  BIT,
    @LocationId INT,
    @Search     NVARCHAR(100) = NULL,
    @From       DATE          = NULL,
    @To         DATE          = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, ''))), '');

    SELECT q.Status, COUNT(*) AS [Count]
    FROM crm.Quotations q
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    WHERE q.CompanyId = @CompanyId
      AND q.Status <> 'Superseded'
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId
      AND (@From IS NULL OR q.QuoteDate >= @From)
      AND (@To IS NULL OR q.QuoteDate <= @To)
      AND (@Search IS NULL OR q.QuotationNo LIKE N'%' + @Search + N'%' OR l.LeadNo LIKE N'%' + @Search + N'%'
           OR l.ContactName LIKE N'%' + @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%')
    GROUP BY q.Status;
END
GO

/* 3. Previous / next quotation in quotation-number order: the latest revision of the
   quotation created just before / after this one (@QuotationId 0 = from a new one: the newest). */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_Neighbours
    @CompanyId   INT,
    @UserId      INT,
    @IsManager   BIT,
    @LocationId  INT,
    @QuotationId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Current INT = NULL;
    IF ISNULL(@QuotationId, 0) <> 0
        SELECT @Current = MIN(q2.QuotationId)
        FROM crm.Quotations q
        INNER JOIN crm.Quotations q2 ON q2.CompanyId = @CompanyId AND q2.QuotationNo = q.QuotationNo
        WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId;
    SET @Current = ISNULL(@Current, @QuotationId);

    ;WITH firsts AS (
        SELECT QuotationNo, MIN(QuotationId) AS FirstId
        FROM crm.Quotations
        WHERE CompanyId = @CompanyId
        GROUP BY QuotationNo
    ), visible AS (
        SELECT q.QuotationId, f.FirstId
        FROM crm.Quotations q
        INNER JOIN firsts f ON f.QuotationNo = q.QuotationNo
        INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
        WHERE q.CompanyId = @CompanyId
          AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId
          AND NOT EXISTS (SELECT 1 FROM crm.Quotations q2
                          WHERE q2.CompanyId = @CompanyId AND q2.QuotationNo = q.QuotationNo AND q2.RevisionNo > q.RevisionNo)
    )
    SELECT
        (SELECT TOP 1 QuotationId FROM visible
         WHERE ISNULL(@QuotationId, 0) = 0 OR FirstId < @Current
         ORDER BY FirstId DESC) AS PreviousId,
        CASE WHEN ISNULL(@QuotationId, 0) = 0 THEN NULL
             ELSE (SELECT TOP 1 QuotationId FROM visible WHERE FirstId > @Current ORDER BY FirstId) END AS NextId;
END
GO

PRINT 'Quotation list chronological applied.';
GO
SET NOEXEC OFF;
GO
