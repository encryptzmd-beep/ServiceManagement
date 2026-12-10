/* =============================================================================
   MainDB · 62 · no duplicate accounts at registration
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 61_Google_Sign_In.sql. SAFE TO RE-RUN. Adds and
   replaces procedures only; no table or data is changed.

   Before: sp_User_SelfRegister and sp_User_SelfRegisterGoogle compared the mobile
   number as typed ("98765 43210" <> "9876543210" <> "+91 98765 43210"), and two
   requests at the same moment could both pass the checks.

   Now:
     tvf_User_MobileTaken       is this mobile number on a user, in any spelling?
                                (the same rule as sp_AccountMobileOtp_UserExists)
     sp_User_RegistrationCheck  e-mail / mobile already registered? Asked by the
                                Create Account page before any code is sent.
     sp_User_SelfRegister,
     sp_User_SelfRegisterGoogle check and insert under one application lock, so
                                two registrations never pass the checks together.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Users') IS NULL
   OR OBJECT_ID('dbo.Otp') IS NULL
   OR COL_LENGTH('dbo.Users', 'GoogleSubject') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run 61_Google_Sign_In.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* Is this mobile number already on a user? Users.MobileNumber is kept as typed, so both sides
   are reduced to digits; an Indian number also matches its last ten digits, with or without
   91 or a leading 0. */
CREATE OR ALTER FUNCTION dbo.tvf_User_MobileTaken (@MobileNumber NVARCHAR(40))
RETURNS TABLE
AS
RETURN
    WITH Input AS
    (
        SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(@MobileNumber, N''))),
                   N' ', N''), N'-', N''), N'+', N''), N'(', N''), N')', N''), N'.', N'') AS D
    ),
    Local AS
    (
        SELECT D,
               CASE WHEN LEN(D) = 10 THEN D
                    WHEN LEN(D) = 12 AND LEFT(D, 2) = N'91' THEN RIGHT(D, 10)
                    WHEN LEN(D) = 11 AND LEFT(D, 1) = N'0' THEN RIGHT(D, 10)
               END AS L
        FROM Input
    )
    SELECT CAST(CASE WHEN EXISTS
    (
        SELECT 1
        FROM dbo.Users u
        CROSS APPLY (SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(u.MobileNumber,
                         N' ', N''), N'-', N''), N'+', N''), N'(', N''), N')', N''), N'.', N'') AS D) n
        CROSS JOIN Local i
        WHERE u.MobileNumber IS NOT NULL
          AND i.D <> N''
          AND (n.D = i.D
               OR (i.L IS NOT NULL AND (n.D = i.L OR n.D = N'91' + i.L OR n.D = N'0' + i.L)))
    ) THEN 1 ELSE 0 END AS BIT) AS Taken;
GO

/* The Create Account page asks this before it sends any code. */
CREATE OR ALTER PROCEDURE dbo.sp_User_RegistrationCheck
    @Email        NVARCHAR(256) = NULL,
    @MobileNumber NVARCHAR(40)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Email = NULLIF(LOWER(LTRIM(RTRIM(@Email))), '');
    SET @MobileNumber = NULLIF(LTRIM(RTRIM(@MobileNumber)), '');

    SELECT
        CAST(CASE WHEN @Email IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)
                  THEN 1 ELSE 0 END AS BIT) AS EmailTaken,
        CAST(CASE WHEN @MobileNumber IS NOT NULL AND (SELECT Taken FROM dbo.tvf_User_MobileTaken(@MobileNumber)) = 1
                  THEN 1 ELSE 0 END AS BIT) AS MobileTaken;
END
GO

/* Same as script 60, with the duplicate checks inside the transaction under an application
   lock, and the mobile number compared in every spelling. */
CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegister
    @FullName      NVARCHAR(200),
    @Email         NVARCHAR(256),
    @MobileNumber  NVARCHAR(20),
    @PasswordHash  NVARCHAR(200),
    @AadhaarNumber NVARCHAR(20) = NULL,
    @ReferralToken UNIQUEIDENTIFIER = NULL,
    @InviterKey    VARCHAR(16) = NULL,
    @EmailOtpId    INT = NULL,
    @MobileOtpId   INT = NULL,
    @MobileE164    NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    SET @MobileNumber = NULLIF(LTRIM(RTRIM(@MobileNumber)), '');

    IF @EmailOtpId IS NULL AND @MobileOtpId IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Verify your e-mail or mobile number before continuing' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        -- one registration at a time: the checks below and the insert cannot interleave
        EXEC sys.sp_getapplock @Resource = N'dbo.Users.Registration', @LockMode = N'Exclusive',
                               @LockOwner = N'Transaction', @LockTimeout = 15000;

        IF EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END
        IF @MobileNumber IS NOT NULL AND (SELECT Taken FROM dbo.tvf_User_MobileTaken(@MobileNumber)) = 1
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Mobile number already registered' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END

        IF @EmailOtpId IS NOT NULL
        BEGIN
            UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
            SET IsUsed = 1
            WHERE OtpId = @EmailOtpId AND Email = @Email
              AND Purpose = 'Registration' AND IsUsed = 0
              AND Attempts < 5 AND ExpiresAt > GETDATE();

            IF @@ROWCOUNT = 0
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS INT) AS Success, 'The verification code is invalid or expired' AS Message, CAST(0 AS INT) AS UserId;
                RETURN;
            END
        END

        IF @MobileOtpId IS NOT NULL
        BEGIN
            UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
            SET IsUsed = 1
            WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164
              AND Purpose = 'RegistrationMobile' AND IsUsed = 0
              AND Attempts < 5 AND ExpiresAt > GETDATE();

            IF @@ROWCOUNT = 0
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS INT) AS Success, 'The mobile verification code is invalid or expired' AS Message, CAST(0 AS INT) AS UserId;
                RETURN;
            END
        END

        EXEC sys.sp_set_session_context N'ReferralToken', @ReferralToken;
        EXEC sys.sp_set_session_context N'InviterKey', @InviterKey;

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, AadhaarNumber, IsActive)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, @AadhaarNumber, 1);

        DECLARE @NewUserId INT = CAST(SCOPE_IDENTITY() AS INT);

        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success, 'Registration successful' AS Message, @NewUserId AS UserId;
    END TRY
    BEGIN CATCH
        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

/* Same as script 61, with the duplicate checks inside the transaction under the same lock. */
CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegisterGoogle
    @FullName      NVARCHAR(200),
    @Email         NVARCHAR(256),
    @MobileNumber  NVARCHAR(20),
    @PasswordHash  NVARCHAR(200),
    @GoogleSubject NVARCHAR(64),
    @ReferralToken UNIQUEIDENTIFIER = NULL,
    @InviterKey    VARCHAR(16) = NULL,
    @MobileOtpId   INT = NULL,
    @MobileE164    NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    SET @MobileNumber = NULLIF(LTRIM(RTRIM(@MobileNumber)), '');

    IF @MobileNumber IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Enter your mobile number' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        EXEC sys.sp_getapplock @Resource = N'dbo.Users.Registration', @LockMode = N'Exclusive',
                               @LockOwner = N'Transaction', @LockTimeout = 15000;

        IF EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END
        IF EXISTS (SELECT 1 FROM dbo.Users WHERE GoogleSubject = @GoogleSubject)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'This Google account already has an account. Sign in with Google.' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END
        IF (SELECT Taken FROM dbo.tvf_User_MobileTaken(@MobileNumber)) = 1
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Mobile number already registered' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END

        IF @MobileOtpId IS NOT NULL
        BEGIN
            UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
            SET IsUsed = 1
            WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164
              AND Purpose = 'RegistrationMobile' AND IsUsed = 0
              AND Attempts < 5 AND ExpiresAt > GETDATE();

            IF @@ROWCOUNT = 0
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS INT) AS Success, 'The mobile verification code is invalid or expired' AS Message, CAST(0 AS INT) AS UserId;
                RETURN;
            END
        END

        EXEC sys.sp_set_session_context N'ReferralToken', @ReferralToken;
        EXEC sys.sp_set_session_context N'InviterKey', @InviterKey;

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, IsActive, GoogleSubject)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, 1, @GoogleSubject);

        DECLARE @NewUserId INT = CAST(SCOPE_IDENTITY() AS INT);

        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success, 'Registration successful' AS Message, @NewUserId AS UserId;
    END TRY
    BEGIN CATCH
        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

PRINT 'MainDB registration duplicate checks applied.';
GO
