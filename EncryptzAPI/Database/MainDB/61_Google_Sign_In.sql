/* =============================================================================
   MainDB · 61 · sign in and create an account with Google
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 60_Account_Mobile_Verification.sql. SAFE TO RE-RUN.

   Off by default: nothing changes until a platform administrator enters the Google
   OAuth Client ID (GoogleClientId) in Platform console › Settings. Then Sign in and
   Create Account show "Continue with Google".

     GoogleClientId        the OAuth web client id (....apps.googleusercontent.com)

   Users.GoogleSubject     the Google account (the "sub" of its ID token) a user signs in
                           with; set the first time they continue with Google. One user
                           per Google account.

   The API checks the Google ID token (signature, audience = GoogleClientId, verified
   e-mail) before any of these procedures is called.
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
   OR OBJECT_ID('dbo.PlatformSettings') IS NULL
   OR OBJECT_ID('dbo.sp_AccountMobileOtp_Consume') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run 60_Account_Mobile_Verification.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'GoogleClientId', ''
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'GoogleClientId');
GO

IF COL_LENGTH('dbo.Users', 'GoogleSubject') IS NULL
    ALTER TABLE dbo.Users ADD GoogleSubject NVARCHAR(64) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Users_GoogleSubject' AND object_id = OBJECT_ID('dbo.Users'))
    CREATE UNIQUE INDEX UX_Users_GoogleSubject ON dbo.Users (GoogleSubject) WHERE GoogleSubject IS NOT NULL;
GO

/* The user of a Google account: the one linked to it, else the one with its (Google-verified) e-mail. */
CREATE OR ALTER PROCEDURE dbo.sp_User_FindForGoogle
    @GoogleSubject NVARCHAR(64),
    @Email         NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;
    SET @Email = LOWER(LTRIM(RTRIM(@Email)));

    SELECT TOP 1 u.UserId, u.Email, u.IsActive, u.GoogleSubject
    FROM dbo.Users u
    WHERE u.GoogleSubject = @GoogleSubject
       OR (u.Email = @Email AND u.GoogleSubject IS NULL)
    ORDER BY CASE WHEN u.GoogleSubject = @GoogleSubject THEN 0 ELSE 1 END, u.UserId;
END
GO

/* Links a Google account to a user the first time they continue with Google. */
CREATE OR ALTER PROCEDURE dbo.sp_User_LinkGoogle
    @UserId        INT,
    @GoogleSubject NVARCHAR(64)
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Users
    SET GoogleSubject = @GoogleSubject
    WHERE UserId = @UserId
      AND GoogleSubject IS NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.Users o WHERE o.GoogleSubject = @GoogleSubject);

    SELECT CAST(@@ROWCOUNT AS INT) AS Linked;
END
GO

/*
   A new account from Google: the e-mail is verified by Google. The mobile number is required;
   its SMS code (when SMS verification is on) is consumed in the same transaction.
   The password hash is random: the person signs in with Google, or sets a password with
   Forgot password.
*/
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

    IF EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.Users WHERE GoogleSubject = @GoogleSubject)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This Google account already has an account. Sign in with Google.' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END
    IF @MobileNumber IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Enter your mobile number' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.Users WHERE MobileNumber = @MobileNumber)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Mobile number already registered' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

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

PRINT 'MainDB Google sign-in applied (off until GoogleClientId is set).';
GO
