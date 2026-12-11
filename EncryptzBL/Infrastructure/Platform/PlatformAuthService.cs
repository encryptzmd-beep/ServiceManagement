using System.Data;
using System.Net;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// The platform login: password, then a code e-mailed to the user's own address, then a
    /// short access token plus a refresh token that is rotated on every use. Also the invite /
    /// reset links, the password change and the step-up code asked before a sensitive action.
    /// </summary>
    public interface IPlatformAuthService
    {
        bool IsConfigured { get; }
        Task<ApiResponse<PlatformLoginChallenge>> Login(PlatformLoginRequest req, PlatformCaller caller);
        /// <summary>What the login page offers (the Google button).</summary>
        Task<PlatformLoginOptions> LoginOptions();
        /// <summary>Continue with Google: replaces the password; the e-mailed code is still asked.</summary>
        Task<ApiResponse<PlatformLoginChallenge>> GoogleLogin(PlatformGoogleRequest req, PlatformCaller caller);
        Task<ApiResponse<PlatformIssuedSession>> Verify(PlatformVerifyRequest req, PlatformCaller caller);
        Task<ApiResponse<PlatformIssuedSession>> Refresh(string? refreshToken, PlatformCaller caller);
        Task Logout(string? refreshToken, PlatformCaller caller);
        Task<ApiResponse<string>> ForgotPassword(PlatformForgotRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> SetPassword(PlatformSetPasswordRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> ChangePassword(PlatformChangePasswordRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> SendStepUp(PlatformCaller caller);
        Task<ApiResponse<PlatformStepUpResult>> VerifyStepUp(PlatformStepUpRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> SendInvite(int platformUserId, PlatformCaller caller);
        /// <summary>The caller's trusted browsers (MainDB 65).</summary>
        Task<ApiResponse<List<PlatformTrustedBrowser>>> TrustedBrowsers(PlatformCaller caller);
        /// <summary>Forgets one trusted browser of the caller, or all of them (id null).</summary>
        Task<ApiResponse<string>> ForgetTrustedBrowser(long? id, PlatformCaller caller);
        Task<PlatformPrincipal?> GetPrincipal(int platformUserId);
    }

    public class PlatformAuthService : BaseRepository, IPlatformAuthService
    {
        public const string WrongLogin = "The e-mail or the password is wrong.";
        public const string NotConfigured = "The platform login is not set up on this server yet.";
        public const string GoogleNotAllowed = "This Google account cannot sign in to the platform console.";
        public const string ForgotAnswer = "If the e-mail belongs to an active platform user, a link is on its way. It is valid for a short time.";

        private readonly IPlatformTokenService _tokens;
        private readonly IEmailService _email;
        private readonly PlatformSettingsReader _settings;
        private readonly ILogger<PlatformAuthService> _logger;
        private readonly GoogleSignInSettings _googleSettings;
        private readonly IGoogleIdTokenValidator _google;

        public PlatformAuthService(MainDbHelper db, IPlatformTokenService tokens, IEmailService email,
            PlatformSettingsReader settings, ILogger<PlatformAuthService> logger,
            GoogleSignInSettings googleSettings, IGoogleIdTokenValidator google) : base(db)
        {
            _tokens = tokens;
            _email = email;
            _settings = settings;
            _logger = logger;
            _googleSettings = googleSettings;
            _google = google;
        }

        public bool IsConfigured => _tokens.IsConfigured;
        private PlatformAuthOptions O => _tokens.Options;

        // ── Sign in ─────────────────────────────────────────────────────────

        public async Task<ApiResponse<PlatformLoginChallenge>> Login(PlatformLoginRequest req, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<PlatformLoginChallenge>.Fail(NotConfigured);

            var email = PlatformAuthRules.NormalizeEmail(req?.Email);
            var password = req?.Password ?? "";
            if (email.Length == 0 || email.Length > 256 || password.Length == 0 || password.Length > 128)
                return ApiResponse<PlatformLoginChallenge>.Fail(WrongLogin);

            var dt = await GetDataTableAsync("sp_PlatformUser_GetForLogin", new[] { SqlParameterHelper.Input("@Email", email) });
            var row = dt.Rows.Count > 0 ? dt.Rows[0] : null;

            var hash = row?["PasswordHash"] as string;
            var active = row != null && Convert.ToBoolean(row["IsActive"]);
            // Always one BCrypt check, so an unknown e-mail answers as slowly as a known one.
            var matched = BCrypt.Net.BCrypt.Verify(password, string.IsNullOrEmpty(hash) ? PlatformAuthRules.DummyHash : hash)
                          && !string.IsNullOrEmpty(hash) && active;

            if (row == null)
                return ApiResponse<PlatformLoginChallenge>.Fail(WrongLogin);

            var userId = Convert.ToInt32(row["PlatformUserId"]);
            var lockedSeconds = Convert.ToInt32(row["LockedSeconds"]);

            if (lockedSeconds > 0)
            {
                // Say it is locked only to someone who knows the password; others get the usual answer.
                return ApiResponse<PlatformLoginChallenge>.Fail(matched
                    ? $"Too many failed attempts. Try again in {Math.Max(1, (int)Math.Ceiling(lockedSeconds / 60.0))} minute(s)."
                    : WrongLogin);
            }

            if (!matched)
            {
                if (active)
                    await ExecuteAsync("sp_PlatformUser_LoginFailed", new[]
                    {
                        SqlParameterHelper.Input("@PlatformUserId", userId),
                        SqlParameterHelper.Input("@MaxFailures", O.MaxFailures),
                        SqlParameterHelper.Input("@LockMinutes", O.LockMinutes),
                        SqlParameterHelper.Input("@Ip", Ip(caller))
                    });
                return ApiResponse<PlatformLoginChallenge>.Fail(WrongLogin);
            }

            return await TrustedSignIn(userId, caller)
                ?? await SendLoginCode(userId, row["Email"].ToString()!, row["FullName"].ToString()!, caller);
        }

        public async Task<PlatformLoginOptions> LoginOptions()
            => new()
            {
                GoogleClientId = IsConfigured ? await _googleSettings.PlatformClientId() : "",
                TrustBrowserDays = IsConfigured ? await TrustBrowserDays() : 0
            };

        /// <summary>Days a browser may be trusted (Platform console › Settings › PlatformTrustBrowserDays); 0 = off.</summary>
        private async Task<int> TrustBrowserDays()
        {
            var all = await _settings.ReadAll();
            return all.TryGetValue(PlatformSettingRules.PlatformTrustBrowserDays, out var v) ? PlatformSettingRules.TrustBrowserDays(v) : 0;
        }

        /// <summary>
        /// The password (or Google) was right on a browser this user trusted: signed in without a code.
        /// Null when the browser is not trusted (or trusting is off): the code is sent as usual.
        /// </summary>
        private async Task<ApiResponse<PlatformLoginChallenge>?> TrustedSignIn(int userId, PlatformCaller caller)
        {
            if (!PlatformAuthRules.IsTokenShape(caller?.TrustToken) || await TrustBrowserDays() == 0)
                return null;

            var dt = await GetDataTableAsync("sp_PlatformTrustedBrowser_Check", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", userId),
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(caller!.TrustToken!))
            });
            if (dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["Trusted"]) != 1)
                return null;

            var principal = await GetPrincipal(userId);
            if (principal == null || !principal.IsActive)
                return ApiResponse<PlatformLoginChallenge>.Fail("This account is not active.");

            var issued = await StartSession(principal, caller);
            if (!issued.Success)
                return ApiResponse<PlatformLoginChallenge>.Fail(issued.Message);

            return ApiResponse<PlatformLoginChallenge>.Ok(new PlatformLoginChallenge
            {
                MaskedEmail = PlatformAuthRules.MaskEmail(principal.Email),
                Issued = issued.Data
            }, "Signed in on a trusted browser.");
        }

        public async Task<ApiResponse<PlatformLoginChallenge>> GoogleLogin(PlatformGoogleRequest req, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<PlatformLoginChallenge>.Fail(NotConfigured);

            var clientId = await _googleSettings.PlatformClientId();
            if (clientId.Length == 0)
                return ApiResponse<PlatformLoginChallenge>.Fail("Google sign-in is not switched on for the platform console.");

            var who = await _google.Validate(req?.Credential ?? "", clientId);
            if (who == null)
                return ApiResponse<PlatformLoginChallenge>.Fail("Google sign-in failed. Try again, or use your e-mail and password.");

            var dt = await GetDataTableAsync("sp_PlatformUser_FindForGoogle", new[]
            {
                SqlParameterHelper.Input("@GoogleSubject", who.Subject),
                SqlParameterHelper.Input("@Email", who.Email)
            });
            var row = dt.Rows.Count > 0 ? dt.Rows[0] : null;
            if (row == null || !Convert.ToBoolean(row["IsActive"]))
                return ApiResponse<PlatformLoginChallenge>.Fail(GoogleNotAllowed);

            var userId = Convert.ToInt32(row["PlatformUserId"]);
            var lockedSeconds = Convert.ToInt32(row["LockedSeconds"]);
            if (lockedSeconds > 0)
                return ApiResponse<PlatformLoginChallenge>.Fail(
                    $"Too many failed attempts. Try again in {Math.Max(1, (int)Math.Ceiling(lockedSeconds / 60.0))} minute(s).");

            // the first time: this Google account becomes the person's (never taken from another platform user)
            if (row["GoogleSubject"] == DBNull.Value)
            {
                var linked = await GetDataTableAsync("sp_PlatformUser_LinkGoogle", new[]
                {
                    SqlParameterHelper.Input("@PlatformUserId", userId),
                    SqlParameterHelper.Input("@GoogleSubject", who.Subject)
                });
                if (linked.Rows.Count == 0 || Convert.ToInt32(linked.Rows[0]["Linked"]) != 1)
                    return ApiResponse<PlatformLoginChallenge>.Fail(GoogleNotAllowed);
            }

            // Google replaces the password only: the code still goes to the platform user's own e-mail
            // (unless this browser is trusted)
            return await TrustedSignIn(userId, caller) ?? await SendLoginCode(userId, row["Email"].ToString()!, row["FullName"].ToString()!, caller);
        }

        /// <summary>The second step of every sign-in: a code e-mailed to the platform user, and its challenge.</summary>
        private async Task<ApiResponse<PlatformLoginChallenge>> SendLoginCode(int userId, string to, string fullName, PlatformCaller caller)
        {
            var challenge = PlatformAuthRules.NewToken();
            var code = PlatformAuthRules.NewCode();
            var created = await CreateOtp(userId, "Login", PlatformAuthRules.Hash(challenge), code, caller);
            if (created != null)
                return ApiResponse<PlatformLoginChallenge>.Fail(created);

            var sent = await SendCode(to, fullName, code, "sign in to the Encryptz platform console");
            if (sent != null)
                return ApiResponse<PlatformLoginChallenge>.Fail(sent);

            return ApiResponse<PlatformLoginChallenge>.Ok(new PlatformLoginChallenge
            {
                Challenge = challenge,
                MaskedEmail = PlatformAuthRules.MaskEmail(to),
                ValidMinutes = O.OtpMinutes
            }, "A code was sent to " + PlatformAuthRules.MaskEmail(to));
        }

        public async Task<ApiResponse<PlatformIssuedSession>> Verify(PlatformVerifyRequest req, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<PlatformIssuedSession>.Fail(NotConfigured);

            var code = (req?.Code ?? "").Trim();
            if (!PlatformAuthRules.IsTokenShape(req?.Challenge) || !PlatformAuthRules.IsCodeShape(code))
                return ApiResponse<PlatformIssuedSession>.Fail("Enter the 6-digit code from the e-mail.");

            var checkedCode = await CheckOtp("Login", PlatformAuthRules.Hash(req!.Challenge), null, code);
            if (checkedCode.Error != null)
                return ApiResponse<PlatformIssuedSession>.Fail(checkedCode.Error);

            var principal = await GetPrincipal(checkedCode.PlatformUserId);
            if (principal == null || !principal.IsActive)
                return ApiResponse<PlatformIssuedSession>.Fail("This account is not active.");

            var issued = await StartSession(principal, caller);
            if (!issued.Success || issued.Data == null || !req.TrustBrowser)
                return issued;

            // "Trust this browser": only while the setting is on; a failure here never blocks the sign-in
            var days = await TrustBrowserDays();
            if (days > 0)
            {
                var trust = PlatformAuthRules.NewToken();
                var created = await GetDataTableAsync("sp_PlatformTrustedBrowser_Create", new[]
                {
                    SqlParameterHelper.Input("@PlatformUserId", principal.PlatformUserId),
                    SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(trust)),
                    SqlParameterHelper.Input("@Days", days),
                    SqlParameterHelper.Input("@Ip", Ip(caller)),
                    SqlParameterHelper.Input("@UserAgent", Trim(caller?.UserAgent, 300))
                });
                if (Succeeded(created))
                {
                    issued.Data.TrustToken = trust;
                    issued.Data.TrustExpiresUtc = DateTime.UtcNow.AddDays(days);
                }
            }
            return issued;
        }

        /// <summary>A new session (refresh token in the database) for a signed-in platform user.</summary>
        private async Task<ApiResponse<PlatformIssuedSession>> StartSession(PlatformPrincipal principal, PlatformCaller? caller)
        {
            var refresh = PlatformAuthRules.NewToken();
            var dt = await GetDataTableAsync("sp_PlatformSession_Create", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", principal.PlatformUserId),
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(refresh)),
                SqlParameterHelper.Input("@IdleMinutes", O.SessionIdleMinutes),
                SqlParameterHelper.Input("@AbsoluteHours", O.SessionAbsoluteHours),
                SqlParameterHelper.Input("@Ip", Ip(caller)),
                SqlParameterHelper.Input("@UserAgent", Trim(caller?.UserAgent, 300))
            });
            if (!Succeeded(dt))
                return ApiResponse<PlatformIssuedSession>.Fail(Message(dt, "Could not sign in."));

            return ApiResponse<PlatformIssuedSession>.Ok(Issue(principal, refresh, O.SessionIdleMinutes), "Signed in.");
        }

        public async Task<ApiResponse<PlatformIssuedSession>> Refresh(string? refreshToken, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<PlatformIssuedSession>.Fail(NotConfigured);
            if (!PlatformAuthRules.IsTokenShape(refreshToken))
                return ApiResponse<PlatformIssuedSession>.Fail("Sign in again.");

            var next = PlatformAuthRules.NewToken();
            var dt = await GetDataTableAsync("sp_PlatformSession_Rotate", new[]
            {
                SqlParameterHelper.Input("@OldTokenHash", PlatformAuthRules.Hash(refreshToken!)),
                SqlParameterHelper.Input("@NewTokenHash", PlatformAuthRules.Hash(next)),
                SqlParameterHelper.Input("@IdleMinutes", O.SessionIdleMinutes),
                SqlParameterHelper.Input("@Ip", Ip(caller)),
                SqlParameterHelper.Input("@UserAgent", Trim(caller?.UserAgent, 300))
            });
            if (!Succeeded(dt))
                return ApiResponse<PlatformIssuedSession>.Fail(Message(dt, "Sign in again."));

            var principal = await GetPrincipal(Convert.ToInt32(dt.Rows[0]["PlatformUserId"]));
            if (principal == null || !principal.IsActive)
                return ApiResponse<PlatformIssuedSession>.Fail("Sign in again.");

            return ApiResponse<PlatformIssuedSession>.Ok(Issue(principal, next, O.SessionIdleMinutes), "Refreshed.");
        }

        public async Task Logout(string? refreshToken, PlatformCaller caller)
        {
            if (!PlatformAuthRules.IsTokenShape(refreshToken))
                return;
            await ExecuteAsync("sp_PlatformSession_Revoke", new[]
            {
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(refreshToken!)),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
        }

        // ── Links and passwords ─────────────────────────────────────────────

        public async Task<ApiResponse<string>> ForgotPassword(PlatformForgotRequest req, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<string>.Fail(NotConfigured);

            var email = PlatformAuthRules.NormalizeEmail(req?.Email);
            if (email.Length is 0 or > 256 || !email.Contains('@'))
                return ApiResponse<string>.Fail("Enter your e-mail.");

            // The answer is the same whether or not the e-mail is known.
            await SendLink(email, null, "Reset", O.ResetMinutes, createdBy: null, caller);
            return ApiResponse<string>.Ok(null, ForgotAnswer);
        }

        public async Task<ApiResponse<string>> SendInvite(int platformUserId, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<string>.Fail(NotConfigured);

            var error = await SendLink(null, platformUserId, "Invite", O.InviteHours * 60, caller.PlatformUserId, caller);
            return error == null
                ? ApiResponse<string>.Ok(null, "Invitation sent.")
                : ApiResponse<string>.Fail(error);
        }

        public async Task<ApiResponse<string>> SetPassword(PlatformSetPasswordRequest req, PlatformCaller caller)
        {
            if (!IsConfigured)
                return ApiResponse<string>.Fail(NotConfigured);
            if (!PlatformAuthRules.IsTokenShape(req?.Token))
                return ApiResponse<string>.Fail("This link is not valid. Ask for a new one.");

            var problem = PlatformAuthRules.CheckPassword(req!.NewPassword, null);
            if (problem != null)
                return ApiResponse<string>.Fail(problem);

            var dt = await GetDataTableAsync("sp_PlatformPassword_UseToken", new[]
            {
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(req.Token)),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(req.NewPassword, 12)),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
            return Succeeded(dt)
                ? ApiResponse<string>.Ok(null, Message(dt, "Password set."))
                : ApiResponse<string>.Fail(Message(dt, "This link has expired. Ask for a new one."));
        }

        public async Task<ApiResponse<string>> ChangePassword(PlatformChangePasswordRequest req, PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_PlatformPassword_GetHash", new[] { SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId) });
            var hash = dt.Rows.Count > 0 ? dt.Rows[0]["PasswordHash"] as string : null;

            if (string.IsNullOrEmpty(hash) || !BCrypt.Net.BCrypt.Verify(req?.CurrentPassword ?? "", hash))
                return ApiResponse<string>.Fail("The current password is wrong.");
            if (req!.NewPassword == req.CurrentPassword)
                return ApiResponse<string>.Fail("Choose a password different from the current one.");

            var me = await GetPrincipal(caller.PlatformUserId);
            var problem = PlatformAuthRules.CheckPassword(req.NewPassword, me?.Email);
            if (problem != null)
                return ApiResponse<string>.Fail(problem);

            var result = await GetDataTableAsync("sp_PlatformPassword_Change", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(req.NewPassword, 12)),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
            return Succeeded(result)
                ? ApiResponse<string>.Ok(null, Message(result, "Password changed."))
                : ApiResponse<string>.Fail(Message(result, "Could not change the password."));
        }

        // ── Step-up (the code again, before a sensitive action) ─────────────

        public async Task<ApiResponse<string>> SendStepUp(PlatformCaller caller)
        {
            var me = await GetPrincipal(caller.PlatformUserId);
            if (me == null || !me.IsActive)
                return ApiResponse<string>.Fail("This account is not active.");

            var code = PlatformAuthRules.NewCode();
            var created = await CreateOtp(me.PlatformUserId, "StepUp", null, code, caller);
            if (created != null)
                return ApiResponse<string>.Fail(created);

            var sent = await SendCode(me.Email, me.FullName, code, "confirm a sensitive action in the Encryptz platform console");
            return sent == null
                ? ApiResponse<string>.Ok(PlatformAuthRules.MaskEmail(me.Email), "A code was sent to " + PlatformAuthRules.MaskEmail(me.Email))
                : ApiResponse<string>.Fail(sent);
        }

        public async Task<ApiResponse<PlatformStepUpResult>> VerifyStepUp(PlatformStepUpRequest req, PlatformCaller caller)
        {
            var code = (req?.Code ?? "").Trim();
            if (!PlatformAuthRules.IsCodeShape(code))
                return ApiResponse<PlatformStepUpResult>.Fail("Enter the 6-digit code from the e-mail.");

            var checkedCode = await CheckOtp("StepUp", null, caller.PlatformUserId, code);
            if (checkedCode.Error != null)
                return ApiResponse<PlatformStepUpResult>.Fail(checkedCode.Error);

            var me = await GetPrincipal(caller.PlatformUserId);
            if (me == null || !me.IsActive)
                return ApiResponse<PlatformStepUpResult>.Fail("This account is not active.");

            await ExecuteAsync("sp_PlatformAudit_Write", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", me.PlatformUserId),
                SqlParameterHelper.Input("@Action", "auth.stepup"),
                SqlParameterHelper.Input("@EntityType", "PlatformUser"),
                SqlParameterHelper.Input("@EntityId", me.PlatformUserId.ToString()),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });

            return ApiResponse<PlatformStepUpResult>.Ok(new PlatformStepUpResult
            {
                StepUpToken = _tokens.CreateStepUpToken(me),
                ValidMinutes = O.StepUpMinutes
            }, "Confirmed.");
        }

        // ── Trusted browsers (MainDB 65) ────────────────────────────────────

        public async Task<ApiResponse<List<PlatformTrustedBrowser>>> TrustedBrowsers(PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_PlatformTrustedBrowser_List", new[] { SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId) });
            var mine = PlatformAuthRules.IsTokenShape(caller.TrustToken) ? PlatformAuthRules.Hash(caller.TrustToken!) : null;
            var list = dt.Rows.Cast<DataRow>().Select(r => new PlatformTrustedBrowser
            {
                Id = Convert.ToInt64(r["PlatformTrustedBrowserId"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"]),
                ExpiresAt = Convert.ToDateTime(r["ExpiresAt"]),
                LastUsedAt = r["LastUsedAt"] == DBNull.Value ? null : Convert.ToDateTime(r["LastUsedAt"]),
                UserAgent = r["UserAgent"] as string ?? "",
                IsThisBrowser = mine != null && string.Equals(r["TokenHash"]?.ToString(), mine, StringComparison.OrdinalIgnoreCase)
            }).ToList();
            return ApiResponse<List<PlatformTrustedBrowser>>.Ok(list);
        }

        public async Task<ApiResponse<string>> ForgetTrustedBrowser(long? id, PlatformCaller caller)
        {
            if (id is <= 0)
                return ApiResponse<string>.Fail("Choose a browser.");
            var dt = await GetDataTableAsync("sp_PlatformTrustedBrowser_Forget", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@PlatformTrustedBrowserId", id),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
            return Succeeded(dt)
                ? ApiResponse<string>.Ok(null, Message(dt, "Forgotten."))
                : ApiResponse<string>.Fail(Message(dt, "Could not forget the browser."));
        }

        // ── Principal ───────────────────────────────────────────────────────

        public async Task<PlatformPrincipal?> GetPrincipal(int platformUserId)
        {
            if (platformUserId <= 0)
                return null;

            var ds = await GetDataSetAsync("sp_PlatformUser_GetPrincipal", new[] { SqlParameterHelper.Input("@PlatformUserId", platformUserId) });
            if (ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
                return null;

            var r = ds.Tables[0].Rows[0];
            var permissions = ds.Tables.Count > 1
                ? ds.Tables[1].Rows.Cast<DataRow>().Select(x => x["PermissionKey"].ToString()!).ToHashSet(StringComparer.Ordinal)
                : new HashSet<string>(StringComparer.Ordinal);

            return new PlatformPrincipal
            {
                PlatformUserId = Convert.ToInt32(r["PlatformUserId"]),
                FullName = r["FullName"].ToString() ?? "",
                Email = r["Email"].ToString() ?? "",
                MobileNumber = r["MobileNumber"] as string ?? "",
                IsAdmin = Convert.ToBoolean(r["IsAdmin"]),
                IsActive = Convert.ToBoolean(r["IsActive"]),
                SecurityStamp = r["SecurityStamp"].ToString() ?? "",
                Permissions = permissions
            };
        }

        public static PlatformMe ToMe(PlatformPrincipal p) => new()
        {
            PlatformUserId = p.PlatformUserId,
            FullName = p.FullName,
            Email = p.Email,
            MobileNumber = p.MobileNumber,
            IsAdmin = p.IsAdmin,
            Permissions = p.Permissions.OrderBy(x => x, StringComparer.Ordinal).ToList()
        };

        // ── Helpers ─────────────────────────────────────────────────────────

        private PlatformIssuedSession Issue(PlatformPrincipal principal, string refresh, int idleMinutes) => new()
        {
            Session = new PlatformSession
            {
                AccessToken = _tokens.CreateAccessToken(principal),
                ExpiresInSeconds = O.AccessMinutes * 60,
                Me = ToMe(principal)
            },
            RefreshToken = refresh,
            // the cookie lives as long as the absolute limit; the database decides the idle limit
            RefreshExpiresUtc = DateTime.UtcNow.AddHours(O.SessionAbsoluteHours)
        };

        /// <summary>Null when created, else the reason.</summary>
        private async Task<string?> CreateOtp(int userId, string purpose, string? challengeHash, string code, PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_PlatformOtp_Create", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", userId),
                SqlParameterHelper.Input("@Purpose", purpose),
                SqlParameterHelper.Input("@ChallengeHash", challengeHash),
                SqlParameterHelper.Input("@CodeHash", BCrypt.Net.BCrypt.HashPassword(code, 10)),
                SqlParameterHelper.Input("@ValidMinutes", O.OtpMinutes),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
            return Succeeded(dt) ? null : Message(dt, "Could not create the code.");
        }

        private async Task<(int PlatformUserId, string? Error)> CheckOtp(string purpose, string? challengeHash, int? userId, string code)
        {
            var live = await GetDataTableAsync("sp_PlatformOtp_GetLive", new[]
            {
                SqlParameterHelper.Input("@Purpose", purpose),
                SqlParameterHelper.Input("@ChallengeHash", challengeHash),
                SqlParameterHelper.Input("@PlatformUserId", userId)
            });
            if (live.Rows.Count == 0)
                return (0, "The code has expired. Ask for a new one.");

            var otpId = Convert.ToInt64(live.Rows[0]["PlatformOtpId"]);
            var hash = live.Rows[0]["CodeHash"]?.ToString() ?? "";
            var matched = hash.Length > 0 && BCrypt.Net.BCrypt.Verify(code, hash);

            var result = await GetDataTableAsync("sp_PlatformOtp_Verify", new[]
            {
                SqlParameterHelper.Input("@PlatformOtpId", otpId),
                SqlParameterHelper.Input("@Matched", matched)
            });

            if (matched && Succeeded(result))
                return (Convert.ToInt32(live.Rows[0]["PlatformUserId"]), null);

            var left = result.Rows.Count > 0 ? Convert.ToInt32(result.Rows[0]["AttemptsLeft"]) : 0;
            return (0, left > 0 ? $"Wrong code. {left} attempt(s) left." : "Too many wrong attempts. Ask for a new code.");
        }

        /// <summary>Null when sent (or when there is nothing to say, for a reset), else the reason.</summary>
        private async Task<string?> SendLink(string? email, int? userId, string purpose, int validMinutes, int? createdBy, PlatformCaller caller)
        {
            var token = PlatformAuthRules.NewToken();
            var dt = await GetDataTableAsync("sp_PlatformPassword_CreateToken", new[]
            {
                SqlParameterHelper.Input("@Email", email),
                SqlParameterHelper.Input("@PlatformUserId", userId),
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@Purpose", purpose),
                SqlParameterHelper.Input("@ValidMinutes", validMinutes),
                SqlParameterHelper.Input("@CreatedBy", createdBy),
                SqlParameterHelper.Input("@Ip", Ip(caller))
            });
            if (!Succeeded(dt))
                return purpose == "Invite" ? Message(dt, "This platform user is not active.") : null;

            var to = dt.Rows[0]["Email"].ToString()!;
            var name = WebUtility.HtmlEncode(dt.Rows[0]["FullName"].ToString());
            var link = await PublicUrl() + "/platform/set-password?token=" + Uri.EscapeDataString(token);
            var linkHtml = WebUtility.HtmlEncode(link);

            var (subject, intro, validity) = purpose == "Invite"
                ? ("You are invited to the Encryptz platform console",
                   "You have been given an account on the Encryptz platform console. Set your password to start.",
                   $"{validMinutes / 60} hours")
                : ("Reset your Encryptz platform password",
                   "A password reset was asked for your platform account. If it was not you, ignore this e-mail.",
                   $"{validMinutes} minutes");

            var body = $@"
                <p>Hello {name},</p>
                <p>{intro}</p>
                <p><a href='{linkHtml}' style='display:inline-block;padding:10px 18px;background:#1f2937;color:#ffffff;border-radius:6px;text-decoration:none;'>Set password</a></p>
                <p>The link works once and is valid for {validity}.</p>
                <p>Regards,<br/>Encryptz</p>";

            try
            {
                await _email.SendEmailAsync(to, subject, body);
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Platform {Purpose} link could not be e-mailed", purpose);
                return purpose == "Invite" ? "The invitation could not be e-mailed. Check the mail settings." : null;
            }
        }

        private async Task<string?> SendCode(string to, string fullName, string code, string what)
        {
            var body = $@"
                <p>Hello {WebUtility.HtmlEncode(fullName)},</p>
                <p>Use this code to {what}:</p>
                <div style='font-size:28px;font-weight:bold;letter-spacing:6px;padding:10px 16px;background:#f1f5f9;border-radius:6px;display:inline-block;'>{code}</div>
                <p>It is valid for {O.OtpMinutes} minutes. Never share it. If you did not ask for it, change your password.</p>
                <p>Regards,<br/>Encryptz</p>";
            try
            {
                await _email.SendEmailAsync(to, "Your Encryptz platform code", body);
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Platform code could not be e-mailed");
                return "The code could not be e-mailed. Try again in a minute.";
            }
        }

        private async Task<string> PublicUrl()
        {
            var settings = await _settings.ReadAll();
            // same fallback as the account e-mails (AccountEmailOtpService)
            return settings.TryGetValue("PublicUrl", out var url) && Uri.TryCreate(url, UriKind.Absolute, out var parsed)
                ? parsed.ToString().TrimEnd('/')
                : "https://serviceapp.encryptz.in";
        }

        private static bool Succeeded(DataTable dt) => dt.Rows.Count > 0 && Convert.ToInt32(dt.Rows[0]["Success"]) == 1;
        private static string Message(DataTable dt, string fallback)
            => dt.Rows.Count > 0 && dt.Columns.Contains("Message") && dt.Rows[0]["Message"] is string m && m.Length > 0 ? m : fallback;
        private static string? Ip(PlatformCaller? caller) => Trim(caller?.Ip, 45);
        private static string? Trim(string? s, int max) => string.IsNullOrEmpty(s) ? null : s.Length <= max ? s : s[..max];
    }
}
