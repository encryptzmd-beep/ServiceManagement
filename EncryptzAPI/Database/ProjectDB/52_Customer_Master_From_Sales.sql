/* =============================================================================
   ProjectDB (company database) · Customer details from quotations and sales orders
   go to the customer master
   -----------------------------------------------------------------------------
   A sales order saved with a changed contact number, and a quotation saved with a
   changed customer GSTIN, now change the customer master as well (before: a sales
   order only filled a mobile the customer did not have, and a quotation's GSTIN
   stayed on the quotation). The billing address, city, state, pin code and GSTIN of
   a sales order already went to the master (43_Delivery_Address.sql); the name,
   mobile, e-mail and address of a quotation's Edit already did (50).

   CHANGES
     dbo.sp_Customer_UpdateFromSales   NEW: the mobile and / or GSTIN of a sales order or a
                                       quotation onto its customer. A number or GSTIN another
                                       customer already has is not taken; the answer says so
                                       and the document is still saved. The login row gets
                                       the mobile only when it had none (a customer's login is
                                       never changed under them); the customer's leads without
                                       a mobile get it too.
   Nothing else changes. No table or column is added.

   Runs AFTER 51_Sales_Order_Search_Quotation.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Customers') IS NULL OR OBJECT_ID('crm.Leads') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with customers and CRM.';
ELSE IF OBJECT_ID('dbo.fn_MobileKey') IS NULL
    SET @problem = 'Run 33_Customer_Master.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* @Mobile: the 10-digit number (the API checks it), NULL = leave the mobile.
   @GSTIN: NULL or empty = leave the GSTIN.
   Returns Success = 1 and, in Message, what was not taken (empty when everything was). */
CREATE OR ALTER PROCEDURE dbo.sp_Customer_UpdateFromSales
    @CustomerId INT,
    @Mobile     NVARCHAR(20) = NULL,
    @GSTIN      NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Mobile = NULLIF(LTRIM(RTRIM(@Mobile)), N'');
    SET @GSTIN  = NULLIF(UPPER(LTRIM(RTRIM(@GSTIN))), N'');
    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Key NVARCHAR(20) = NULLIF(dbo.fn_MobileKey(@Mobile), N'');
    IF @Key IS NOT NULL AND LEN(@Key) <> 10 SET @Key = NULL;

    DECLARE @Note NVARCHAR(400) = N'';

    BEGIN TRANSACTION;

    DECLARE @OldKey NVARCHAR(20), @OldGstin NVARCHAR(20);
    SELECT @OldKey = dbo.fn_MobileKey(MobileNumber), @OldGstin = UPPER(LTRIM(RTRIM(ISNULL(GSTIN, N''))))
    FROM dbo.Customers WITH (UPDLOCK, HOLDLOCK)
    WHERE CustomerId = @CustomerId;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Customer not found' AS Message; RETURN;
    END

    /* the mobile */
    IF @Key IS NOT NULL AND @Key <> ISNULL(@OldKey, N'')
    BEGIN
        IF EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId <> @CustomerId AND dbo.fn_MobileKey(MobileNumber) = @Key)
            SET @Note = N'The mobile ' + @Mobile + N' is another customer''s, so the customer master keeps its own.';
        ELSE
        BEGIN
            UPDATE dbo.Customers SET MobileNumber = @Mobile, UpdatedAt = @Now WHERE CustomerId = @CustomerId;

            UPDATE u SET u.MobileNumber = @Mobile, u.UpdatedAt = @Now
            FROM dbo.Users u
            INNER JOIN dbo.Customers c ON c.UserId = u.UserId
            WHERE c.CustomerId = @CustomerId AND LTRIM(RTRIM(ISNULL(u.MobileNumber, N''))) = N'';

            UPDATE crm.Leads SET Mobile = @Mobile, UpdatedAt = @Now
            WHERE CustomerId = @CustomerId AND LTRIM(RTRIM(ISNULL(Mobile, N''))) = N'';
        END
    END

    /* the GSTIN */
    IF @GSTIN IS NOT NULL AND @GSTIN <> @OldGstin
    BEGIN
        IF EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId <> @CustomerId AND UPPER(LTRIM(RTRIM(GSTIN))) = @GSTIN)
            SET @Note = LTRIM(@Note + N' The GSTIN ' + @GSTIN + N' is another customer''s, so the customer master keeps its own.');
        ELSE
            UPDATE dbo.Customers SET GSTIN = @GSTIN, UpdatedAt = @Now WHERE CustomerId = @CustomerId;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @Note AS Message;
END
GO

PRINT 'Customer master from sales applied.';
GO
SET NOEXEC OFF;
GO
