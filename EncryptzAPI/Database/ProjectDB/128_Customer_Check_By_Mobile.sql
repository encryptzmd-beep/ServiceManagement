/* =============================================================================
   128_Customer_Check_By_Mobile.sql   (a customer is found by the mobile, however it was typed)

     dbo.sp_Customer_CheckByMobile   the customer with this mobile: first exactly as it is saved (as before);
                                     when there is none, by the last 10 digits, so +91 98470-12345 is found for
                                     9847012345. Of older duplicates the active customer with an e-mail, then
                                     the one with the most complaints comes first (the order of script 127).
     Used by the Quick Complaint page and by Register Complaint of the office.

   Needs 33 (fn_MobileKey). No table and no data is changed.
   Run in EACH tenant database (select it first; no USE on purpose). SAFE TO RE-RUN.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO
DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the tenant database first.';
ELSE IF OBJECT_ID('dbo.Customers', 'U') IS NULL OR OBJECT_ID('dbo.fn_MobileKey', 'FN') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no customer master. Run the earlier scripts first (33).';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Customer_CheckByMobile
    @MobileNumber NVARCHAR(30)
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Key NVARCHAR(20) = dbo.fn_MobileKey(@MobileNumber);
    DECLARE @Found TABLE (CustomerId INT PRIMARY KEY);

    IF NULLIF(LTRIM(RTRIM(@MobileNumber)), N'') IS NOT NULL
        INSERT INTO @Found (CustomerId)
        SELECT c.CustomerId
        FROM dbo.Customers c
        INNER JOIN dbo.Users u ON u.UserId = c.UserId
        WHERE c.MobileNumber = @MobileNumber OR u.MobileNumber = @MobileNumber;

    -- the customer's own mobile only: the login may still have an older one, which can be another person's now
    IF NOT EXISTS (SELECT 1 FROM @Found) AND LEN(@Key) = 10
        INSERT INTO @Found (CustomerId)
        SELECT c.CustomerId
        FROM dbo.Customers c
        INNER JOIN dbo.Users u ON u.UserId = c.UserId
        WHERE dbo.fn_MobileKey(c.MobileNumber) = @Key AND ISNULL(c.IsActive, 1) = 1;

    SELECT c.CustomerId, c.CustomerName, c.MobileNumber, c.City, c.Address,
           u.UserId, u.FullName, u.Email
    FROM @Found f
    INNER JOIN dbo.Customers c ON c.CustomerId = f.CustomerId
    INNER JOIN dbo.Users u ON u.UserId = c.UserId
    ORDER BY ISNULL(c.IsActive, 1) DESC,
             CASE WHEN NULLIF(LTRIM(RTRIM(u.Email)), N'') IS NULL THEN 1 ELSE 0 END, ISNULL(u.IsActive, 1) DESC,
             (SELECT COUNT(*) FROM dbo.Complaints k WHERE k.CustomerId = c.CustomerId) DESC, c.CustomerId;
END
GO
SET NOEXEC OFF;
GO
