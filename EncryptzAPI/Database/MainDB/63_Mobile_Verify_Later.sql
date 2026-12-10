/* =============================================================================
   MainDB · 63 · Google sign-up: verify the mobile later
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 62_Registration_No_Duplicates.sql. SAFE TO RE-RUN.
   Adds two columns, one setting and procedures; no existing row is changed.
   Off until Platform console › Settings › GoogleSignUpVerifyLater = true.
     Users.MobileVerifiedE164  the mobile number (E.164) proved by an SMS code; NULL
                               = not proved (every account made before this script)
     Users.MobileVerifyLater   1 = made with Google and "Skip, verify later": the
                               app reminds the person until the number is proved
     GoogleSignUpVerifyLater   true = a new Google account may skip the SMS code
     sp_User_SelfRegister,
     sp_User_SelfRegisterGoogle  as in 62, and record the proved number /
                               the skip (@VerifyLater)
     sp_User_MobileStatus      the number, the proved number and the skip flag
     sp_User_ConfirmMobile     consumes the SMS code and records the proved number
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Users') IS NULL
   OR OBJECT_ID('dbo.tvf_User_MobileTaken') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run 62_Registration_No_Duplicates.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO
IF COL_LENGTH('dbo.Users', 'MobileVerifiedE164') IS NULL
    ALTER TABLE dbo.Users ADD MobileVerifiedE164 NVARCHAR(20) NULL;
GO
IF COL_LENGTH('dbo.Users', 'MobileVerifyLater') IS NULL
    ALTER TABLE dbo.Users ADD MobileVerifyLater BIT NOT NULL
        CONSTRAINT DF_Users_MobileVerifyLater DEFAULT (0);
GO
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'GoogleSignUpVerifyLater', 'false'
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'GoogleSignUpVerifyLater');
GO
/* Same as script 62, and the number proved by the SMS code is recorded. */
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

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, AadhaarNumber, IsActive, MobileVerifiedE164)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, @AadhaarNumber, 1,
                CASE WHEN @MobileOtpId IS NOT NULL THEN @MobileE164 END);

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

/* Same as script 62; a mobile not proved by SMS is marked "verify later" when @VerifyLater = 1
   (the API passes it only while GoogleSignUpVerifyLater is true). */
CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegisterGoogle
    @FullName      NVARCHAR(200),
    @Email         NVARCHAR(256),
    @MobileNumber  NVARCHAR(20),
    @PasswordHash  NVARCHAR(200),
    @GoogleSubject NVARCHAR(64),
    @ReferralToken UNIQUEIDENTIFIER = NULL,
    @InviterKey    VARCHAR(16) = NULL,
    @MobileOtpId   INT = NULL,
    @MobileE164    NVARCHAR(20) = NULL,
    @VerifyLater   BIT = 0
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

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, IsActive, GoogleSubject, MobileVerifiedE164, MobileVerifyLater)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, 1, @GoogleSubject,
                CASE WHEN @MobileOtpId IS NOT NULL THEN @MobileE164 END,
                CASE WHEN @MobileOtpId IS NULL AND @VerifyLater = 1 THEN 1 ELSE 0 END);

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

/* The mobile of a signed-in person and whether it still has to be proved. */
CREATE OR ALTER PROCEDURE dbo.sp_User_MobileStatus
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ISNULL(MobileNumber, '') AS MobileNumber,
           MobileVerifiedE164,
           MobileVerifyLater
    FROM dbo.Users
    WHERE UserId = @UserId AND IsActive = 1;
END
GO
/* Consumes a checked SMS code of the person's own number and records the number as proved. */
CREATE OR ALTER PROCEDURE dbo.sp_User_ConfirmMobile
    @UserId     INT,
    @MobileOtpId INT,
    @MobileE164 NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRY
        BEGIN TRANSACTION;
        UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
        SET IsUsed = 1
        WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164
          AND Purpose = 'RegistrationMobile' AND IsUsed = 0
          AND Attempts < 5 AND ExpiresAt > GETDATE();
        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The mobile verification code is invalid or expired' AS Message;
            RETURN;
        END
        UPDATE dbo.Users
        SET MobileVerifiedE164 = @MobileE164, MobileVerifyLater = 0
        WHERE UserId = @UserId AND IsActive = 1;
        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'User not found' AS Message;
            RETURN;
        END
        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Mobile number verified.' AS Message;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO
PRINT 'MainDB mobile verify later applied (off until GoogleSignUpVerifyLater = true).';
GO
