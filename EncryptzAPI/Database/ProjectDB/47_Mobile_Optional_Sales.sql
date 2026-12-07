/* =============================================================================
   ProjectDB (company database) · Mobile number optional on sales orders and quotations
   -----------------------------------------------------------------------------
   A customer can be made from a sales order (New Customer) or a quotation (New
   customer) without a mobile number. The number can be given later: a sales order
   or a despatch saved with a contact number fills it in on a customer that has none.

   CHANGES
     dbo.sp_Sales_Customer_Save   copied from 33_Customer_Master.sql: @MobileNumber is optional.
                                  Without one, the same party is found by GSTIN only, a new
                                  login row is made (never one found by an empty mobile) and the
                                  mobile is stored empty (the columns are NOT NULL). Saving an
                                  existing customer without a mobile keeps the mobile it has; a
                                  mobile given to a customer without one also goes on its login row.
     crm.sp_Lead_Save             copied from 17_CRM_Product_Fixes.sql: + @MobileOptional BIT = 0
                                  (last, so older callers still work). 1 = a lead may be saved
                                  without a mobile (the quotation's New customer); the lead screen
                                  still asks for one.
     dbo.sp_Customer_FillMobile   NEW: gives a customer without a mobile the number of its sales
                                  order or despatch (customer, its login row and its leads without
                                  a mobile). Nothing happens when the customer has a mobile or
                                  another customer uses the number.
   Nothing else changes; no table is changed. Customers saved before keep their mobiles.

   Runs AFTER 46_Sales_Order_Number_Prefix.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Customers') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with customers and sales orders.';
ELSE IF OBJECT_ID('dbo.fn_MobileKey') IS NULL
    SET @problem = 'Run 33_Customer_Master.sql first.';
ELSE IF OBJECT_ID('crm.Leads') IS NULL OR COL_LENGTH('crm.Leads', 'ProductMasterId') IS NULL OR COL_LENGTH('crm.Leads', 'CustomerId') IS NULL
    SET @problem = 'Run 17_CRM_Product_Fixes.sql and 33_Customer_Master.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Sales_Customer_Save
    @CustomerId     INT = 0,
    @CustomerName   NVARCHAR(150),
    @MobileNumber   NVARCHAR(20)  = NULL,   -- optional: NULL or '' = none
    @Email          NVARCHAR(150) = NULL,
    @AlternatePhone NVARCHAR(15)  = NULL,
    @Address        NVARCHAR(500) = NULL,
    @City           NVARCHAR(100) = NULL,
    @State          NVARCHAR(100) = NULL,
    @PinCode        NVARCHAR(10)  = NULL,
    @Landmark       NVARCHAR(200) = NULL,
    @GSTIN          NVARCHAR(20)  = NULL,
    @Latitude       DECIMAL(9,6)  = NULL,
    @Longitude      DECIMAL(9,6)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @CustomerName   = NULLIF(LTRIM(RTRIM(@CustomerName)), '');
    SET @MobileNumber   = NULLIF(LTRIM(RTRIM(@MobileNumber)), '');
    SET @Email          = NULLIF(LTRIM(RTRIM(@Email)), '');
    SET @GSTIN          = NULLIF(UPPER(LTRIM(RTRIM(@GSTIN))), '');
    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @CustomerName IS NULL
    BEGIN SELECT 0 AS Success, 'Customer name is required.' AS Message, NULL AS CustomerId, 0 AS IsNew; RETURN; END

    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @IsNew BIT = 0;

        /* the same party already in the master (same mobile, or same GSTIN): update that one, never a second record.
           Without a mobile only the GSTIN finds it (an empty mobile is never a match). */
        DECLARE @MobileKey NVARCHAR(20) = NULLIF(dbo.fn_MobileKey(@MobileNumber), N'');
        IF ISNULL(@CustomerId, 0) = 0
            SELECT TOP 1 @CustomerId = CustomerId FROM dbo.Customers WITH (UPDLOCK, HOLDLOCK)
            WHERE (@MobileKey IS NOT NULL AND dbo.fn_MobileKey(MobileNumber) = @MobileKey)
               OR (@GSTIN IS NOT NULL AND UPPER(LTRIM(RTRIM(GSTIN))) = @GSTIN)
            ORDER BY CASE WHEN @MobileKey IS NOT NULL AND dbo.fn_MobileKey(MobileNumber) = @MobileKey THEN 0 ELSE 1 END, IsActive DESC, CustomerId;

        IF ISNULL(@CustomerId, 0) = 0
        BEGIN
            DECLARE @UserId INT;
            IF @MobileNumber IS NOT NULL
                SELECT TOP 1 @UserId = UserId FROM dbo.Users WHERE MobileNumber = @MobileNumber;

            IF @UserId IS NULL
            BEGIN
                DECLARE @CustomerRoleId INT;
                SELECT TOP 1 @CustomerRoleId = RoleId FROM dbo.Roles WHERE RoleName = N'Customer' ORDER BY IsActive DESC, RoleId;
                IF @CustomerRoleId IS NULL
                    SELECT TOP 1 @CustomerRoleId = RoleId FROM dbo.Roles ORDER BY RoleId;

                INSERT INTO dbo.Users (FullName, Email, MobileNumber, RoleId, IsActive, CreatedAt, UpdatedAt, UserType)
                VALUES (@CustomerName, @Email, ISNULL(@MobileNumber, N''), @CustomerRoleId, 1, @Now, @Now, 'Customer');
                SET @UserId = SCOPE_IDENTITY();
            END

            INSERT INTO dbo.Customers
                (UserId, CustomerName, MobileNumber, AlternatePhone, Email, Address, City, [State], PinCode,
                 Landmark, GSTIN, Latitude, Longitude, IsActive, CreatedAt, UpdatedAt)
            VALUES
                (@UserId, @CustomerName, ISNULL(@MobileNumber, N''), @AlternatePhone, @Email, @Address, @City, @State, @PinCode,
                 @Landmark, @GSTIN, @Latitude, @Longitude, 1, @Now, @Now);
            SET @CustomerId = SCOPE_IDENTITY();
            SET @IsNew = 1;
        END
        ELSE
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId = @CustomerId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Success, 'Customer not found.' AS Message, NULL AS CustomerId, 0 AS IsNew; RETURN;
            END

            /* a changed mobile or GSTIN must not be another party's (older duplicates keep working as they are) */
            DECLARE @OldMobileKey NVARCHAR(20), @OldGstin NVARCHAR(20);
            SELECT @OldMobileKey = dbo.fn_MobileKey(MobileNumber), @OldGstin = UPPER(LTRIM(RTRIM(GSTIN)))
            FROM dbo.Customers WHERE CustomerId = @CustomerId;
            IF @MobileKey IS NOT NULL AND @MobileKey <> ISNULL(@OldMobileKey, N'')
               AND EXISTS (SELECT 1 FROM dbo.Customers WHERE dbo.fn_MobileKey(MobileNumber) = @MobileKey AND CustomerId <> @CustomerId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Success, 'Another customer already uses this mobile number.' AS Message, NULL AS CustomerId, 0 AS IsNew; RETURN;
            END
            IF @GSTIN IS NOT NULL AND @GSTIN <> ISNULL(@OldGstin, N'')
               AND EXISTS (SELECT 1 FROM dbo.Customers WHERE UPPER(LTRIM(RTRIM(GSTIN))) = @GSTIN AND CustomerId <> @CustomerId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 0 AS Success, 'Another customer already has this GSTIN.' AS Message, NULL AS CustomerId, 0 AS IsNew; RETURN;
            END

            UPDATE dbo.Customers
            SET CustomerName   = @CustomerName,
                MobileNumber   = ISNULL(@MobileNumber, MobileNumber),   -- no mobile given: keep the one it has
                AlternatePhone = ISNULL(@AlternatePhone, AlternatePhone),
                Email          = ISNULL(@Email, Email),
                Address        = ISNULL(@Address, Address),
                City           = ISNULL(@City, City),
                [State]        = ISNULL(@State, [State]),
                PinCode        = ISNULL(@PinCode, PinCode),
                Landmark       = ISNULL(@Landmark, Landmark),
                GSTIN          = ISNULL(@GSTIN, GSTIN),
                Latitude       = ISNULL(@Latitude, Latitude),
                Longitude      = ISNULL(@Longitude, Longitude),
                IsActive       = 1,
                UpdatedAt      = @Now
            WHERE CustomerId = @CustomerId;

            /* keep the login row in step (name / e-mail; the mobile when it had none) */
            UPDATE u
            SET u.FullName = @CustomerName,
                u.Email    = ISNULL(@Email, u.Email),
                u.MobileNumber = CASE WHEN ISNULL(u.MobileNumber, N'') = N'' AND @MobileNumber IS NOT NULL THEN @MobileNumber ELSE u.MobileNumber END,
                u.UpdatedAt = @Now
            FROM dbo.Users u
            INNER JOIN dbo.Customers c ON c.UserId = u.UserId
            WHERE c.CustomerId = @CustomerId;
        END

        COMMIT TRANSACTION;

        SELECT 1 AS Success,
               CASE WHEN @IsNew = 1 THEN 'Customer created.' ELSE 'Customer updated.' END AS Message,
               @CustomerId AS CustomerId, @IsNew AS IsNew;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        SELECT 0 AS Success, ERROR_MESSAGE() AS Message, NULL AS CustomerId, 0 AS IsNew;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE crm.sp_Lead_Save
    @CompanyId            INT,
    @LeadId               INT,
    @UserId               INT,
    @IsManager            BIT,
    @LocationId INT,
    @LeadDate             DATE           = NULL,
    @ContactName          NVARCHAR(200),
    @Mobile               NVARCHAR(20),
    @Email                NVARCHAR(256)  = NULL,
    @Address              NVARCHAR(500)  = NULL,
    @City                 NVARCHAR(100)  = NULL,
    @State                NVARCHAR(100)  = NULL,
    @PinCode              NVARCHAR(10)   = NULL,
    @Landmark             NVARCHAR(200)  = NULL,
    @LeadSourceId         INT            = NULL,
    @ProductCategory      NVARCHAR(100)  = NULL,
    @ModelRequirement     NVARCHAR(500)  = NULL,
    @EstimatedQty         INT            = NULL,
    @ExpectedPurchaseDate DATE           = NULL,
    @OwnerUserId          INT            = NULL,
    @Priority             NVARCHAR(10)   = 'Medium',
    @Remarks              NVARCHAR(2000) = NULL,
    @ProductMasterId      INT            = NULL,
    @MobileOptional       BIT            = 0     -- 1 = no mobile is allowed (a quotation's new customer)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @ContactName  = LTRIM(RTRIM(ISNULL(@ContactName, '')));
    SET @Mobile       = LTRIM(RTRIM(ISNULL(@Mobile, '')));
    SET @Priority     = ISNULL(NULLIF(LTRIM(RTRIM(@Priority)), ''), 'Medium');
    SET @LeadSourceId = NULLIF(@LeadSourceId, 0);
    SET @OwnerUserId  = NULLIF(@OwnerUserId, 0);
    SET @ProductMasterId = NULLIF(@ProductMasterId, 0);
    SET @LeadDate     = ISNULL(@LeadDate, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE));

    IF ISNULL(@CompanyId, 0) = 0 OR ISNULL(@UserId, 0) = 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Lead not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF ISNULL(@LocationId, 0) = 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Select a branch first' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @ContactName = '' OR (@Mobile = '' AND ISNULL(@MobileOptional, 0) = 0)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Enter the name and the mobile number of the contact' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Priority NOT IN ('Low', 'Medium', 'High')
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Choose the priority from the list' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @LeadSourceId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm.LeadSources WHERE LeadSourceId = @LeadSourceId AND CompanyId = @CompanyId)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Choose the source from the list' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF ISNULL(@EstimatedQty, 1) < 1
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Enter the quantity as a number, or leave it empty' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    /* a product that is not an active product is dropped, not an error */
    IF @ProductMasterId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM dbo.ProductMaster WHERE ProductMasterId = @ProductMasterId AND CompanyId = @CompanyId AND IsActive = 1)
        SET @ProductMasterId = NULL;

    IF ISNULL(@LeadId, 0) = 0
    BEGIN
        /* a sales user owns what they make; a manager may give it to a team member */
        IF ISNULL(@IsManager, 0) = 0 OR @OwnerUserId IS NULL SET @OwnerUserId = @UserId;

        IF @OwnerUserId <> @UserId
           AND NOT EXISTS (SELECT 1 FROM crm.Members WHERE CompanyId = @CompanyId AND UserId = @OwnerUserId AND IsActive = 1)
        BEGIN
            SELECT CAST(0 AS BIT) AS Success, N'Choose a member of the sales team' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        BEGIN TRANSACTION;

        DECLARE @n INT = 1 + ISNULL((SELECT MAX(TRY_CAST(SUBSTRING(LeadNo, 4, 20) AS INT)) FROM crm.Leads WITH (UPDLOCK, HOLDLOCK)
                                     WHERE CompanyId = @CompanyId AND LeadNo LIKE 'LD-%'), 0);
        DECLARE @LeadNo NVARCHAR(20) = 'LD-' + CASE WHEN @n < 10000 THEN RIGHT('0000' + CAST(@n AS VARCHAR(10)), 4) ELSE CAST(@n AS VARCHAR(10)) END;

        INSERT INTO crm.Leads (CompanyId, LeadNo, LeadDate, ContactName, Mobile, Email, Address, City, [State], PinCode, Landmark,
                               LeadSourceId, ProductCategory, ModelRequirement, EstimatedQty, ExpectedPurchaseDate, OwnerUserId,
                               Priority, Status, Remarks, LocationId, CreatedBy, ProductMasterId)
        VALUES (@CompanyId, @LeadNo, @LeadDate, @ContactName, @Mobile, LTRIM(RTRIM(ISNULL(@Email, ''))), LTRIM(RTRIM(ISNULL(@Address, ''))),
                LTRIM(RTRIM(ISNULL(@City, ''))), LTRIM(RTRIM(ISNULL(@State, ''))), LTRIM(RTRIM(ISNULL(@PinCode, ''))), LTRIM(RTRIM(ISNULL(@Landmark, ''))),
                @LeadSourceId, LTRIM(RTRIM(ISNULL(@ProductCategory, ''))), LTRIM(RTRIM(ISNULL(@ModelRequirement, ''))), @EstimatedQty,
                @ExpectedPurchaseDate, @OwnerUserId, @Priority, 'New', LTRIM(RTRIM(ISNULL(@Remarks, ''))), @LocationId, @UserId, @ProductMasterId);

        SET @LeadId = SCOPE_IDENTITY();

        INSERT INTO crm.LeadStatusHistory (CompanyId, LeadId, FromStatus, ToStatus, ChangedBy, Note)
        VALUES (@CompanyId, @LeadId, NULL, 'New', @UserId, N'Lead created');

        COMMIT TRANSACTION;
        SELECT CAST(1 AS BIT) AS Success, N'Lead ' + @LeadNo + N' added' AS Message, @LeadId AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    DECLARE @Current NVARCHAR(20);
    SELECT @Current = Status FROM crm.Leads WITH (UPDLOCK, HOLDLOCK)
    WHERE LeadId = @LeadId AND CompanyId = @CompanyId AND (@IsManager = 1 OR OwnerUserId = @UserId) AND LocationId = @LocationId;

    IF @Current IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Lead not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Current IN ('Converted', 'Lost')
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'A converted or lost lead cannot be changed' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    UPDATE crm.Leads
    SET LeadDate = @LeadDate, ContactName = @ContactName, Mobile = @Mobile, Email = LTRIM(RTRIM(ISNULL(@Email, ''))),
        Address = LTRIM(RTRIM(ISNULL(@Address, ''))), City = LTRIM(RTRIM(ISNULL(@City, ''))), [State] = LTRIM(RTRIM(ISNULL(@State, ''))),
        PinCode = LTRIM(RTRIM(ISNULL(@PinCode, ''))), Landmark = LTRIM(RTRIM(ISNULL(@Landmark, ''))), LeadSourceId = @LeadSourceId,
        ProductCategory = LTRIM(RTRIM(ISNULL(@ProductCategory, ''))), ModelRequirement = LTRIM(RTRIM(ISNULL(@ModelRequirement, ''))),
        EstimatedQty = @EstimatedQty, ExpectedPurchaseDate = @ExpectedPurchaseDate, Priority = @Priority,
        Remarks = LTRIM(RTRIM(ISNULL(@Remarks, ''))), ProductMasterId = @ProductMasterId, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE LeadId = @LeadId AND CompanyId = @CompanyId AND LocationId = @LocationId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Lead saved' AS Message, @LeadId AS Id;
END
GO

/* A customer without a mobile gets the contact number of its sales order or despatch.
   @Mobile is the 10-digit number (the API checks it). Returns Filled = 1 when it was given. */
CREATE OR ALTER PROCEDURE dbo.sp_Customer_FillMobile
    @CustomerId   INT          = NULL,
    @SalesOrderId INT          = NULL,
    @Mobile       NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Mobile = NULLIF(LTRIM(RTRIM(@Mobile)), '');
    IF ISNULL(@CustomerId, 0) = 0 AND ISNULL(@SalesOrderId, 0) > 0
        SELECT @CustomerId = CustomerId FROM dbo.SalesOrders WHERE SalesOrderId = @SalesOrderId;

    DECLARE @Key NVARCHAR(20) = NULLIF(dbo.fn_MobileKey(@Mobile), N'');
    IF ISNULL(@CustomerId, 0) = 0 OR @Key IS NULL OR LEN(@Key) <> 10
    BEGIN SELECT CAST(0 AS BIT) AS Filled; RETURN; END

    BEGIN TRANSACTION;

    UPDATE c
    SET c.MobileNumber = @Mobile, c.UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM dbo.Customers c WITH (UPDLOCK, HOLDLOCK)
    WHERE c.CustomerId = @CustomerId
      AND LTRIM(RTRIM(ISNULL(c.MobileNumber, N''))) = N''
      AND NOT EXISTS (SELECT 1 FROM dbo.Customers o WHERE o.CustomerId <> @CustomerId AND dbo.fn_MobileKey(o.MobileNumber) = @Key);

    DECLARE @Filled BIT = CASE WHEN @@ROWCOUNT = 1 THEN 1 ELSE 0 END;

    IF @Filled = 1
    BEGIN
        UPDATE u SET u.MobileNumber = @Mobile, u.UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        FROM dbo.Users u
        INNER JOIN dbo.Customers c ON c.UserId = u.UserId
        WHERE c.CustomerId = @CustomerId AND LTRIM(RTRIM(ISNULL(u.MobileNumber, N''))) = N'';

        UPDATE crm.Leads SET Mobile = @Mobile, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CustomerId = @CustomerId AND LTRIM(RTRIM(ISNULL(Mobile, N''))) = N'';
    END

    COMMIT TRANSACTION;
    SELECT @Filled AS Filled;
END
GO

PRINT 'Mobile number optional on sales orders and quotations applied.';
GO
SET NOEXEC OFF;
GO
