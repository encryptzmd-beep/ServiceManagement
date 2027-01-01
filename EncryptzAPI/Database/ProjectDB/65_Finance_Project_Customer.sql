/* =============================================================================
   ProjectDB (company database) · 65 · Finance: the customer of a project
   -----------------------------------------------------------------------------
   fin.Project.CustomerLedgerId (script 62) is now chosen on Finance Settings ›
   Cost centres & projects: any active party ledger (a group of kind 1, customer,
   supplier or both), or none.

     FK_fin_Project_CustomerLedger   the customer must be a ledger (added only when
                                      no row points to a missing ledger)
     fin.sp_Structure_List           also returns the customer's name
     fin.sp_Project_Save             refuses a ledger that is not an active party of the tenant

   Runs AFTER 63_Finance_Ledgers.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds a constraint and replaces two
   procedures with the same parameters. Existing projects keep their values.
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
ELSE IF OBJECT_ID('fin.Project') IS NULL OR OBJECT_ID('fin.Ledger') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers yet. Run 62 and 63 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('fin.FK_fin_Project_CustomerLedger', 'F') IS NULL
   AND NOT EXISTS (SELECT 1 FROM fin.Project p WHERE p.CustomerLedgerId IS NOT NULL
                   AND NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.LedgerId = p.CustomerLedgerId))
    ALTER TABLE fin.Project WITH CHECK ADD CONSTRAINT FK_fin_Project_CustomerLedger
        FOREIGN KEY (CustomerLedgerId) REFERENCES fin.Ledger (LedgerId);
GO

CREATE OR ALTER PROCEDURE fin.sp_Structure_List
    @CompanyId      INT,
    @IncludeInactive BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CostCentreId, c.LocationId, c.Code, c.Name, c.IsDefault, c.IsActive
    FROM fin.CostCentre c
    WHERE c.CompanyId = @CompanyId AND (@IncludeInactive = 1 OR c.IsActive = 1)
    ORDER BY c.LocationId, c.IsDefault DESC, c.Name;

    SELECT p.FinProjectId, p.CostCentreId, p.LocationId, p.Code, p.Name, p.CustomerLedgerId, l.Name AS CustomerName,
           p.StartDate, p.EndDate, p.Status, p.IsDefault, p.IsActive
    FROM fin.Project p
    LEFT JOIN fin.Ledger l ON l.LedgerId = p.CustomerLedgerId AND l.CompanyId = p.CompanyId
    WHERE p.CompanyId = @CompanyId AND (@IncludeInactive = 1 OR p.IsActive = 1)
    ORDER BY p.CostCentreId, p.IsDefault DESC, p.Name;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Project_Save
    @CompanyId        INT,
    @FinProjectId     INT = 0,
    @CostCentreId     INT,
    @Code             VARCHAR(20) = NULL,
    @Name             NVARCHAR(150),
    @CustomerLedgerId INT = NULL,
    @StartDate        DATE = NULL,
    @EndDate          DATE = NULL,
    @Status           TINYINT = 1,
    @IsActive         BIT = 1,
    @UserId           INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    SET @CustomerLedgerId = NULLIF(@CustomerLedgerId, 0);
    DECLARE @LocationId INT = (SELECT LocationId FROM fin.CostCentre WHERE CostCentreId = @CostCentreId AND CompanyId = @CompanyId AND IsActive = 1);
    IF @LocationId IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active cost centre.' AS Message, 0 AS Id; RETURN; END
    IF @EndDate IS NOT NULL AND @StartDate IS NOT NULL AND @EndDate < @StartDate
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The end date is before the start date.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Project WHERE CompanyId = @CompanyId AND CostCentreId = @CostCentreId AND Name = @Name AND FinProjectId <> @FinProjectId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This cost centre already has a project called ' + @Name + N'.' AS Message, 0 AS Id; RETURN; END
    /* the customer: an active party ledger of this tenant; an unchanged inactive one is kept */
    IF @CustomerLedgerId IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
        WHERE l.LedgerId = @CustomerLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
          AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Project p WHERE p.FinProjectId = @FinProjectId
                                         AND p.CompanyId = @CompanyId AND p.CustomerLedgerId = @CustomerLedgerId)))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The customer must be an active party ledger.' AS Message, 0 AS Id; RETURN; END

    IF @FinProjectId = 0
    BEGIN
        INSERT INTO fin.Project (CompanyId, CostCentreId, LocationId, Code, Name, CustomerLedgerId, StartDate, EndDate, Status, CreatedBy)
        VALUES (@CompanyId, @CostCentreId, @LocationId, @Code, @Name, @CustomerLedgerId, @StartDate, @EndDate, @Status, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Project added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @WasDefault BIT, @OldCc INT;
    SELECT @WasDefault = IsDefault, @OldCc = CostCentreId FROM fin.Project WHERE FinProjectId = @FinProjectId AND CompanyId = @CompanyId;
    IF @WasDefault IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Project not found.' AS Message, 0 AS Id; RETURN; END
    IF @WasDefault = 1 AND (@IsActive = 0 OR @Status = 2)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default project of a cost centre cannot be closed or deactivated.' AS Message, 0 AS Id; RETURN; END
    IF @WasDefault = 1 AND @OldCc <> @CostCentreId
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default project cannot move to another cost centre.' AS Message, 0 AS Id; RETURN; END

    UPDATE fin.Project
    SET CostCentreId = @CostCentreId, LocationId = @LocationId, Code = @Code, Name = @Name, CustomerLedgerId = @CustomerLedgerId,
        StartDate = @StartDate, EndDate = @EndDate, Status = @Status, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE FinProjectId = @FinProjectId;
    SELECT CAST(1 AS BIT) AS Success, N'Project saved.' AS Message, @FinProjectId AS Id;
END
GO

SET NOEXEC OFF;
GO
