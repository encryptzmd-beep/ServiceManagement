using System.IdentityModel.Tokens.Jwt;
using System.Reflection;
using System.Security.Claims;
using System.Text;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Phase 1 of the SaaS platform: the platform console login (MainDB script 42).</summary>
    public class PlatformConsoleTests
    {
        private const string TenantKey = "tenant-key-0123456789-0123456789-0123456789";
        private const string PlatformKey = "platform-key-abcdefghij-abcdefghij-abcdefghij";

        private static IConfiguration Config(string? platformKey = PlatformKey) => new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:Key"] = TenantKey,
                ["Jwt:Issuer"] = "EncryptzAPI",
                ["Jwt:Audience"] = "EncryptzAPIUsers",
                ["PlatformJwt:Key"] = platformKey
            }).Build();

        private static PlatformPrincipal Anita(string stamp = "11111111-1111-1111-1111-111111111111") => new()
        {
            PlatformUserId = 7,
            FullName = "Anita Menon",
            Email = "anita@example.com",
            IsAdmin = true,
            IsActive = true,
            SecurityStamp = stamp
        };

        // ── Script ──────────────────────────────────────────────────────────

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", "42_Platform_Users.sql")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", "42_Platform_Users.sql"));
        }

        private static string Procedure(string name)
        {
            var s = Script();
            var body = s.Substring(s.IndexOf($"PROCEDURE dbo.{name}", StringComparison.Ordinal));
            return body.Substring(0, body.IndexOf("\nGO", StringComparison.Ordinal));
        }

        [Fact]
        public void The_script_guards_the_database_is_rerunnable_and_drops_nothing()
        {
            var s = Script();
            Assert.Contains("OBJECT_ID('dbo.Users') IS NULL", s);
            foreach (var table in new[] { "PlatformUsers", "PlatformPermissions", "PlatformUserPermissions", "PlatformOtps",
                                          "PlatformSessions", "PlatformPasswordTokens", "PlatformAuditLog" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", s);
            Assert.DoesNotContain("DROP TABLE", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DROP COLUMN", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("\nUSE ", s, StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void The_script_leaves_the_current_platform_admin_alone()
        {
            var s = Script();
            Assert.DoesNotContain("ALTER TABLE dbo.Users", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.Users", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("sp_Platform_GetOtp", s);
        }

        [Theory]
        [InlineData("sp_PlatformAudit_Write")]
        [InlineData("sp_PlatformAudit_List")]
        [InlineData("sp_PlatformUser_Bootstrap")]
        [InlineData("sp_PlatformUser_GetForLogin")]
        [InlineData("sp_PlatformUser_LoginFailed")]
        [InlineData("sp_PlatformOtp_Create")]
        [InlineData("sp_PlatformOtp_GetLive")]
        [InlineData("sp_PlatformOtp_Verify")]
        [InlineData("sp_PlatformSession_Create")]
        [InlineData("sp_PlatformSession_Rotate")]
        [InlineData("sp_PlatformSession_Revoke")]
        [InlineData("sp_PlatformUser_GetPrincipal")]
        [InlineData("sp_PlatformPassword_CreateToken")]
        [InlineData("sp_PlatformPassword_UseToken")]
        [InlineData("sp_PlatformPassword_Change")]
        [InlineData("sp_PlatformPassword_GetHash")]
        [InlineData("sp_PlatformUser_List")]
        [InlineData("sp_PlatformUser_Save")]
        public void Each_procedure_is_create_or_alter(string sp)
            => Assert.Contains($"CREATE OR ALTER PROCEDURE dbo.{sp}", Script());

        [Fact]
        public void The_audit_log_is_append_only()
        {
            var s = Script();
            Assert.Contains("INSTEAD OF UPDATE, DELETE", s);
            Assert.Contains("THROW 50042", s);
        }

        [Fact]
        public void The_bootstrap_works_only_while_there_is_no_platform_user()
            => Assert.Contains("IF EXISTS (SELECT 1 FROM dbo.PlatformUsers WITH (UPDLOCK, HOLDLOCK))", Procedure("sp_PlatformUser_Bootstrap"));

        [Fact]
        public void A_reused_refresh_token_revokes_every_session_of_the_user()
        {
            var body = Procedure("sp_PlatformSession_Rotate");
            Assert.Contains("RevokeReason = N'TokenReuse'", body);
            Assert.Contains("WHERE PlatformUserId = @UserId AND RevokedAt IS NULL", body);
            Assert.Contains("@Absolute", body);   // the absolute limit is carried along the chain
        }

        [Fact]
        public void Saving_keeps_an_administrator_and_changes_the_stamp()
        {
            var body = Procedure("sp_PlatformUser_Save");
            Assert.Contains("At least one active administrator must remain.", body);
            Assert.Contains("You cannot take away your own administrator or active status.", body);
            Assert.Contains("SecurityStamp = CASE WHEN @StampChange = 1 THEN NEWID()", body);
            Assert.Contains("sp_PlatformAudit_Write", body);
        }

        [Theory]
        [InlineData("sp_PlatformPassword_UseToken")]
        [InlineData("sp_PlatformPassword_Change")]
        public void A_new_password_ends_every_session(string sp)
        {
            var body = Procedure(sp);
            Assert.Contains("SecurityStamp = NEWID()", body);
            Assert.Contains("UPDATE dbo.PlatformSessions SET RevokedAt = @Now", body);
        }

        [Fact]
        public void Tokens_and_codes_are_stored_as_hashes_only()
        {
            var s = Script();
            Assert.Contains("TokenHash          CHAR(64)", s);
            Assert.Contains("CodeHash       NVARCHAR(200)", s);
            Assert.DoesNotContain("RefreshToken ", s);
        }

        // ── Rules ───────────────────────────────────────────────────────────

        [Theory]
        [InlineData("short1", false)]
        [InlineData("onlyletterslong", false)]
        [InlineData("1234567890123", false)]
        [InlineData("Kerala2026Blue", true)]
        public void A_password_needs_ten_characters_letters_and_a_digit(string password, bool ok)
            => Assert.Equal(ok, PlatformAuthRules.CheckPassword(password, "someone@example.com") == null);

        [Fact]
        public void A_password_may_not_contain_the_email_name()
            => Assert.NotNull(PlatformAuthRules.CheckPassword("anitamenon2026", "anitamenon@example.com"));

        [Fact]
        public void A_code_has_six_digits()
        {
            for (var i = 0; i < 50; i++)
                Assert.True(PlatformAuthRules.IsCodeShape(PlatformAuthRules.NewCode()));
            Assert.False(PlatformAuthRules.IsCodeShape("12345"));
            Assert.False(PlatformAuthRules.IsCodeShape("12a456"));
            Assert.False(PlatformAuthRules.IsCodeShape("١٢٣٤٥٦"));   // non-ASCII digits
        }

        [Fact]
        public void A_token_is_random_url_safe_and_stored_as_64_hex()
        {
            var a = PlatformAuthRules.NewToken();
            var b = PlatformAuthRules.NewToken();
            Assert.NotEqual(a, b);
            Assert.True(PlatformAuthRules.IsTokenShape(a));
            Assert.Equal(64, PlatformAuthRules.Hash(a).Length);
            Assert.Equal(PlatformAuthRules.Hash(a), PlatformAuthRules.Hash(a));
            Assert.False(PlatformAuthRules.IsTokenShape("x' OR 1=1 --aaaaaaaaaaaaa"));
        }

        [Fact]
        public void An_email_is_masked()
            => Assert.Equal("an***a@example.com", PlatformAuthRules.MaskEmail("anitha@example.com"));

        [Fact]
        public void The_platform_login_stays_off_without_its_own_key()
        {
            Assert.False(new PlatformTokenService(Config(null)).IsConfigured);
            Assert.False(new PlatformTokenService(Config("too-short")).IsConfigured);
            Assert.False(new PlatformTokenService(Config(TenantKey)).IsConfigured);   // must differ from Jwt:Key
            Assert.True(new PlatformTokenService(Config()).IsConfigured);
        }

        [Fact]
        public void Options_out_of_range_fall_back_to_safe_defaults()
        {
            var o = PlatformAuthOptions.From(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["PlatformJwt:AccessMinutes"] = "100000",
                ["PlatformJwt:MaxFailures"] = "0"
            }).Build());
            Assert.Equal(15, o.AccessMinutes);
            Assert.Equal(5, o.MaxFailures);
        }

        // ── Token separation ────────────────────────────────────────────────

        private static TokenValidationParameters TenantValidation() => new()
        {
            ValidateIssuer = true,
            ValidIssuer = "EncryptzAPI",
            ValidateAudience = true,
            ValidAudience = "EncryptzAPIUsers",
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(TenantKey))
        };

        private static string TenantToken(string audience = "EncryptzAPIUsers") => new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: "EncryptzAPI",
            audience: audience,
            claims: new[] { new Claim(ClaimTypes.NameIdentifier, "7"), new Claim("PlatformAdmin", "true") },
            expires: DateTime.UtcNow.AddMinutes(30),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(TenantKey)), SecurityAlgorithms.HmacSha256)));

        private static bool Validates(string token, TokenValidationParameters p)
        {
            try { new JwtSecurityTokenHandler().ValidateToken(token, p, out _); return true; }
            catch (Exception) { return false; }
        }

        [Fact]
        public void A_platform_token_never_opens_a_company_endpoint()
        {
            var platform = new PlatformTokenService(Config());
            Assert.False(Validates(platform.CreateAccessToken(Anita()), TenantValidation()));
        }

        [Fact]
        public void A_company_token_never_opens_the_platform_console()
        {
            var platform = new PlatformTokenService(Config());
            Assert.True(Validates(TenantToken(), TenantValidation()));   // sanity: a real tenant token
            Assert.False(Validates(TenantToken(), platform.AccessValidation()));
        }

        [Fact]
        public void A_token_of_another_audience_is_no_company_login_any_more()
            => Assert.False(Validates(TenantToken("EncryptzPlatformAdmin"), TenantValidation()));   // the old unlock token

        [Fact]
        public void A_platform_access_token_validates_for_the_console()
        {
            var platform = new PlatformTokenService(Config());
            Assert.True(Validates(platform.CreateAccessToken(Anita()), platform.AccessValidation()));
        }

        [Fact]
        public void A_step_up_token_is_bound_to_the_user_and_the_stamp()
        {
            var platform = new PlatformTokenService(Config());
            var token = platform.CreateStepUpToken(Anita());

            Assert.True(platform.IsValidStepUp(token, 7, "11111111-1111-1111-1111-111111111111"));
            Assert.False(platform.IsValidStepUp(token, 8, "11111111-1111-1111-1111-111111111111"));
            Assert.False(platform.IsValidStepUp(token, 7, "22222222-2222-2222-2222-222222222222"));
            Assert.False(platform.IsValidStepUp(platform.CreateAccessToken(Anita()), 7, "11111111-1111-1111-1111-111111111111"));
            Assert.False(Validates(token, platform.AccessValidation()));   // a step-up token is no access token
        }

        [Fact]
        public void Without_a_key_no_platform_token_can_be_made_or_accepted()
        {
            var off = new PlatformTokenService(Config(null));
            Assert.Throws<InvalidOperationException>(() => off.CreateAccessToken(Anita()));
            var on = new PlatformTokenService(Config());
            Assert.False(off.IsValidStepUp(on.CreateStepUpToken(Anita()), 7, Anita().SecurityStamp));
            Assert.False(Validates(on.CreateAccessToken(Anita()), off.AccessValidation()));
        }

        [Fact]
        public void The_company_scheme_checks_issuer_and_audience_when_configured()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            var program = File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Program.cs"));

            Assert.Contains("ValidateIssuer = !string.IsNullOrWhiteSpace(jwtIssuer)", program);
            Assert.Contains("ValidateAudience = !string.IsNullOrWhiteSpace(jwtAudience)", program);
            Assert.Contains(".AddJwtBearer(PlatformAuthDefaults.Scheme", program);
            // the default scheme stays the company scheme
            Assert.Contains("AddAuthentication(JwtBearerDefaults.AuthenticationScheme)", program);
        }

        // ── Endpoints ───────────────────────────────────────────────────────

        private static readonly Type[] ConsoleControllers = { typeof(PlatformAuthController), typeof(PlatformUsersController) };

        [Fact]
        public void Every_console_controller_uses_only_the_platform_scheme()
        {
            foreach (var type in ConsoleControllers)
            {
                var auth = type.GetCustomAttributes<AuthorizeAttribute>().ToList();
                Assert.Single(auth);
                Assert.Equal(PlatformAuthDefaults.Scheme, auth[0].AuthenticationSchemes);
                Assert.NotNull(type.GetCustomAttribute<PlatformConsoleAttribute>());
                Assert.StartsWith("api/sa", type.GetCustomAttribute<RouteAttribute>()!.Template);
            }
        }

        [Fact]
        public void Every_api_sa_controller_is_a_console_controller()
        {
            var all = typeof(PlatformAuthController).Assembly.GetTypes()
                .Where(t => typeof(ControllerBase).IsAssignableFrom(t)
                         && (t.GetCustomAttribute<RouteAttribute>()?.Template ?? "").StartsWith("api/sa", StringComparison.OrdinalIgnoreCase));
            Assert.NotEmpty(all);
            foreach (var type in all)
            {
                Assert.NotNull(type.GetCustomAttribute<PlatformConsoleAttribute>());
                Assert.Equal(PlatformAuthDefaults.Scheme, type.GetCustomAttribute<AuthorizeAttribute>()?.AuthenticationSchemes);
            }
        }

        [Theory]
        [InlineData("Login")]
        [InlineData("Verify")]
        [InlineData("Refresh")]
        [InlineData("ForgotPassword")]
        [InlineData("SetPassword")]
        public void Sign_in_endpoints_are_open_and_rate_limited(string action)
        {
            var m = typeof(PlatformAuthController).GetMethod(action)!;
            Assert.NotNull(m.GetCustomAttribute<AllowAnonymousAttribute>());
            Assert.Equal(RateLimitPolicies.PlatformAuth, m.GetCustomAttribute<EnableRateLimitingAttribute>()!.PolicyName);
        }

        [Theory]
        [InlineData("Me")]
        [InlineData("ChangePassword")]
        [InlineData("SendStepUp")]
        [InlineData("VerifyStepUp")]
        public void Signed_in_endpoints_need_a_platform_token(string action)
            => Assert.Null(typeof(PlatformAuthController).GetMethod(action)!.GetCustomAttribute<AllowAnonymousAttribute>());

        [Theory]
        [InlineData("List", "platformusers.manage", false)]
        [InlineData("Save", "platformusers.manage", true)]
        [InlineData("ResendInvite", "platformusers.manage", false)]
        [InlineData("Audit", "audit.view", false)]
        public void User_endpoints_need_their_permission(string action, string permission, bool stepUp)
        {
            var m = typeof(PlatformUsersController).GetMethod(action)!;
            Assert.Equal(permission, m.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
            Assert.Equal(stepUp, m.GetCustomAttribute<PlatformStepUpAttribute>() != null);
            Assert.NotEmpty(m.GetCustomAttributes<HttpMethodAttribute>());
        }

        [Fact]
        public void Every_permission_used_by_an_endpoint_is_seeded()
        {
            var script = Script();
            var used = ConsoleControllers.SelectMany(t => t.GetMethods())
                .SelectMany(m => m.GetCustomAttributes<PlatformPermissionAttribute>())
                .Select(a => a.Permission).Distinct();
            foreach (var key in used)
                Assert.Contains($"(N'{key}',", script);
        }

        [Fact]
        public void The_filters_run_in_order_console_then_permission_then_step_up()
        {
            Assert.True(new PlatformConsoleAttribute().Order < new PlatformPermissionAttribute("x").Order);
            Assert.True(new PlatformPermissionAttribute("x").Order < new PlatformStepUpAttribute().Order);
        }

        [Fact]
        public void The_refresh_cookie_is_limited_to_the_auth_path()
            => Assert.Equal("/api/sa/auth", PlatformAuthDefaults.RefreshCookiePath);
    }
}
