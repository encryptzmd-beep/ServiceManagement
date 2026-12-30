using EncryptzBL.Common;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Security;
using EncryptzBL.Common.Tenant;
using EncryptzBL.Common.Wallet;
using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Reflection;
using System.Security.Claims;
using System.Text;

namespace EncryptzBL.Infrastructure.User.Modules
{
    public class AuthService : BaseRepository, IAuthService
    {
        private readonly IConfiguration _config;
        private readonly IEmailService _emailService;
        private readonly IAccountEmailOtpService _accountEmailOtp;
        private readonly IConnectionResolver _connectionResolver;
        private readonly ITenantUserSyncService _userSync;
        private readonly ILogger<AuthService> _logger;

        // A user whose GLOBAL role (Users.RoleId) is Admin administers the platform: every company.
        private const string PlatformAdminRole = "Admin";

        // Auth is control-plane: it must run against MainDB (login happens before a
        // project DB is selected). Users, Roles, Menus, Companies and Projects live in MainDB.
        // The resolver lets us reach a project's OWN DB to read/validate its locations.
        // The user sync mirrors MainDB users (and their technician rows) into that project DB.
        private readonly IAccountMobileOtpService _accountMobileOtp;
        private readonly IGoogleIdTokenValidator _google;
        private readonly GoogleSignInSettings _googleSettings;

        public AuthService(MainDbHelper db, IConfiguration config, IEmailService emailService, IAccountEmailOtpService accountEmailOtp, IAccountMobileOtpService accountMobileOtp, IConnectionResolver connectionResolver, ITenantUserSyncService userSync, ILogger<AuthService> logger, IGoogleIdTokenValidator google, GoogleSignInSettings googleSettings) : base(db)
        {
            _google = google;
            _googleSettings = googleSettings;
            _config = config;
            _emailService = emailService;
            _accountEmailOtp = accountEmailOtp;
            _accountMobileOtp = accountMobileOtp;
            _connectionResolver = connectionResolver;
            _userSync = userSync;
            _logger = logger;
        }

        // ============================================
        // EXISTING METHODS (Keep as is)
        // ============================================

        public async Task<ApiResponse<string>> GenerateOtp(string mobileNumber)
        {
            var otp = new Random().Next(100000, 999999).ToString();

            var parameters = new[]
            {
                SqlParameterHelper.Input("@MobileNumber", mobileNumber),
                SqlParameterHelper.Input("@OtpCode", otp),
                SqlParameterHelper.Input("@ExpiresAt", TimeHelper.IndianNow.AddMinutes(5))
            };

            await ExecuteAsync("sp_Auth_GenerateOtp", parameters);

            return ApiResponse<string>.Ok(null, "OTP sent successfully");
        }

        public async Task<ApiResponse<LoginResponseDto>> ValidateOtp(string mobileNumber, string otpCode)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@MobileNumber", mobileNumber),
                SqlParameterHelper.Input("@OtpCode", otpCode)
            };

            var ds = await GetDataSetAsync("sp_Auth_ValidateOtp", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<LoginResponseDto>.Fail("Invalid or expired OTP");
            }

            var userRow = ds.Tables[0].Rows[0];

            var userId = Convert.ToInt32(userRow["UserId"]);
            var fullName = userRow["FullName"]?.ToString() ?? "";
            var role = userRow["Role"]?.ToString() ?? "";
            var email = userRow["Email"]?.ToString() ?? "";
            var mobile = userRow["MobileNumber"]?.ToString() ?? "";

            var token = GenerateJwtToken(userId, fullName, role, email, mobile);

            var menus = (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
                ? ds.Tables[1].ToList<MenuDto>()
                : new List<MenuDto>();

            var response = new LoginResponseDto
            {
                Token = token,
                FullName = fullName,
                Role = role,
                UserId = userId,
                Menus = menus
            };

            return ApiResponse<LoginResponseDto>.Ok(response, "Login successful");
        }

        public Task<ApiResponse<LoginResponseDto>> Login(string email, string password)
            => Login(email, password, passwordChecked: false);

