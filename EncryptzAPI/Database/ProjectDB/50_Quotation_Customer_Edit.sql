/* =============================================================================
   ProjectDB (company database) · Change the customer's details on a quotation
   -----------------------------------------------------------------------------
   On a draft quotation, Edit in the Customer box changes the name, mobile, e-mail and
   address of its customer, also when the lead is already converted (the Leads page does
   not change a converted lead). The lead and the customer of the customer master that the
   lead was converted into are changed together, so later orders, tickets and the next
   "Update sales order" use the new details.

   CHANGES
     crm.sp_Quotation_UpdateCustomer   NEW: a draft quotation's lead (and its customer master row)
   Nothing else changes. No table or column is added.

   Runs AFTER 49_Pending_Invoices.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('crm.Quotations') IS NULL OR OBJECT_ID('crm.Leads') IS NULL OR OBJECT_ID('dbo.Customers') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with CRM. Run 14_CRM.sql first.';
ELSE IF OBJECT_ID('dbo.fn_MobileKey') IS NULL
    SET @problem = 'Run 33_Customer_Master.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* The customer of a draft quotation: the lead's contact and, when the lead was converted,
   its customer master row. A mobile another customer has is refused. An empty mobile keeps
   the customer master's mobile. */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_UpdateCustomer
    @CompanyId   INT,
    @QuotationId INT,
    @UserId      INT,
    @LocationId  INT,
    @ContactName NVARCHAR(200),
    @Mobile      NVARCHAR(20)  = NULL,
    @Email       NVARCHAR(256) = NULL,
    @Address     NVARCHAR(500) = NULL,
    @City        NVARCHAR(100) = NULL,
    @State       NVARCHAR(100) = NULL,
    @PinCode     NVARCHAR(10)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @ContactName = LTRIM(RTRIM(ISNULL(@ContactName, '')));
    SET @Mobile      = LTRIM(RTRIM(ISNULL(@Mobile, '')));
    SET @Email       = LTRIM(RTRIM(ISNULL(@Email, '')));
    SET @Address     = LTRIM(RTRIM(ISNULL(@Address, '')));
    SET @City        = LTRIM(RTRIM(ISNULL(@City, '')));
    SET @State       = LTRIM(RTRIM(ISNULL(@State, '')));
    SET @PinCode     = LTRIM(RTRIM(ISNULL(@PinCode, '')));
    DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @ContactName = ''
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Enter the name of the customer' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    DECLARE @LeadId INT, @Status NVARCHAR(20), @CustomerId INT, @OldMobile NVARCHAR(20);
    SELECT @LeadId = q.LeadId, @Status = q.Status, @CustomerId = l.CustomerId, @OldMobile = l.Mobile
    FROM crm.Quotations q WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN crm.Leads l WITH (UPDLOCK, HOLDLOCK) ON l.LeadId = q.LeadId AND l.CompanyId = q.CompanyId
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId AND l.LocationId = @LocationId;

    IF @LeadId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Status <> 'Draft'
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Only a draft quotation can be changed. Revise it instead' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    /* the mobile of a lead that had one is not taken away */
    IF @Mobile = '' AND ISNULL(@OldMobile, '') <> ''
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Enter the mobile number of the customer' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    DECLARE @MobileKey NVARCHAR(20) = NULLIF(dbo.fn_MobileKey(@Mobile), N'');
    IF @CustomerId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId = @CustomerId)
        SET @CustomerId = NULL;

    IF @CustomerId IS NOT NULL AND @MobileKey IS NOT NULL
       AND EXISTS (SELECT 1 FROM dbo.Customers WHERE dbo.fn_MobileKey(MobileNumber) = @MobileKey AND CustomerId <> @CustomerId)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Another customer already uses this mobile number' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    UPDATE crm.Leads
    SET ContactName = @ContactName, Mobile = @Mobile, Email = @Email, Address = @Address,
        City = @City, [State] = @State, PinCode = @PinCode
    WHERE LeadId = @LeadId AND CompanyId = @CompanyId;

    IF @CustomerId IS NOT NULL
    BEGIN
        UPDATE dbo.Customers
        SET CustomerName = @ContactName,
            MobileNumber = CASE WHEN @Mobile = '' THEN MobileNumber ELSE @Mobile END,
            Email        = NULLIF(@Email, ''),
            Address      = NULLIF(@Address, ''),
            City         = NULLIF(@City, ''),
            [State]      = NULLIF(@State, ''),
            PinCode      = NULLIF(@PinCode, ''),
            UpdatedAt    = @Now
        WHERE CustomerId = @CustomerId;

        /* the customer's login row: the name and e-mail; the mobile only when it had none */
        UPDATE u
        SET u.FullName = @ContactName,
            u.Email    = CASE WHEN @Email = '' THEN u.Email ELSE @Email END,
            u.MobileNumber = CASE WHEN ISNULL(u.MobileNumber, N'') = N'' AND @Mobile <> '' THEN @Mobile ELSE u.MobileNumber END,
            u.UpdatedAt = @Now
        FROM dbo.Users u
        INNER JOIN dbo.Customers c ON c.UserId = u.UserId
        WHERE c.CustomerId = @CustomerId;
    END

    INSERT INTO crm.LeadStatusHistory (CompanyId, LeadId, FromStatus, ToStatus, ChangedBy, Note)
    SELECT @CompanyId, @LeadId, l.Status, l.Status, @UserId, N'Customer details changed on quotation ' + q.QuotationNo
    FROM crm.Leads l INNER JOIN crm.Quotations q ON q.QuotationId = @QuotationId
    WHERE l.LeadId = @LeadId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success,
           CASE WHEN @CustomerId IS NULL THEN N'Customer details saved'
                ELSE N'Customer details saved, also in the customer master' END AS Message,
           @QuotationId AS Id;
END
GO

PRINT 'Quotation customer edit applied.';
GO
SET NOEXEC OFF;
GO