        /// <summary>passwordChecked true: the person is already proved (Google), no password is read.</summary>
        private async Task<ApiResponse<LoginResponseDto>> Login(string email, string? password, bool passwordChecked)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", email)
            };

            var ds = await GetDataSetAsync("sp_Auth_Login", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<LoginResponseDto>.Fail("Invalid credentials");
            }

            var row = ds.Tables[0].Rows[0];
            var passwordHash = row["PasswordHash"]?.ToString() ?? string.Empty;

            if (!passwordChecked && (string.IsNullOrEmpty(passwordHash) || !BCrypt.Net.BCrypt.Verify(password ?? "", passwordHash)))
            {
                return ApiResponse<LoginResponseDto>.Fail("Invalid credentials");
            }

            var userId = Convert.ToInt32(row["UserId"]);
            var fullName = row["FullName"]?.ToString() ?? "";
            var role = row["Role"]?.ToString() ?? "";
            var mobile = row["MobileNumber"]?.ToString() ?? "";
            int? technicianId = row["technicianId"] == DBNull.Value ? null : Convert.ToInt32(row["technicianId"]);

            var token = GenerateJwtToken(userId, fullName, role, email, mobile);

            var menus = (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
                ? ds.Tables[1].ToList<MenuDto>()
                : new List<MenuDto>();

            var response = new LoginResponseDto
            {
                Token = token,
                FullName = fullName,
                Role = role,
                UserId = userId,
                technicianId = technicianId,
                Menus = menus,
                mobileNumber = mobile
            };

            return ApiResponse<LoginResponseDto>.Ok(response, "Login successful");
        }

        public async Task<ApiResponse> Register(RegisterDto dto)
        {
            if (!RegistrationRules.IsEmail(dto.Email))
                return new ApiResponse(false, "Enter a valid e-mail address");

            var sent = await _accountEmailOtp.SendRegistrationCode(dto.Email);
            return new ApiResponse(false, sent.Success
                ? "The account was not created. A verification link was sent to the recipient. They must finish registration before you assign their role."
                : sent.Message);
        }

        public Task<ApiResponse<string>> SendRegistrationEmailOtp(string email, bool customerPortal = false)
            => _accountEmailOtp.SendRegistrationCode(email, customerPortal);

        public async Task<ApiResponse<string>> VerifyRegistrationEmailOtp(string email, string code)
        {
            var result = await _accountEmailOtp.VerifyRegistrationCode(email, code);
            return result.Success
                ? ApiResponse<string>.Ok(null, "E-mail verified. Continue creating your account.")
                : ApiResponse<string>.Fail(result.Message);
        }

        public async Task<ApiResponse<RegistrationOptionsDto>> GetRegistrationOptions()
            => ApiResponse<RegistrationOptionsDto>.Ok(new RegistrationOptionsDto
            {
                MobileOtp = await _accountMobileOtp.IsRequired(),
                GoogleClientId = await _googleSettings.ClientId(),
                GoogleVerifyLater = await _googleSettings.VerifyLater()
            });

        public async Task<ApiResponse<RegistrationCheckResultDto>> CheckRegistration(RegistrationCheckDto dto)
        {
            var email = (dto?.Email ?? string.Empty).Trim();
            var mobile = (dto?.MobileNumber ?? string.Empty).Trim();
            if (email.Length == 0 && mobile.Length == 0)
                return ApiResponse<RegistrationCheckResultDto>.Fail("Enter an e-mail address or a mobile number");
            if (email.Length > 256 || mobile.Length > 40)
                return ApiResponse<RegistrationCheckResultDto>.Fail("The e-mail address or mobile number is too long");

            var dt = await GetDataTableAsync("sp_User_RegistrationCheck", new[]
            {
                SqlParameterHelper.Input("@Email", email.Length == 0 ? DBNull.Value : (object)email),
                SqlParameterHelper.Input("@MobileNumber", mobile.Length == 0 ? DBNull.Value : (object)mobile)
            });
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<RegistrationCheckResultDto>.Fail("Could not check the details. Try again.");

            return ApiResponse<RegistrationCheckResultDto>.Ok(new RegistrationCheckResultDto
            {
                EmailTaken = Convert.ToBoolean(dt.Rows[0]["EmailTaken"]),
                MobileTaken = Convert.ToBoolean(dt.Rows[0]["MobileTaken"])
            });
        }

        // ============================================
        // GOOGLE SIGN-IN (MainDB 61)
        // ============================================

        private const string GoogleOff = "Sign in with Google is not switched on";
        private const string GoogleRefused = "Google sign-in failed. Try again, or use your e-mail and password.";

        /// <summary>The Google account of a credential, or the reason it is refused.</summary>
        private async Task<(GoogleIdentity? Who, string? Error)> CheckGoogle(string credential)
        {
            var clientId = await _googleSettings.ClientId();
            if (clientId.Length == 0) return (null, GoogleOff);
            var who = await _google.Validate(credential ?? "", clientId);
            return who == null ? (null, GoogleRefused) : (who, null);
        }

        public async Task<ApiResponse<GoogleSignInResultDto>> GoogleSignIn(string credential)
        {
            var (who, error) = await CheckGoogle(credential);
            if (who == null) return ApiResponse<GoogleSignInResultDto>.Fail(error);

            var found = await GetDataTableAsync("sp_User_FindForGoogle", new[]
            {
                SqlParameterHelper.Input("@GoogleSubject", who.Subject),
                SqlParameterHelper.Input("@Email", who.Email)
            });

            if (found == null || found.Rows.Count == 0)
                return ApiResponse<GoogleSignInResultDto>.Ok(new GoogleSignInResultDto
                {
                    SignUp = new GoogleSignUpDto { FullName = who.Name, Email = who.Email }
                }, "Create your account");

            var row = found.Rows[0];
            if (!Convert.ToBoolean(row["IsActive"]))
                return ApiResponse<GoogleSignInResultDto>.Fail("This account is not active. Contact your administrator.");

            var userId = Convert.ToInt32(row["UserId"]);
            if (row["GoogleSubject"] == DBNull.Value)
                await ExecuteAsync("sp_User_LinkGoogle", new[]
                {
                    SqlParameterHelper.Input("@UserId", userId),
                    SqlParameterHelper.Input("@GoogleSubject", who.Subject)
                });

            var login = await LoginWithCompanies(row["Email"]?.ToString() ?? who.Email, null, passwordChecked: true);
            return login.Success && login.Data != null
                ? ApiResponse<GoogleSignInResultDto>.Ok(new GoogleSignInResultDto { Login = login.Data }, "Login successful")
                : ApiResponse<GoogleSignInResultDto>.Fail(login.Message);
        }

        public async Task<ApiResponse<ExtendedLoginResponseDto>> GoogleRegister(GoogleRegisterDto dto)
        {
            if (dto == null) return ApiResponse<ExtendedLoginResponseDto>.Fail("Fill in the form");
            var (who, error) = await CheckGoogle(dto.Credential);
            if (who == null) return ApiResponse<ExtendedLoginResponseDto>.Fail(error);

            var fullName = (dto.FullName ?? "").Trim();
            if (fullName.Length == 0) fullName = who.Name;
            var mobile = (dto.MobileNumber ?? "").Trim();
            if (fullName.Length == 0) return ApiResponse<ExtendedLoginResponseDto>.Fail("Enter your full name");
            if (fullName.Length > 100) return ApiResponse<ExtendedLoginResponseDto>.Fail("The name is longer than 100 characters");
            if (!RegistrationRules.IsMobile(mobile)) return ApiResponse<ExtendedLoginResponseDto>.Fail("Enter a valid mobile number (10 digits)");

            // the e-mail is verified by Google; the mobile by SMS whenever SMS verification is on,
            // unless "Skip, verify later" is allowed (GoogleSignUpVerifyLater) and was chosen
            int? mobileOtpId = null;
            string? e164 = null;
            var verifyLater = false;
            if (await _accountMobileOtp.IsRequired())
            {
                if (string.IsNullOrWhiteSpace(dto.MobileOtpCode) && dto.VerifyLater && await _googleSettings.VerifyLater())
                    verifyLater = true;
                else
                {
                    if (string.IsNullOrWhiteSpace(dto.MobileOtpCode))
                        return ApiResponse<ExtendedLoginResponseDto>.Fail("Verify your mobile number before continuing");
                    var verified = await _accountMobileOtp.VerifyRegistrationCode(mobile, dto.MobileOtpCode);
                    if (!verified.Success) return ApiResponse<ExtendedLoginResponseDto>.Fail(verified.Message);
                    mobileOtpId = verified.Data.OtpId;
                    e164 = verified.Data.E164;
                }
            }

            // no password: a random one nobody knows (Forgot password sets a real one)
            var unusable = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
            var ds = await GetDataSetAsync("sp_User_SelfRegisterGoogle", new[]
            {
                SqlParameterHelper.Input("@FullName", fullName),
                SqlParameterHelper.Input("@Email", who.Email),
                SqlParameterHelper.Input("@MobileNumber", mobile),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(unusable)),
                SqlParameterHelper.Input("@GoogleSubject", who.Subject),
                SqlParameterHelper.Input("@ReferralToken", Guid.TryParse(dto.ReferralToken, out var referral) ? (object)referral : DBNull.Value),
                SqlParameterHelper.Input("@InviterKey", (object?)WalletRules.NormalizeInviteKey(dto.InviterKey) ?? DBNull.Value),
                SqlParameterHelper.Input("@MobileOtpId", (object?)mobileOtpId ?? DBNull.Value),
                SqlParameterHelper.Input("@MobileE164", (object?)e164 ?? DBNull.Value),
                SqlParameterHelper.Input("@VerifyLater", verifyLater)
            });

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
                return ApiResponse<ExtendedLoginResponseDto>.Fail("Registration failed");
            var result = ds.Tables[0].Rows[0];
            if (Convert.ToInt32(result["Success"]) != 1)
                return ApiResponse<ExtendedLoginResponseDto>.Fail(result["Message"]?.ToString());

            // signed in at once: the person proved their Google account (and the mobile, unless skipped)
            return await LoginWithCompanies(who.Email, null, passwordChecked: true);
        }

        public Task<ApiResponse<string>> SendRegistrationMobileOtp(string mobile, bool customerPortal = false)
            => _accountMobileOtp.SendRegistrationCode(mobile, customerPortal);

        public async Task<ApiResponse<string>> VerifyRegistrationMobileOtp(string mobile, string code)
        {
            var result = await _accountMobileOtp.VerifyRegistrationCode(mobile, code);
            return result.Success
                ? ApiResponse<string>.Ok(null, "Mobile number verified.")
                : ApiResponse<string>.Fail(result.Message);
        }

        /// <summary>The codes to consume with the new account: e-mail or mobile (see RegistrationVerification).</summary>
        private Task<RegistrationVerification.Result> CheckRegistrationCodes(string email, string? emailCode, string mobile, string? mobileCode)
            => RegistrationVerification.Check(_accountEmailOtp, _accountMobileOtp, email, emailCode, mobile, mobileCode);

        /// <summary>@EmailOtpId and, when verified, @MobileOtpId/@MobileE164 (script 60) for the register procedures.</summary>
        private static SqlParameter[] WithRegistrationCodes(SqlParameter[] parameters, RegistrationVerification.Result codes)
        {
            var list = parameters.ToList();
            list.Add(SqlParameterHelper.Input("@EmailOtpId", (object?)codes.EmailOtpId ?? DBNull.Value));
            if (codes.MobileOtpId != null)
            {
                list.Add(SqlParameterHelper.Input("@MobileOtpId", codes.MobileOtpId.Value));
                list.Add(SqlParameterHelper.Input("@MobileE164", codes.MobileE164!));
            }
            return list.ToArray();
        }

        public async Task<ApiResponse<string>> ForgotPasswordAsync(ForgotPasswordRequestDto dto)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", dto.Email)
            };

            var ds = await GetDataSetAsync("sp_User_ForgotPassword", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<string>.Fail("Email not found");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<string>.Fail(row["Message"]?.ToString());
            }

            var otpCode = row["OtpCode"]?.ToString();
            
            // Send Email with OTP
            string subject = "Password Reset OTP - Encryptz";
            string body = $@"
                <h3>Password Reset Request</h3>
                <p>Hello,</p>
                <p>We received a request to reset your password. Use the following OTP to proceed:</p>
                <div style='font-size: 24px; font-weight: bold; color: #2563eb; padding: 10px; background: #f1f5f9; border-radius: 8px; display: inline-block;'>
                    {otpCode}
                </div>
                <p>This OTP is valid for 10 minutes. If you did not request this, please ignore this email.</p>
                <br/>
                <p>Regards,<br/>Encryptz Team</p>";

            try
            {
                await _emailService.SendEmailAsync(dto.Email, subject, body);
                return ApiResponse<string>.Ok(null, "OTP sent to email successfully");
            }
            catch (Exception)
            {
                // Log exception if needed
                return ApiResponse<string>.Fail("Failed to send email. Please try again later.");
            }
        }

        public async Task<ApiResponse<string>> ResetPasswordAsync(ResetPasswordRequestDto dto)
        {
            var newPasswordHash = BCrypt.Net.BCrypt.HashPassword(dto.NewPassword);

            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", dto.Email),
                SqlParameterHelper.Input("@OtpCode", dto.OtpCode),
                SqlParameterHelper.Input("@NewPasswordHash", newPasswordHash)
            };

            var ds = await GetDataSetAsync("sp_User_ResetPassword", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<string>.Fail("Failed to reset password");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<string>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<string>.Ok(null, row["Message"]?.ToString());
        }

        public async Task<ApiResponse<string>> ChangePasswordAsync(ChangePasswordRequestDto dto)
        {
            DataTable dt = null!;
            if (dto.UserId > 0)
            {
                var parametersCheck = new[] { SqlParameterHelper.Input("@UserId", dto.UserId) };
                dt = await GetDataTableByQueryAsync("SELECT UserId, PasswordHash FROM Users WHERE UserId = @UserId", parametersCheck);
            }
            else if (!string.IsNullOrEmpty(dto.Username))
            {
                var parametersCheck = new[] { SqlParameterHelper.Input("@Username", dto.Username) };
                dt = await GetDataTableByQueryAsync("SELECT UserId, PasswordHash FROM Users WHERE Email = @Username OR MobileNumber = @Username", parametersCheck);
            }

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<string>.Fail("User not found");
            }
            
            var currentHash = dt.Rows[0]["PasswordHash"]?.ToString();
            dto.UserId = Convert.ToInt32(dt.Rows[0]["UserId"]);

            
            if (string.IsNullOrEmpty(currentHash) || !BCrypt.Net.BCrypt.Verify(dto.OldPassword, currentHash))
            {
                return ApiResponse<string>.Fail("Incorrect old password");
            }
            
            var newPasswordHash = BCrypt.Net.BCrypt.HashPassword(dto.NewPassword);
            
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", dto.UserId),
                SqlParameterHelper.Input("@NewPasswordHash", newPasswordHash)
            };

            var ds = await GetDataSetAsync("sp_User_ChangePassword", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<string>.Fail("Failed to change password");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<string>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<string>.Ok(null, row["Message"]?.ToString());
        }


        // ============================================
        // MY PROFILE (the logged-in user)
        // ============================================

        public async Task<ApiResponse<MyProfileDto>> GetMyProfile(int userId, int companyId)
        {
            var profile = await GetSingleAsync<MyProfileDto>("sp_User_GetProfile", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CompanyId", companyId)
            });

            if (profile != null)
                profile.IndividualId = IndividualId.Format(profile.IndividualId);

            return profile == null
                ? ApiResponse<MyProfileDto>.Fail("User not found")
                : ApiResponse<MyProfileDto>.Ok(profile);
        }

        // ── the mobile of a Google account made with "Skip, verify later" (MainDB 63) ──

        public async Task<ApiResponse<MobileStatusDto>> GetMyMobileStatus(int userId)
        {
            var dt = await GetDataTableAsync("sp_User_MobileStatus", new[] { SqlParameterHelper.Input("@UserId", userId) });
            if (dt == null || dt.Rows.Count == 0) return ApiResponse<MobileStatusDto>.Fail("User not found");
            var row = dt.Rows[0];
            var mobile = row["MobileNumber"]?.ToString() ?? "";
            var proved = row["MobileVerifiedE164"] == DBNull.Value ? null : row["MobileVerifiedE164"]?.ToString();
            var later = row["MobileVerifyLater"] != DBNull.Value && Convert.ToBoolean(row["MobileVerifyLater"]);
            var e164 = RegistrationRules.ToE164(mobile);
            return ApiResponse<MobileStatusDto>.Ok(new MobileStatusDto
            {
                MobileNumber = mobile,
                // only an account that skipped, with a number that can get an SMS, while SMS is on
                NeedsVerify = later && e164 != null && e164 != proved && await _accountMobileOtp.IsRequired()
            });
        }

        public async Task<ApiResponse<string>> SendMyMobileCode(int userId, int? companyId = null)
        {
            var status = await GetMyMobileStatus(userId);
            if (!status.Success) return ApiResponse<string>.Fail(status.Message);
            if (!status.Data.NeedsVerify) return ApiResponse<string>.Fail("Your mobile number is already verified");
            return await _accountMobileOtp.SendOwnNumberCode(status.Data.MobileNumber, userId, companyId);
        }

        public async Task<ApiResponse<MobileStatusDto>> VerifyMyMobile(int userId, string code)
        {
            var status = await GetMyMobileStatus(userId);
            if (!status.Success) return status;
            if (!status.Data.NeedsVerify) return ApiResponse<MobileStatusDto>.Fail("Your mobile number is already verified");
            var checkedCode = await _accountMobileOtp.VerifyRegistrationCode(status.Data.MobileNumber, code);
            if (!checkedCode.Success) return ApiResponse<MobileStatusDto>.Fail(checkedCode.Message);

            var dt = await GetDataTableAsync("sp_User_ConfirmMobile", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@MobileOtpId", checkedCode.Data.OtpId),
                SqlParameterHelper.Input("@MobileE164", checkedCode.Data.E164)
            });
            if (dt == null || dt.Rows.Count == 0) return ApiResponse<MobileStatusDto>.Fail("The mobile number could not be verified");
            if (Convert.ToInt32(dt.Rows[0]["Success"]) != 1) return ApiResponse<MobileStatusDto>.Fail(dt.Rows[0]["Message"]?.ToString());

            var after = await GetMyMobileStatus(userId);
            if (after.Success) after.Message = "Mobile number verified.";
            return after;
        }

        public async Task<ApiResponse<MyProfileDto>> UpdateMyProfile(int userId, int companyId, UpdateMyProfileDto dto)
        {
            var dt = await GetDataTableAsync("sp_User_UpdateProfile", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@FullName", dto.FullName ?? ""),
                SqlParameterHelper.Input("@MobileNumber", string.IsNullOrWhiteSpace(dto.MobileNumber) ? (object)DBNull.Value : dto.MobileNumber.Trim())
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<MyProfileDto>.Fail("Update failed");

            var message = dt.Rows[0]["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<MyProfileDto>.Fail(message);

            // the company DB shows the user by name (technician lists, timelines)
            if (companyId > 0)
                await _userSync.TrySyncCompanyUsersAsync(companyId);

            var profile = await GetMyProfile(userId, companyId);
            profile.Message = message;
            return profile;
        }

        public async Task<ApiResponse<string>> ChangeMyPassword(int userId, ChangeMyPasswordDto dto)
        {
            if (string.IsNullOrEmpty(dto.NewPassword) || dto.NewPassword.Length < 6)
                return ApiResponse<string>.Fail("The new password must have at least 6 characters");

            return await ChangePasswordAsync(new ChangePasswordRequestDto
            {
                UserId = userId,
                OldPassword = dto.OldPassword,
                NewPassword = dto.NewPassword
            });
        }

        public async Task<List<MenuDto>> GetMenusByRole(int roleId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@RoleId", roleId)
            };

            var dt = await GetDataTableAsync("sp_Auth_GetMenusByRole", parameters);
            return dt?.ToList<MenuDto>() ?? new List<MenuDto>();
        }

        // ============================================
        // MANAGEMENT METHODS (Users, Roles, Menu Access)
        // ============================================

        public async Task<ApiResponse<List<UserDto>>> GetUsers(int companyId)
        {
            // Company admins manage the members of their own company, with the role they hold in it
            var dt = await GetDataTableAsync("sp_Mgmt_GetUsers", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId)
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<UserDto>>.Ok(new List<UserDto>(), "No users found");

            var list = dt.Rows.Cast<DataRow>().Select(r => new UserDto
            {
                UserId = Convert.ToInt32(r["UserId"]),
                FullName = r["FullName"]?.ToString() ?? "",
                Email = r["Email"]?.ToString() ?? "",
                MobileNumber = r["MobileNumber"]?.ToString() ?? "",
                RoleId = Convert.ToInt32(r["RoleId"]),
                RoleName = r["RoleName"]?.ToString() ?? "",
                IsActive = Convert.ToBoolean(r["IsActive"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"])
            }).ToList();

            return ApiResponse<List<UserDto>>.Ok(list, "Success");
        }

        public async Task<ApiResponse<object>> SaveUser(SaveUserRequest req, int companyId, int savedBy)
        {
            if ((req.UserId ?? 0) <= 0)
            {
                if (!RegistrationRules.IsEmail(req.Email))
                    return ApiResponse<object>.Fail("Enter a valid e-mail address to create a new account");

                var existing = await GetDataTableByQueryAsync(
                    "SELECT TOP 1 UserId FROM dbo.Users WHERE Email = @Email",
                    new[] { SqlParameterHelper.Input("@Email", req.Email.Trim()) });
                if (existing == null || existing.Rows.Count == 0)
                {
                    var sent = await _accountEmailOtp.SendRegistrationCode(req.Email);
                    return ApiResponse<object>.Fail(sent.Success
                        ? "The account was not created. A verification link was sent to the recipient. They must finish registration before you assign their role."
                        : sent.Message);
                }
            }

            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", req.UserId ?? 0),
                SqlParameterHelper.Input("@FullName", req.FullName),
                SqlParameterHelper.Input("@Email", req.Email),
                SqlParameterHelper.Input("@MobileNumber", req.MobileNumber),
                SqlParameterHelper.Input("@RoleId", req.RoleId),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@PasswordHash",
                    string.IsNullOrEmpty(req.Password) ? (object)DBNull.Value : BCrypt.Net.BCrypt.HashPassword(req.Password)),
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@SavedBy", savedBy > 0 ? savedBy : (object)DBNull.Value)
            };

            var dt = await GetDataTableAsync("sp_Mgmt_SaveUser", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<object>.Fail("Save failed");

            var row = dt.Rows[0];

            // UserId 0 = nothing saved; Status carries the reason (duplicate email/mobile, ...)
            if (Convert.ToInt32(row["UserId"]) <= 0)
                return ApiResponse<object>.Fail(row["Status"]?.ToString() ?? "Save failed");

            if (companyId > 0)
                await _userSync.TrySyncCompanyUsersAsync(companyId);
            return ApiResponse<object>.Ok(new
            {
                userId = Convert.ToInt32(row["UserId"]),
                status = row["Status"]?.ToString()
            }, "User saved successfully");
        }

        public async Task<ApiResponse<List<RoleDto>>> GetRoles()
        {
            var dt = await GetDataTableAsync("sp_Mgmt_GetRoles");

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<RoleDto>>.Ok(new List<RoleDto>(), "No roles found");

            var list = dt.Rows.Cast<DataRow>().Select(r => new RoleDto
            {
                RoleId = Convert.ToInt32(r["RoleId"]),
                RoleName = r["RoleName"]?.ToString() ?? "",
                Description = r["Description"]?.ToString(),
                IsActive = Convert.ToBoolean(r["IsActive"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"])
            }).ToList();

            return ApiResponse<List<RoleDto>>.Ok(list, "Success");
        }

        public async Task<ApiResponse<object>> DeleteRole(int roleId)
        {
            var dt = await GetDataTableAsync("sp_Mgmt_DeleteRole", new[]
            {
                SqlParameterHelper.Input("@RoleId", roleId)
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<object>.Fail("Delete failed");

            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";
            return Convert.ToInt32(dt.Rows[0]["Success"]) == 1
                ? ApiResponse<object>.Ok(new { roleId }, message)
                : ApiResponse<object>.Fail(message);
        }

        public async Task<ApiResponse<object>> SaveRole(SaveRoleRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.RoleName))
                return ApiResponse<object>.Fail("Role name is required");
            var invalid = InputSanitizer.Validate(("Role name", req.RoleName), ("Description", req.Description));
            if (invalid != null)
                return ApiResponse<object>.Fail(invalid);

            var parameters = new[]
            {
                SqlParameterHelper.Input("@RoleId", req.RoleId ?? 0),
                SqlParameterHelper.Input("@RoleName", req.RoleName),
                SqlParameterHelper.Input("@Description", (object?)req.Description ?? DBNull.Value),
                SqlParameterHelper.Input("@IsActive", req.IsActive)
            };

            var dt = await GetDataTableAsync("sp_Mgmt_SaveRole", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<object>.Fail("Save failed");

            var row = dt.Rows[0];
            // a built-in role keeps its name: the application checks for it by name
            if (row["Status"]?.ToString() == "Refused")
                return ApiResponse<object>.Fail(dt.Columns.Contains("Message") ? row["Message"]?.ToString() : "Save failed");

            return ApiResponse<object>.Ok(new
            {
                roleId = Convert.ToInt32(row["RoleId"]),
                status = row["Status"]?.ToString()
            }, "Role saved successfully");
        }

        public async Task<ApiResponse<List<MenuAccessDto>>> GetMenuAccess(int roleId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@RoleId", roleId)
            };

            var dt = await GetDataTableAsync("sp_Mgmt_GetMenuAccess", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<MenuAccessDto>>.Ok(new List<MenuAccessDto>(), "No menu access found");

            var list = dt.Rows.Cast<DataRow>().Select(r => new MenuAccessDto
            {
                MenuId = Convert.ToInt32(r["MenuId"]),
                MenuName = r["MenuName"]?.ToString() ?? "",
                MenuPath = r["MenuPath"]?.ToString(),
                ParentMenuId = r["ParentMenuId"] == DBNull.Value ? null : Convert.ToInt32(r["ParentMenuId"]),
                SortOrder = Convert.ToInt32(r["SortOrder"]),
                CanView = Convert.ToBoolean(r["CanView"]),
                CanCreate = Convert.ToBoolean(r["CanCreate"]),
                CanEdit = Convert.ToBoolean(r["CanEdit"]),
                CanDelete = Convert.ToBoolean(r["CanDelete"]),
                HasAccess = Convert.ToBoolean(r["HasAccess"])
            }).ToList();

            return ApiResponse<List<MenuAccessDto>>.Ok(list, "Success");
        }

        public async Task<ApiResponse<string>> SaveMenuAccessBulk(SaveMenuAccessBulkRequest req)
        {
            var json = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                menuId = i.MenuId,
                canView = i.CanView ? 1 : 0,
                canCreate = i.CanCreate ? 1 : 0,
                canEdit = i.CanEdit ? 1 : 0,
                canDelete = i.CanDelete ? 1 : 0
            }));

            var parameters = new[]
            {
                SqlParameterHelper.Input("@RoleId", req.RoleId),
                SqlParameterHelper.Input("@AccessJson", json)
            };

            await ExecuteAsync("sp_Mgmt_SaveMenuAccessBulk", parameters);

            return ApiResponse<string>.Ok(null, "Menu access updated successfully");
        }

        // ============================================
        // MULTI-COMPANY METHODS
        // ============================================

        public async Task<ApiResponse<ExtendedLoginResponseDto>> SelfRegister(SelfRegisterDto dto)
        {
            var problem = RegistrationRules.Problem(dto);
            if (problem != null)
                return ApiResponse<ExtendedLoginResponseDto>.Fail(problem);

            var codes = await CheckRegistrationCodes(dto.Email, dto.EmailOtpCode, dto.MobileNumber, dto.MobileOtpCode);
            if (codes.Error != null)
                return ApiResponse<ExtendedLoginResponseDto>.Fail(codes.Error);

            var parameters = new[]
            {
                SqlParameterHelper.Input("@FullName", dto.FullName),
                SqlParameterHelper.Input("@Email", dto.Email),
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(dto.Password)),
                SqlParameterHelper.Input("@AadhaarNumber", (object?)dto.AadhaarNumber ?? DBNull.Value),
                SqlParameterHelper.Input("@ReferralToken", Guid.TryParse(dto.ReferralToken, out var referral) ? (object)referral : DBNull.Value),
                SqlParameterHelper.Input("@InviterKey", (object?)WalletRules.NormalizeInviteKey(dto.InviterKey) ?? DBNull.Value)
            };
            parameters = WithRegistrationCodes(parameters, codes);

            var ds = await GetDataSetAsync("sp_User_SelfRegister", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<ExtendedLoginResponseDto>.Fail("Registration failed");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<ExtendedLoginResponseDto>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<ExtendedLoginResponseDto>.Ok(null, row["Message"]?.ToString());
        }

        public Task<ApiResponse<ExtendedLoginResponseDto>> LoginWithCompanies(string email, string password)
            => LoginWithCompanies(email, password, passwordChecked: false);

        private async Task<ApiResponse<ExtendedLoginResponseDto>> LoginWithCompanies(string email, string? password, bool passwordChecked)
        {
            var loginResult = await Login(email, password, passwordChecked);

            if (!loginResult.Success || loginResult.Data == null)
            {
                return ApiResponse<ExtendedLoginResponseDto>.Fail(loginResult.Message);
            }

            var companiesResult = await GetUserCompanies(loginResult.Data.UserId);

            var response = new ExtendedLoginResponseDto
            {
                Token = loginResult.Data.Token,
                FullName = loginResult.Data.FullName,
                Role = loginResult.Data.Role,
                UserId = loginResult.Data.UserId,
                technicianId = loginResult.Data.technicianId,
                mobileNumber = loginResult.Data.mobileNumber,
                Email = email,
                // the role of a login token is the global role
                IsPlatformAdmin = loginResult.Data.Role == PlatformAdminRole,
                IndividualId = (await GetUserById(loginResult.Data.UserId)).IndividualId,

                // keep empty until company selected
                Menus = new List<MenuDto>(),

                Companies = companiesResult.Data ?? new List<CompanyResponseDto>()
            };

            return ApiResponse<ExtendedLoginResponseDto>.Ok(response, "Login successful");
        }

        public async Task<ApiResponse<List<CompanyResponseDto>>> GetUserCompanies(int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_User_GetCompanies", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<CompanyResponseDto>>.Ok(new List<CompanyResponseDto>(), "No companies found");
            }

            var companies = dt.Rows.Cast<DataRow>().Select(r => new CompanyResponseDto
            {
                CompanyId = Convert.ToInt32(r["CompanyId"]),
                CompanyName = r["CompanyName"]?.ToString() ?? "",
                CompanyCode = r["CompanyCode"]?.ToString() ?? "",
                Address = r["Address"]?.ToString()!,
                City = r["City"]?.ToString()!,
                PhoneNumber = r["PhoneNumber"]?.ToString()!,
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? "",
                IsLinked = Convert.ToBoolean(r["IsLinked"]),
                ProvisionStatus = CompanyResponseDto.StatusFrom(
                    r.Table.Columns.Contains("ProvisionStatus") ? r["ProvisionStatus"] : null),
                IsCreator = r.Table.Columns.Contains("IsCreator") && r["IsCreator"] != DBNull.Value && Convert.ToBoolean(r["IsCreator"])
            }).ToList();

            return ApiResponse<List<CompanyResponseDto>>.Ok(companies, "Success");
        }

        public async Task<ApiResponse<LoginResponseDto>> SelectCompany(int userId, int companyId, EncryptzBL.Common.Platform.SupportSession? support = null)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@CompanyId", companyId)
    };

            var dt = await GetDataTableAsync("sp_User_SelectCompany", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<LoginResponseDto>.Fail("You don't have access to this company");
            }

            var row = dt.Rows[0];

            var role = row["RoleInCompany"]?.ToString() ?? "User";
            var companyName = row["CompanyName"]?.ToString() ?? "";
            int technicianId = row["TechnicianId"] != DBNull.Value ? Convert.ToInt32(row["TechnicianId"]) : 0;
            var userInfo = await GetUserById(userId);

            // Company token only: no tenant key yet. Business data stays blocked until
            // the user picks a module + branch via set-scope.
            var token = GenerateJwtTokenWithCompany(
                userId, userInfo.FullName, role, userInfo.Email, userInfo.Mobile,
                companyId,
                platformAdmin: userInfo.Role == PlatformAdminRole,
                support: support);

            if (support == null)
            {
            var sessionParams = new[]
            {
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@AuthToken", token),
        SqlParameterHelper.Input("@ProjectId", (object)DBNull.Value),
        SqlParameterHelper.Input("@LocationId", (object)DBNull.Value)
    };

            await ExecuteAsync("sp_User_UpdateSession", sessionParams);
            }

            // Load menus for selected company + role
            var menuParams = new[]
            {
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@CompanyId", companyId)
    };

            var menuTable = await GetDataTableAsync("sp_User_GetMenusForCompany", menuParams);
            var menus = menuTable != null ? menuTable.ToList<MenuDto>() : new List<MenuDto>();

            var response = new LoginResponseDto
            {
                Token = token,
                FullName = userInfo.FullName,
                Role = role,
                UserId = userId,
                Email = userInfo.Email,
                technicianId = technicianId,
                mobileNumber = userInfo.Mobile,
                IsPlatformAdmin = userInfo.Role == PlatformAdminRole,
                IndividualId = userInfo.IndividualId,
                CompanyName = companyName,
                Menus = menus,
                CompanyId = companyId,
                ProjectKey = "",
                ProjectId = 0,
                LocationId = 0
            };
            WithSupport(response, support);

            return ApiResponse<LoginResponseDto>.Ok(response, "Company selected successfully");
        }

        // ============================================
        // COMPANY -> MODULE -> BRANCH SCOPING
        // Modules and who may open them live in MainDB; branches live in the company DB.
        // ============================================

        /// <summary>The resolved company database + the caller's role for one module.</summary>
        private sealed record ModuleScope(string TenantKey, int ScopeId, string Role, string ModuleName);

        /// <summary>
        /// Checks that the user may open the module of the company and that the company's
        /// database is ready. Returns the scope, or the reason it was refused.
        /// </summary>
        private async Task<(ModuleScope? Scope, string Error)> ResolveModuleScope(int userId, int companyId, string moduleKey)
        {
            var dt = await GetDataTableAsync("sp_User_ValidateScope", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@ModuleKey", moduleKey)
            });

            if (dt == null || dt.Rows.Count == 0)
                return (null, "You don't have access to this company");

            var row = dt.Rows[0];
            var role = row["RoleInCompany"]?.ToString() ?? "";

            var tenantKey = row["TenantKey"]?.ToString() ?? "";
            var refusal = ModuleAccess.Refusal(
                row["ProvisionStatus"]?.ToString(), tenantKey,
                Convert.ToBoolean(row["CompanyEnabled"]), Convert.ToBoolean(row["UserGranted"]), role,
                ModuleAccess.IsReleasedOf(row));
            if (refusal != null)
                return (null, refusal);

            return (new ModuleScope(tenantKey, Convert.ToInt32(row["TenantScopeId"]), role,
                row["ModuleName"]?.ToString() ?? ""), "");
        }

        public async Task<ApiResponse<string>> GetApplicationDatabase(int userId, int companyId, string moduleKey)
        {
            var (scope, error) = await ResolveModuleScope(userId, companyId, moduleKey);
            return scope == null ? ApiResponse<string>.Fail(error) : ApiResponse<string>.Ok(scope.TenantKey);
        }

        public async Task<ApiResponse<List<ModuleDto>>> GetModules(int userId, int companyId)
        {
            var dt = await GetDataTableAsync("sp_User_GetModules", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CompanyId", companyId)
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<ModuleDto>>.Ok(new List<ModuleDto>(), "No modules found");

            // RoleInCompany is empty when the caller is not an active member
            if (string.IsNullOrEmpty(dt.Rows[0]["RoleInCompany"]?.ToString()))
                return ApiResponse<List<ModuleDto>>.Fail("You don't have access to this company");

            var modules = dt.Rows.Cast<DataRow>().Select(r => ModuleDto.From(
                Convert.ToInt32(r["ModuleId"]),
                r["ModuleKey"]?.ToString() ?? "",
                r["ModuleName"]?.ToString() ?? "",
                r["Description"]?.ToString() ?? "",
                r["Icon"]?.ToString() ?? "",
                Convert.ToInt32(r["SortOrder"]),
                Convert.ToBoolean(r["CompanyEnabled"]),
                Convert.ToBoolean(r["UserGranted"]),
                r["RoleInCompany"]?.ToString(),
                ModuleAccess.IsReleasedOf(r),
                r.Table.Columns.Contains("Family") ? r["Family"]?.ToString() ?? "" : "")).ToList();

            // personal applications belong to the page before a company is chosen
            var personal = (await GetPersonalApps())?.Data?.Select(a => a.ModuleKey);
            modules = ModuleAccess.WithoutPersonal(modules, m => m.ModuleKey, personal);

            return ApiResponse<List<ModuleDto>>.Ok(modules, "Success");
        }

        /// <summary>
        /// Personal applications are the same for everybody. A main database without
        /// script 21 has no such procedure: the list is then empty, not an error.
        /// </summary>
        public async Task<List<int>> GetCompanyMemberUserIds(int companyId)
        {
            if (companyId <= 0)
                return new List<int>();

            var members = await GetListAsync<CompanyMemberDto>("sp_Platform_GetCompanyMembers", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId)
            });
            return members.Select(m => m.UserId).Distinct().ToList();
        }

        public async Task<ApiResponse<List<PersonalAppDto>>> GetPersonalApps()
        {
            try
            {
                return ApiResponse<List<PersonalAppDto>>.Ok(
                    await GetListAsync<PersonalAppDto>("sp_User_GetPersonalApps"), "Success");
            }
            catch (Exception ex) when (CompanyCreateRules.IsNotInstalled(ex))
            {
                _logger.LogWarning("Personal applications are not listed: {Procedure} was not found in the main database. Run 21_Applications.sql.", "sp_User_GetPersonalApps");
                return ApiResponse<List<PersonalAppDto>>.Ok(new List<PersonalAppDto>(), "Success");
            }
        }

        public async Task<ApiResponse<List<ProjectDto>>> GetProjects(int userId, int companyId)
        {
            // The deployed UI asks for "projects": the Service module is the company's one.
            var (scope, _) = await ResolveModuleScope(userId, companyId, ModuleAccess.ServiceModuleKey);

            if (scope == null)
                return ApiResponse<List<ProjectDto>>.Ok(new List<ProjectDto>(), "No projects found");

            return ApiResponse<List<ProjectDto>>.Ok(new List<ProjectDto>
            {
                new ProjectDto
                {
                    ProjectId = scope.ScopeId,
                    CompanyId = companyId,
                    ProjectName = scope.ModuleName,
                    ProjectKey = scope.TenantKey
                }
            }, "Success");
        }

        /// <summary>
        /// The branches of the company this member may work in. A company database without
        /// the branch-access script answers as before it: every active branch.
        /// </summary>
        private static async Task<DataTable?> ReadBranchesAsync(ExplicitDbHelper tenantDb, int companyId, int scopeId, int userId, bool isAdmin)
        {
            try
            {
                return await tenantDb.ExecuteDataTableAsync("sp_Branch_GetForUser", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ProjectId", scopeId),
                    SqlParameterHelper.Input("@MainUserId", userId),
                    SqlParameterHelper.Input("@IsAdmin", isAdmin)
                });
            }
            catch (Exception ex) when (BranchAccessRules.IsMissingBranchAccess(ex))
            {
                return await tenantDb.ExecuteDataTableAsync("sp_Project_GetLocations", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ProjectId", scopeId)
                });
            }
        }

        /// <summary>Whether the branch exists and whether this member may work in it.</summary>
        private static async Task<(bool Found, bool HasAccess)> ValidateBranchAsync(ExplicitDbHelper tenantDb, int companyId, int scopeId, int locationId, int userId, bool isAdmin)
        {
            try
            {
                var table = await tenantDb.ExecuteDataTableAsync("sp_Branch_ValidateForUser", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ProjectId", scopeId),
                    SqlParameterHelper.Input("@LocationId", locationId),
                    SqlParameterHelper.Input("@MainUserId", userId),
                    SqlParameterHelper.Input("@IsAdmin", isAdmin)
                });

                return BranchAccessRules.ValidationOutcome(table, newProcedure: true);
            }
            catch (Exception ex) when (BranchAccessRules.IsMissingBranchAccess(ex))
            {
                var table = await tenantDb.ExecuteDataTableAsync("sp_Location_Validate", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ProjectId", scopeId),
                    SqlParameterHelper.Input("@LocationId", locationId)
                });

                return BranchAccessRules.ValidationOutcome(table, newProcedure: false);
            }
        }

        /// <summary>
        /// The branches of the company that do not use the application (MainDB 72: "Only these"
        /// in the platform console). Empty when every branch uses every application, and when the
        /// script has not run on this server (nothing is limited then).
        /// </summary>
        private async Task<HashSet<int>> BranchesNotUsing(int companyId, string moduleKey)
        {
            try
            {
                var dt = await GetDataTableAsync("sp_Company_BranchesNotUsing", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ModuleKey", moduleKey ?? "")
                });
                return dt == null ? new HashSet<int>() : dt.Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["LocationId"])).ToHashSet();
            }
            catch (SqlException ex) when (ex.Number == 2812)
            {
                return new HashSet<int>();
            }
        }

        /// <summary>
        /// Plans per branch (MainDB 75): the branches of <paramref name="candidates"/> without a plan for the application.
        /// Empty unless the company's plans are enforced and its head office is known.
        /// </summary>
        private async Task<HashSet<int>> BranchesWithoutPlan(int companyId, string moduleKey, IEnumerable<int> candidates)
        {
            try
            {
                var ds = await GetDataSetAsync("sp_Company_BranchPlans", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ModuleKey", moduleKey ?? "")
                });
                if (ds.Tables.Count < 2 || ds.Tables[0].Rows.Count == 0) return new HashSet<int>();
                var h = ds.Tables[0].Rows[0];
                int? headOffice = h["HeadOfficeLocationId"] == DBNull.Value ? null : Convert.ToInt32(h["HeadOfficeLocationId"]);
                var withPlan = ds.Tables[1].Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["LocationId"])).ToHashSet();
                return EncryptzBL.Common.Platform.BranchSubscriptionRules.WithoutPlan(candidates, headOffice,
                    Convert.ToBoolean(h["Limited"]), Convert.ToBoolean(h["HasPlan"]), withPlan);
            }
            catch (SqlException ex) when (ex.Number == 2812)
            {
                return new HashSet<int>();
            }
        }

        public async Task<ApiResponse<List<LocationDto>>> GetLocations(int userId, int companyId, string moduleKey)
        {
            var (scope, error) = await ResolveModuleScope(userId, companyId, moduleKey);
            if (scope == null)
                return ApiResponse<List<LocationDto>>.Fail(error);

            // Branches live in the company's own DB
            DataTable? dt;
            try
            {
                var tenantDb = new ExplicitDbHelper(await _connectionResolver.GetServiceConnectionAsync(scope.TenantKey));

                dt = await ReadBranchesAsync(tenantDb, companyId, scope.ScopeId, userId, BranchAccessRules.HasEveryBranch(scope.Role));
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Reading branches failed for company {CompanyId}", companyId);
                return ApiResponse<List<LocationDto>>.Fail("Your company database is not reachable right now. Please try again shortly");
            }

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<LocationDto>>.Ok(new List<LocationDto>(), "No locations found");

            // applications per branch (MainDB 72): a branch that does not use this application is not offered
            var notUsing = await BranchesNotUsing(companyId, moduleKey);

            var locations = dt.Rows.Cast<DataRow>().Select(r => new LocationDto
            {
                LocationId = Convert.ToInt32(r["LocationId"]),
                LocationName = r["LocationName"]?.ToString() ?? "",
                LocationCode = r["LocationCode"]?.ToString(),
                City = r["City"]?.ToString()
            }).Where(l => !notUsing.Contains(l.LocationId)).ToList();

            // plans per branch (MainDB 75): a branch without a plan for this application is not offered (only when plans are enforced)
            var noPlan = await BranchesWithoutPlan(companyId, moduleKey, locations.Select(l => l.LocationId));
            if (noPlan.Count > 0) locations = locations.Where(l => !noPlan.Contains(l.LocationId)).ToList();

            if (locations.Count == 0)
                return ApiResponse<List<LocationDto>>.Ok(locations, "No locations found");
            return ApiResponse<List<LocationDto>>.Ok(locations, "Success");
        }

        public async Task<ApiResponse<LoginResponseDto>> SetScope(int userId, int companyId, string moduleKey, int locationId, EncryptzBL.Common.Platform.SupportSession? support = null)
        {
            _logger.LogInformation("SetScope started for user {UserId}, company {CompanyId}, module {ModuleKey}, location {LocationId}",
                userId, companyId, moduleKey, locationId);

            // 1) Company membership, module subscription + grant, database ready (MainDB)
            var (scope, error) = await ResolveModuleScope(userId, companyId, moduleKey);
            if (scope == null)
                return ApiResponse<LoginResponseDto>.Fail(error);

            // 2) The branch exists and is active in the COMPANY's OWN DB
            (bool Found, bool HasAccess) branch;
            try
            {
                var tenantDb = new ExplicitDbHelper(await _connectionResolver.GetServiceConnectionAsync(scope.TenantKey));

                branch = await ValidateBranchAsync(tenantDb, companyId, scope.ScopeId, locationId, userId, BranchAccessRules.HasEveryBranch(scope.Role));
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Validating branch failed for company {CompanyId}", companyId);
                return ApiResponse<LoginResponseDto>.Fail("Your company database is not reachable right now. Please try again shortly");
            }

            var branchRefusal = BranchAccessRules.EntryRefusal(branch.Found, branch.HasAccess);
            if (branchRefusal != null)
                return ApiResponse<LoginResponseDto>.Fail(branchRefusal);

            // applications per branch (MainDB 72)
            if ((await BranchesNotUsing(companyId, moduleKey)).Contains(locationId))
                return ApiResponse<LoginResponseDto>.Fail($"This branch does not use {(string.IsNullOrWhiteSpace(scope.ModuleName) ? "this application" : scope.ModuleName)}.");
            if ((await BranchesWithoutPlan(companyId, moduleKey, new[] { locationId })).Contains(locationId))
                return ApiResponse<LoginResponseDto>.Fail($"This branch has no plan for {(string.IsNullOrWhiteSpace(scope.ModuleName) ? "this application" : scope.ModuleName)}. Ask the company administrator.");

            // 3) Users/technicians are owned by MainDB: refresh the company DB's mirror and
            //    resolve this user's ids inside it (business procs + FKs use the local ids)
            TenantUserMap? me;
            try
            {
                me = await _userSync.SyncCompanyUserAsync(companyId, locationId, userId);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "SetScope tenant user sync failed for user {UserId}, company {CompanyId}", userId, companyId);
                return ApiResponse<LoginResponseDto>.Fail("Could not prepare your user in this company. Please try again");
            }

            if (me == null)
                return ApiResponse<LoginResponseDto>.Fail("Your user is not set up for this company");

            var userInfo = await GetUserById(userId);

            // 4) Fully scoped token (the tenant key routes every later request)
            var token = GenerateJwtTokenWithCompany(
                userId, userInfo.FullName, scope.Role, userInfo.Email, userInfo.Mobile,
                companyId, scope.TenantKey, scope.ScopeId, locationId, moduleKey,
                me.TenantUserId, me.TechnicianId,
                platformAdmin: userInfo.Role == PlatformAdminRole,
                support: support);

            if (support == null)
                await ExecuteAsync("sp_User_UpdateSession", new[]
                {
                    SqlParameterHelper.Input("@UserId", userId),
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@AuthToken", token),
                    SqlParameterHelper.Input("@ProjectId", (object)DBNull.Value),
                    SqlParameterHelper.Input("@LocationId", locationId)
                });

            var menuTable = await GetDataTableAsync("sp_User_GetMenusForCompany", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@ModuleKey", moduleKey),
                SqlParameterHelper.Input("@LocationId", locationId)   // the menus of this branch's plan (MainDB 75)
            });
            var menus = menuTable != null ? menuTable.ToList<MenuDto>() : new List<MenuDto>();

            var response = new LoginResponseDto
            {
                Token = token,
                FullName = userInfo.FullName,
                Role = scope.Role,
                UserId = userId,
                Email = userInfo.Email,
                technicianId = me.TechnicianId,
                mobileNumber = userInfo.Mobile,
                IsPlatformAdmin = userInfo.Role == PlatformAdminRole,
                IndividualId = userInfo.IndividualId,
                CompanyName = await GetCompanyName(companyId),
                Menus = menus,
                CompanyId = companyId,
                ProjectKey = scope.TenantKey,
                ProjectId = scope.ScopeId,
                ModuleKey = moduleKey,
                LocationId = locationId
            };
            WithSupport(response, support);

            _logger.LogInformation("SetScope completed for user {UserId}, company {CompanyId}", userId, companyId);
            return ApiResponse<LoginResponseDto>.Ok(response, "Scope updated successfully");
        }

        /// <summary>A support session shows who works and until when; it is never a platform administrator of the company app.</summary>
        private static void WithSupport(LoginResponseDto response, EncryptzBL.Common.Platform.SupportSession? support)
        {
            if (support == null) return;
            response.IsPlatformAdmin = false;
            response.Support = new SupportSessionInfo
            {
                Mode = support.Mode,
                EndsAt = support.EndsAt,
                PlatformUserName = support.PlatformUserName,
                ActingAs = response.FullName
            };
            response.FullName = "Encryptz support (" + support.PlatformUserName + ")";
        }

        private async Task<string> GetCompanyName(int companyId)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT CompanyName FROM dbo.Companies WHERE CompanyId = @CompanyId",
                new[] { SqlParameterHelper.Input("@CompanyId", companyId) });

            return dt != null && dt.Rows.Count > 0 ? dt.Rows[0]["CompanyName"]?.ToString() ?? "" : "";
        }

        public async Task<ApiResponse<InvitationResponseDto>> InviteUser(int companyId, string email, string roleInCompany, int invitedBy, string? remarks = null)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Email", email),
                SqlParameterHelper.Input("@RoleInCompany", roleInCompany),
                SqlParameterHelper.Input("@InvitedBy", invitedBy),
                SqlParameterHelper.Input("@Remarks", (object?)remarks ?? DBNull.Value)
            };

            var ds = await GetDataSetAsync("sp_Company_InviteUser", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<InvitationResponseDto>.Fail("Failed to send invitation");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<InvitationResponseDto>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<InvitationResponseDto>.Ok(new InvitationResponseDto
            {
                InvitationId = Convert.ToInt32(row["InvitationId"])
            }, row["Message"]?.ToString());
        }
        // AuthService.cs - ADD THIS METHOD

        public async Task<ApiResponse<bool>> RejectInvitation(int invitationId, int userId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@InvitationId", invitationId),
        SqlParameterHelper.Input("@UserId", userId)
    };

            var ds = await GetDataSetAsync("sp_Company_RejectInvitation", parameters);

            if (ds != null && ds.Tables.Count > 0 && ds.Tables[0].Rows.Count > 0)
            {
                var row = ds.Tables[0].Rows[0];
                var success = Convert.ToInt32(row["Success"]) == 1;

                if (success)
                {
                    return ApiResponse<bool>.Ok(true, row["Message"]?.ToString());
                }
                return ApiResponse<bool>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<bool>.Fail("Failed to reject invitation");
        }
        public async Task<ApiResponse<SelectCompanyResponseDto>> AcceptInvitation(Guid token, int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Token", token),
                SqlParameterHelper.Input("@UserId", userId)
            };

            var ds = await GetDataSetAsync("sp_Company_AcceptInvitation", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<SelectCompanyResponseDto>.Fail("Failed to accept invitation");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<SelectCompanyResponseDto>.Fail(row["Message"]?.ToString());
            }

            var companyId = Convert.ToInt32(row["CompanyId"]);
            var role = row["RoleInCompany"]?.ToString() ?? "User";

            // The new member (e.g. a technician) must show up in the company DB right away
            await _userSync.TrySyncCompanyUsersAsync(companyId);

            var userInfo = await GetUserById(userId);
            var newToken = GenerateJwtTokenWithCompany(userId, userInfo.FullName, role, userInfo.Email, userInfo.Mobile, companyId, platformAdmin: userInfo.Role == PlatformAdminRole);

            var redirectUrl = role switch
            {
                "Admin" => "/admin/dashboard",
                "Technician" => "/technicians/work-orders",
                "Storekeeper" => "/store/inventory",
                "Manager" => "/manager/dashboard",
                _ => "/dashboard"
            };

            return ApiResponse<SelectCompanyResponseDto>.Ok(new SelectCompanyResponseDto
            {
                Token = newToken,
                Role = role,
                RedirectUrl = redirectUrl
            }, row["Message"]?.ToString());
        }

        public async Task<ApiResponse<List<InvitationResponseDto>>> GetPendingInvitations(string email)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", email)
            };

            var dt = await GetDataTableAsync("sp_User_GetPendingInvitations", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<InvitationResponseDto>>.Ok(new List<InvitationResponseDto>(), "No pending invitations");
            }

            var invitations = dt.Rows.Cast<DataRow>().Select(r => new InvitationResponseDto
            {
                InvitationId = Convert.ToInt32(r["InvitationId"]),
                CompanyId = Convert.ToInt32(r["CompanyId"]),
                ProjectId = Convert.ToInt32(r["ProjectId"]),
                CompanyName = r["CompanyName"]?.ToString() ?? "",
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? "",
                Token = Guid.Parse(r["Token"]?.ToString()!),
                ExpiresAt = Convert.ToDateTime(r["ExpiresAt"]),
                InvitedByName = r["InvitedByName"]?.ToString() ?? "System"
            }).ToList();

            return ApiResponse<List<InvitationResponseDto>>.Ok(invitations, "Success");
        }

        public async Task<ApiResponse<CheckUserExistsResponseDto>> CheckUserExists(string email)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", email)
            };

            var dt = await GetDataTableAsync("sp_User_CheckExists", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<CheckUserExistsResponseDto>.Ok(new CheckUserExistsResponseDto { Exists = false }, "User not found");
            }

            var row = dt.Rows[0];
            return ApiResponse<CheckUserExistsResponseDto>.Ok(new CheckUserExistsResponseDto
            {
                Exists = true,
                UserId = Convert.ToInt32(row["UserId"]),
                FullName = row["FullName"]?.ToString()!
            }, "User found");
        }

        public async Task<ApiResponse<List<CompanyUserResponseDto>>> GetCompanyUsers(int companyId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId)
            };

            var dt = await GetDataTableAsync("sp_Company_GetUsers", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<CompanyUserResponseDto>>.Ok(new List<CompanyUserResponseDto>(), "No users found");
            }

            var users = dt.Rows.Cast<DataRow>().Select(r => new CompanyUserResponseDto
            {
                UserId = Convert.ToInt32(r["UserId"]),
                FullName = r["FullName"]?.ToString() ?? "",
                Email = r["Email"]?.ToString() ?? "",
                MobileNumber = r["MobileNumber"]?.ToString() ?? "",
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? "",
                AssignedAt = Convert.ToDateTime(r["AssignedAt"]),
                AssignedByName = r["AssignedByName"]?.ToString() ?? "System"
            }).ToList();

            return ApiResponse<List<CompanyUserResponseDto>>.Ok(users, "Success");
        }

        public async Task<ApiResponse<List<string>>> GetAvailableRoles()
        {
            // one list for the company's own administrator and for the platform (Platform Admin, Administrators)
            var roles = CompanyMemberRules.Roles.ToList();
            return await Task.FromResult(ApiResponse<List<string>>.Ok(roles, "Success"));
        }

        // ============================================
        // CUSTOMER PORTAL METHODS
        // ============================================

        public async Task<ApiResponse<List<CustomerTenantProjectDto>>> ResolveCustomerTenant(string companyCode)
        {
            if (string.IsNullOrWhiteSpace(companyCode))
                return ApiResponse<List<CustomerTenantProjectDto>>.Fail("Company code is required");

            // One company = one database: a company code names exactly one tenant.
            // The DTO keeps its "project" names for the deployed customer pages.
            var dt = await GetDataTableByQueryAsync(
                @"SELECT c.CompanyName, c.TenantKey
                  FROM dbo.Companies c
                  WHERE c.CompanyCode = @CompanyCode AND c.IsActive = 1
                    AND c.ProvisionStatus = 'Ready' AND c.TenantKey IS NOT NULL",
                new[] { SqlParameterHelper.Input("@CompanyCode", companyCode.Trim()) });

            var projects = dt.Rows.Cast<DataRow>().Select(row => new CustomerTenantProjectDto
            {
                CompanyName = row["CompanyName"]?.ToString() ?? string.Empty,
                ProjectName = row["CompanyName"]?.ToString() ?? string.Empty,
                ProjectKey = row["TenantKey"]?.ToString() ?? string.Empty
            }).ToList();

            return projects.Count == 0
                ? ApiResponse<List<CustomerTenantProjectDto>>.Fail("Company code not found")
                : ApiResponse<List<CustomerTenantProjectDto>>.Ok(projects, "Company found", projects.Count);
        }

        public async Task<ApiResponse<CustomerLoginResponseDto>> CustomerRegister(CustomerRegisterDto dto)
        {
            if (!RegistrationRules.IsEmail(dto.Email))
                return ApiResponse<CustomerLoginResponseDto>.Fail("Enter a valid e-mail address");

            var codes = await CheckRegistrationCodes(dto.Email, dto.EmailOtpCode, dto.MobileNumber, dto.MobileOtpCode);
            if (codes.Error != null)
                return ApiResponse<CustomerLoginResponseDto>.Fail(codes.Error);

            var parameters = new[]
            {
                SqlParameterHelper.Input("@FullName", dto.FullName),
                SqlParameterHelper.Input("@Email", dto.Email),
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(dto.Password)),
                SqlParameterHelper.Input("@Address", (object?)dto.Address ?? DBNull.Value),
                SqlParameterHelper.Input("@City", (object?)dto.City ?? DBNull.Value)
            };
            parameters = WithRegistrationCodes(parameters, codes);

            var ds = await GetDataSetAsync("sp_CustomerPortal_Register", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<CustomerLoginResponseDto>.Fail("Registration failed");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<CustomerLoginResponseDto>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<CustomerLoginResponseDto>.Ok(null, row["Message"]?.ToString());
        }

        public async Task<ApiResponse<CustomerLoginResponseDto>> CustomerLogin(string email, string password)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", email)
            };

            var ds = await GetDataSetAsync("sp_CustomerPortal_Login", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<CustomerLoginResponseDto>.Fail("Invalid credentials");
            }

            var row = ds.Tables[0].Rows[0];
            var passwordHash = row["PasswordHash"]?.ToString() ?? string.Empty;

            if (string.IsNullOrEmpty(passwordHash) || !BCrypt.Net.BCrypt.Verify(password, passwordHash))
            {
                return ApiResponse<CustomerLoginResponseDto>.Fail("Invalid credentials");
            }

            var customerPortalId = Convert.ToInt32(row["CustomerPortalId"]);
            var fullName = row["FullName"]?.ToString() ?? "";
            var customerEmail = row["Email"]?.ToString() ?? "";

            var token = GenerateCustomerJwtToken(customerPortalId, customerEmail, fullName);

            return ApiResponse<CustomerLoginResponseDto>.Ok(new CustomerLoginResponseDto
            {
                CustomerPortalId = customerPortalId,
                FullName = fullName,
                Email = customerEmail,
                Token = token,
                RedirectUrl = "/customer-portal/dashboard"
            }, "Login successful");
        }

        public async Task<ApiResponse<CustomerDashboardDto>> GetCustomerDashboard(int customerPortalId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerPortalId", customerPortalId)
            };

            var ds = await GetDataSetAsync("sp_CustomerPortal_GetDashboard", parameters);

            if (ds == null || ds.Tables.Count == 0)
            {
                return ApiResponse<CustomerDashboardDto>.Fail("Failed to load dashboard");
            }

            var profile = new CustomerProfileDto();
            if (ds.Tables[0].Rows.Count > 0)
            {
                var row = ds.Tables[0].Rows[0];
                profile = new CustomerProfileDto
                {
                    CustomerPortalId = Convert.ToInt32(row["CustomerPortalId"]),
                    FullName = row["FullName"]?.ToString() ?? "",
                    Email = row["Email"]?.ToString() ?? "",
                    MobileNumber = row["MobileNumber"]?.ToString() ?? "",
                    Address = row["Address"]?.ToString()!,
                    City = row["City"]?.ToString()!
                };
            }

            var menus = new List<CustomerMenuDto>();
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
            {
                menus = ds.Tables[1].Rows.Cast<DataRow>().Select(r => new CustomerMenuDto
                {
                    MenuId = Convert.ToInt32(r["MenuId"]),
                    MenuName = r["MenuName"]?.ToString() ?? "",
                    MenuPath = r["MenuPath"]?.ToString() ?? "",
                    Icon = r["Icon"]?.ToString() ?? ""
                }).ToList();
            }

            return ApiResponse<CustomerDashboardDto>.Ok(new CustomerDashboardDto
            {
                Profile = profile,
                Menus = menus
            }, "Success");
        }

        // ============================================
        // PRIVATE HELPER METHODS
        // ============================================

        private string GenerateJwtToken(int userId, string fullName, string role, string email, string mobile)
        {
            var key = TenantJwtKeys.SigningKey(_config);

            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Name, fullName),
                new Claim(ClaimTypes.Email, email ?? ""),
                new Claim(ClaimTypes.Role, role),
                new Claim("PlatformAdmin", role == PlatformAdminRole ? "true" : "false")
            };

            var token = new JwtSecurityToken(
                issuer: _config["Jwt:Issuer"],
                audience: _config["Jwt:Audience"],
                claims: claims,
                expires: TimeHelper.IndianNow.AddHours(24),
                signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256)
            );

            return new JwtSecurityTokenHandler().WriteToken(token);
        }

        private string GenerateJwtTokenWithCompany(int userId, string fullName, string role, string email, string mobile, int companyId, string tenantKey = "", int scopeId = 0, int locationId = 0, string moduleKey = "", int tenantUserId = 0, int technicianId = 0, bool platformAdmin = false, EncryptzBL.Common.Platform.SupportSession? support = null)
        {
            var key = TenantJwtKeys.SigningKey(_config);

            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Name, fullName),
                new Claim(ClaimTypes.Email, email ?? ""),
                new Claim(ClaimTypes.Role, role),
                // Global role Admin = platform administrator (manages every company in MainDB)
                // a support session never carries the platform administrator role of the old Platform Admin
                new Claim("PlatformAdmin", platformAdmin && support == null ? "true" : "false")
            };

            // Routing claims consumed by TenantResolutionMiddleware. NameIdentifier stays
            // the MainDB UserId; TenantUserId / TechnicianId are the ids in the company DB.
            claims.AddRange(TenantClaims.BuildScopeClaims(
                companyId, tenantKey, scopeId, locationId, moduleKey, tenantUserId, technicianId));
            if (support != null) claims.AddRange(support.Claims());

            // a support token ends with its access (both in India time, as the other tokens); it is also checked on every request
            var expires = TimeHelper.IndianNow.AddHours(24);
            if (support != null && support.EndsAt < expires) expires = support.EndsAt;

            var token = new JwtSecurityToken(
                issuer: _config["Jwt:Issuer"],
                audience: _config["Jwt:Audience"],
                claims: claims,
                expires: expires,
                signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256)
            );

            return new JwtSecurityTokenHandler().WriteToken(token);
        }

        private string GenerateCustomerJwtToken(int customerPortalId, string email, string fullName)
        {
            var key = TenantJwtKeys.SigningKey(_config);

            var claims = new[]
            {
                new Claim("CustomerPortalId", customerPortalId.ToString()),
                new Claim(ClaimTypes.Email, email),
                new Claim(ClaimTypes.Name, fullName),
                new Claim(ClaimTypes.Role, "Customer")
            };

            var token = new JwtSecurityToken(
                issuer: _config["Jwt:Issuer"],
                audience: _config["Jwt:Audience"],
                claims: claims,
                expires: TimeHelper.IndianNow.AddDays(7),
                signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256)
            );

            return new JwtSecurityTokenHandler().WriteToken(token);
        }

        private async Task<(int UserId, string FullName, string Email, string Mobile, string Role, string IndividualId)> GetUserById(int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_GetUserById", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return (0, "", "", "", "", "");
            }

            var row = dt.Rows[0];
            return (
                Convert.ToInt32(row["UserId"]),
                row["FullName"]?.ToString() ?? "",
                row["Email"]?.ToString() ?? "",
                row["MobileNumber"]?.ToString() ?? "",
                row["RoleName"]?.ToString() ?? "",
                // shown form (EZ-XXXX-XXXX-XXXX); "" on a main database without script 22
                row.Table.Columns.Contains("IndividualId") ? IndividualId.Format(row["IndividualId"]?.ToString()) : ""
            );
        }

        private async Task<string> GetUserName(int userId)
        {
            var user = await GetUserById(userId);
            return user.FullName;
        }

        private async Task<string> GetUserEmail(int userId)
        {
            var user = await GetUserById(userId);
            return user.Email;
        }

        private async Task<string> GetUserMobile(int userId)
        {
            var user = await GetUserById(userId);
            return user.Mobile;
        }
        // Infrastructure/User/Modules/AuthService.cs - ADD THESE METHODS

        #region Company User Management

        public async Task<ApiResponse<List<CompanyUserDetailDto>>> GetCompanyUsersWithDetails(int companyId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@CompanyId", companyId)
         };

            var dt = await GetDataTableAsync("sp_Company_GetUsersWithDetails", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<CompanyUserDetailDto>>.Ok(new List<CompanyUserDetailDto>(), "No users found");
            }

            var users = dt.Rows.Cast<DataRow>().Select(r => new CompanyUserDetailDto
            {
                CompanyUserId = Convert.ToInt32(r["CompanyUserId"]),
                UserId = Convert.ToInt32(r["UserId"]),
                FullName = r["FullName"]?.ToString() ?? "",
                Email = r["Email"]?.ToString() ?? "",
                MobileNumber = r["MobileNumber"]?.ToString() ?? "",
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? "",
                AssignedAt = Convert.ToDateTime(r["AssignedAt"]),
                AssignedBy = r["AssignedBy"]?.ToString() ?? "System",
                IsActive = Convert.ToBoolean(r["IsActive"])
            }).ToList();

            return ApiResponse<List<CompanyUserDetailDto>>.Ok(users, "Success");
        }

        public async Task<ApiResponse<bool>> UpdateUserRoleInCompany(int companyId, int userId, string newRole, int updatedBy)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@NewRole", newRole),
        SqlParameterHelper.Input("@UpdatedBy", updatedBy)
    };

            var dt = await GetDataTableAsync("sp_Company_UpdateUserRole", parameters);

            if (dt != null && dt.Rows.Count > 0 && Convert.ToInt32(dt.Rows[0]["UpdatedCount"]) > 0)
            {
                await _userSync.TrySyncCompanyUsersAsync(companyId);
                return ApiResponse<bool>.Ok(true, "Role updated successfully");
            }

            return ApiResponse<bool>.Fail("Failed to update role");
        }

        public async Task<ApiResponse<bool>> RemoveUserFromCompany(int companyId, int userId, int removedBy)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@RemovedBy", removedBy)
    };

            var dt = await GetDataTableAsync("sp_Company_RemoveUser", parameters);

            if (dt != null && dt.Rows.Count > 0 && Convert.ToInt32(dt.Rows[0]["RemovedCount"]) > 0)
            {
                await _userSync.TrySyncCompanyUsersAsync(companyId);
                return ApiResponse<bool>.Ok(true, "User removed from company");
            }

            return ApiResponse<bool>.Fail("Failed to remove user");
        }

        public async Task<ApiResponse<List<InvitationDetailDto>>> GetPendingInvitationsForCompany(int companyId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@CompanyId", companyId)
    };

            var dt = await GetDataTableAsync("sp_Company_GetPendingInvitations", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<InvitationDetailDto>>.Ok(new List<InvitationDetailDto>(), "No pending invitations");
            }

            var invitations = dt.Rows.Cast<DataRow>().Select(r => new InvitationDetailDto
            {
                InvitationId = Convert.ToInt32(r["InvitationId"]),
                Email = r["Email"]?.ToString() ?? "",
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? "",
                Status = r["Status"]?.ToString() ?? "",
                ExpiresAt = Convert.ToDateTime(r["ExpiresAt"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"]),
                CreatedByName = r["CreatedByName"]?.ToString() ?? "System"
            }).ToList();

            return ApiResponse<List<InvitationDetailDto>>.Ok(invitations, "Success");
        }

        public async Task<ApiResponse<bool>> CancelInvitation(int invitationId, int cancelledBy, int companyId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@InvitationId", invitationId),
        SqlParameterHelper.Input("@CancelledBy", cancelledBy),
        SqlParameterHelper.Input("@CompanyId", companyId)
    };

            var dt = await GetDataTableAsync("sp_Company_CancelInvitation", parameters);

            if (dt == null || dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["CancelledCount"]) == 0)
                return ApiResponse<bool>.Fail("Invitation not found or already handled");

            return ApiResponse<bool>.Ok(true, "Invitation cancelled");
        }

        #endregion

        #region Join Requests

        public async Task<ApiResponse<JoinRequestDto>> CreateJoinRequest(int userId, int companyId, string requestedRole, string? remarks = null)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId),
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@RequestedRole", requestedRole),
        SqlParameterHelper.Input("@Remarks", (object?)remarks ?? DBNull.Value)
    };

            var ds = await GetDataSetAsync("sp_Company_CreateJoinRequest", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<JoinRequestDto>.Fail("Failed to create request");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<JoinRequestDto>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<JoinRequestDto>.Ok(new JoinRequestDto
            {
                RequestId = Convert.ToInt32(row["RequestId"])
            }, row["Message"]?.ToString());
        }

        public async Task<ApiResponse<List<JoinRequestDto>>> GetPendingJoinRequests(int companyId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@CompanyId", companyId)
    };

            var dt = await GetDataTableAsync("sp_Company_GetPendingRequests", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<JoinRequestDto>>.Ok(new List<JoinRequestDto>(), "No pending requests");
            }

            var requests = dt.Rows.Cast<DataRow>().Select(r => new JoinRequestDto
            {
                RequestId = Convert.ToInt32(r["RequestId"]),
                UserId = Convert.ToInt32(r["UserId"]),
                UserName = r["UserName"]?.ToString() ?? "",
                UserEmail = r["UserEmail"]?.ToString() ?? "",
                MobileNumber = r["MobileNumber"]?.ToString() ?? "",
                RequestedRole = r["RequestedRole"]?.ToString() ?? "",
                Remarks = r["Remarks"]?.ToString()!,
                RequestedAt = Convert.ToDateTime(r["RequestedAt"]),
                Status = r["Status"]?.ToString() ?? ""
            }).ToList();

            return ApiResponse<List<JoinRequestDto>>.Ok(requests, "Success");
        }

        public async Task<ApiResponse<bool>> ApproveJoinRequest(int requestId, int companyId, int reviewedBy)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@RequestId", requestId),
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@ReviewedBy", reviewedBy)
    };

            var ds = await GetDataSetAsync("sp_Company_ApproveRequest", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<bool>.Fail("Failed to approve request");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (success)
                await _userSync.TrySyncCompanyUsersAsync(companyId);

            return success ? ApiResponse<bool>.Ok(true, row["Message"]?.ToString())
                           : ApiResponse<bool>.Fail(row["Message"]?.ToString());
        }

        public async Task<ApiResponse<bool>> RejectJoinRequest(int requestId, int companyId, int reviewedBy, string? reason = null)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@RequestId", requestId),
        SqlParameterHelper.Input("@CompanyId", companyId),
        SqlParameterHelper.Input("@ReviewedBy", reviewedBy),
        SqlParameterHelper.Input("@RejectionReason", (object?)reason ?? DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_Company_RejectRequest", parameters);

            if (dt == null || dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["RejectedCount"]) == 0)
                return ApiResponse<bool>.Fail("Request not found or already handled");

            return ApiResponse<bool>.Ok(true, "Request rejected");
        }

        public async Task<ApiResponse<List<CompanyInfoDto>>> GetAllCompaniesForUser(int userId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId)
    };

            var dt = await GetDataTableAsync("sp_Company_GetAllCompanies", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<CompanyInfoDto>>.Ok(new List<CompanyInfoDto>(), "No companies found");
            }

            var companies = dt.Rows.Cast<DataRow>().Select(r => new CompanyInfoDto
            {
                CompanyId = Convert.ToInt32(r["CompanyId"]),
                CompanyName = r["CompanyName"]?.ToString() ?? "",
                CompanyCode = r["CompanyCode"]?.ToString() ?? "",
                City = r["City"]?.ToString()!,
                UserStatus = r["UserStatus"]?.ToString() ?? "Available"
            }).ToList();

            return ApiResponse<List<CompanyInfoDto>>.Ok(companies, "Success");
        }

        #endregion

        // AuthService.cs - ADD THESE METHODS

        #region My Join Requests (User's own requests)

        public async Task<ApiResponse<List<MyJoinRequestDto>>> GetMyJoinRequests(int userId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId)
    };

            var dt = await GetDataTableAsync("sp_User_GetMyJoinRequests", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<MyJoinRequestDto>>.Ok(new List<MyJoinRequestDto>(), "No pending requests");
            }

            var requests = dt.Rows.Cast<DataRow>().Select(r => new MyJoinRequestDto
            {
                RequestId = Convert.ToInt32(r["RequestId"]),
                CompanyId = Convert.ToInt32(r["CompanyId"]),
                CompanyName = r["CompanyName"]?.ToString() ?? "",
                RequestedRole = r["RequestedRole"]?.ToString() ?? "",
                Remarks = r["Remarks"]?.ToString()!,
                RequestedAt = Convert.ToDateTime(r["RequestedAt"]),
                Status = r["Status"]?.ToString() ?? ""
            }).ToList();

            return ApiResponse<List<MyJoinRequestDto>>.Ok(requests, "Success");
        }

        public async Task<ApiResponse<bool>> CancelJoinRequest(int requestId, int userId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@RequestId", requestId),
        SqlParameterHelper.Input("@UserId", userId)
    };

            var ds = await GetDataSetAsync("sp_User_CancelJoinRequest", parameters);

            if (ds != null && ds.Tables.Count > 0 && ds.Tables[0].Rows.Count > 0)
            {
                var row = ds.Tables[0].Rows[0];
                var success = Convert.ToInt32(row["Success"]) == 1;

                if (success)
                {
                    return ApiResponse<bool>.Ok(true, row["Message"]?.ToString());
                }
                return ApiResponse<bool>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<bool>.Fail("Failed to cancel request");
        }

        #endregion

        #region Get Current Company from Session

        public async Task<int> GetCurrentCompanyIdFromSession(int userId)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId)
    };

            var dt = await GetDataTableAsync("sp_User_GetCurrentSessionCompany", parameters);

            if (dt != null && dt.Rows.Count > 0)
            {
                return Convert.ToInt32(dt.Rows[0]["SelectedCompanyId"]);
            }

            return 0;
        }
        // AuthService.cs - ADD THIS METHOD

        public async Task<ApiResponse<List<UserDto>>> SearchUsers(string searchTerm)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@SearchTerm", searchTerm)
    };

            var dt = await GetDataTableAsync("sp_Users_Search", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<UserDto>>.Ok(new List<UserDto>(), "No users found");
            }

            var users = dt.Rows.Cast<DataRow>().Select(r => new UserDto
            {
                UserId = Convert.ToInt32(r["UserId"]),
                FullName = r["FullName"]?.ToString() ?? "",
                Email = r["Email"]?.ToString() ?? "",
                MobileNumber = r["MobileNumber"]?.ToString() ?? "",
                RoleId = Convert.ToInt32(r["RoleId"]),
                RoleName = r["RoleName"]?.ToString() ?? "",
                IsActive = Convert.ToBoolean(r["IsActive"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"])
            }).ToList();

            return ApiResponse<List<UserDto>>.Ok(users, "Success");
        }
        #endregion
    }
}