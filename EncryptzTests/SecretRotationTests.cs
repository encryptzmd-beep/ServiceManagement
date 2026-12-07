using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using EncryptzBL.Common.Security;
using EncryptzBL.Common.Tenant;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Secrets out of git and key rotation without signing anybody out or losing a stored password
    /// (SaaS plan, Phase 1).
    /// </summary>
    public class SecretRotationTests
    {
        private const string OldJwt = "old-company-token-key-0123456789-abcdefghij";
        private const string NewJwt = "new-company-token-key-0123456789-abcdefghij";
        private const string OldTenant = "old-tenant-secret-passphrase";
        private const string NewTenant = "new-tenant-secret-passphrase";

        private static IConfiguration Config(params (string Key, string? Value)[] values)
            => new ConfigurationBuilder()
                .AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value)))
                .Build();

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        // ── company tokens ───────────────────────────────────────────────

        private static string Token(string key) => new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: "EncryptzAPI", audience: "EncryptzAPIUsers",
            claims: new[] { new Claim(ClaimTypes.NameIdentifier, "7") },
            expires: DateTime.UtcNow.AddHours(1),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256)));

        private static bool Valid(string token, IConfiguration config)
        {
            try
            {
                new JwtSecurityTokenHandler().ValidateToken(token, new TokenValidationParameters
                {
                    ValidIssuer = "EncryptzAPI",
                    ValidAudience = "EncryptzAPIUsers",
                    IssuerSigningKeys = TenantJwtKeys.ValidationKeys(config)
                }, out _);
                return true;
            }
            catch (SecurityTokenException) { return false; }
        }

        [Fact]
        public void A_token_signed_with_the_previous_key_is_still_accepted_during_a_rotation()
        {
            var rotating = Config(("Jwt:Key", NewJwt), ("Jwt:PreviousKeys:0", OldJwt));

            Assert.True(Valid(Token(OldJwt), rotating));                  // nobody signed out
            Assert.True(Valid(Token(NewJwt), rotating));
            Assert.False(Valid(Token(OldJwt), Config(("Jwt:Key", NewJwt))));   // after "finish"
            Assert.False(Valid(Token("some-other-key-0123456789-abcdefghijkl"), rotating));
        }

        [Fact]
        public void New_tokens_are_signed_with_the_current_key()
        {
            var config = Config(("Jwt:Key", NewJwt), ("Jwt:PreviousKeys:0", OldJwt));
            var key = TenantJwtKeys.SigningKey(config);
            Assert.Equal(Encoding.UTF8.GetBytes(NewJwt), key.Key);
        }

        [Fact]
        public void Previous_keys_may_be_one_text_separated_by_semicolons()
        {
            var keys = ConfigList.Read(Config(("Jwt:PreviousKeys", " a ; b;;a ")), "Jwt:PreviousKeys");
            Assert.Equal(new[] { "a", "b" }, keys);
            Assert.Empty(ConfigList.Read(Config(), "Jwt:PreviousKeys"));
        }

        [Fact]
        public void A_missing_key_stops_with_a_message_that_says_where_to_set_it()
        {
            var ex = Assert.Throws<InvalidOperationException>(() => TenantJwtKeys.ValidationKeys(Config(("Jwt:Key", " "))));
            Assert.Contains("user-secrets", ex.Message);
            Assert.Contains("Jwt__Key", ex.Message);
        }

        [Fact]
        public void The_customer_token_has_no_built_in_fallback_key()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Customer", "Modules", "CustomerService.cs"));
            Assert.DoesNotContain("your-secret-key-here", source);
        }

        [Fact]
        public void Every_company_token_signer_uses_the_key_ring()
        {
            foreach (var file in new[] { "AuthService.cs", "PlatformUnlockService.cs" })
            {
                var source = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "User", "Modules", file));
                Assert.DoesNotContain("_config[\"Jwt:Key\"]", source);
            }
            var program = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Program.cs"));
            Assert.Contains("IssuerSigningKeys = tenantSigningKeys", program);
        }

        // ── stored passwords ─────────────────────────────────────────────

        private static AesTenantSecretProtector Protector(string key, string? previous = null, string? format = null)
            => new(Config(("Tenant:SecretKey", key), ("Tenant:PreviousSecretKeys:0", previous), ("Tenant:SecretFormat", format)));

        [Fact]
        public void With_one_key_the_old_format_is_written_and_read_exactly_as_before()
        {
            var p = Protector(OldTenant);
            var stored = p.Protect("Sa@12345");

            Assert.DoesNotContain(":", stored);                 // v1: what the previous API build reads
            Assert.Equal("Sa@12345", p.Unprotect(stored));
            Assert.True(p.IsCurrent(stored));
            Assert.Equal("", p.Protect(""));
            Assert.Equal("", p.Unprotect(""));
        }

        [Fact]
        public void During_a_rotation_old_values_are_read_and_new_values_name_the_new_key()
        {
            var before = Protector(OldTenant).Protect("Sa@12345");
            var rotating = Protector(NewTenant, OldTenant);

            Assert.Equal("Sa@12345", rotating.Unprotect(before));
            Assert.False(rotating.IsCurrent(before));

            var after = rotating.Protect("Sa@12345");
            Assert.StartsWith("v2:", after);
            Assert.True(rotating.IsCurrent(after));

            // once the previous key is removed, the rewritten value still reads
            var finished = Protector(NewTenant, format: "v2");
            Assert.Equal("Sa@12345", finished.Unprotect(after));
            Assert.Throws<System.Security.Cryptography.CryptographicException>(() => finished.Unprotect(Protector("another-key", format: "v2").Protect("x")));
        }

        [Fact]
        public void A_v2_value_made_with_the_current_key_is_left_alone()
        {
            var p = Protector(NewTenant, OldTenant);
            Assert.True(p.IsCurrent(p.Protect("pw")));
            Assert.False(p.IsCurrent(Protector(OldTenant, format: "v2").Protect("pw")));
        }

        private sealed class FakeStore : ITenantSecretStore
        {
            public List<StoredSecret> Rows = new();
            public bool RefuseNext;

            public Task<IReadOnlyList<StoredSecret>> ListAsync() => Task.FromResult<IReadOnlyList<StoredSecret>>(Rows.ToList());

            public Task<bool> ReplaceAsync(StoredSecret secret, string newValue)
            {
                if (RefuseNext) { RefuseNext = false; return Task.FromResult(false); }
                var i = Rows.FindIndex(r => r.Source == secret.Source && r.RowKey == secret.RowKey && r.Value == secret.Value);
                if (i < 0) return Task.FromResult(false);
                Rows[i] = secret with { Value = newValue };
                return Task.FromResult(true);
            }
        }

        [Fact]
        public async Task The_rotation_rewrites_every_password_once_and_keeps_the_password()
        {
            var old = Protector(OldTenant);
            var store = new FakeStore
            {
                Rows =
                {
                    new("Company", "1", old.Protect("db-one")),
                    new("DbServer", "2", old.Protect("server-two")),
                    new("PlatformSetting", "SmtpPassword", old.Protect("mail-pw")),
                    new("Company", "3", "not-base64-at-all!")
                }
            };
            var rotating = Protector(NewTenant, OldTenant);

            var first = await TenantSecretRotator.RunAsync(store, rotating, NullLogger.Instance);
            Assert.Equal(3, first.Rewritten);
            Assert.Equal(1, first.Unreadable);
            Assert.False(first.Complete);
            Assert.Equal("not-base64-at-all!", store.Rows[3].Value);   // left as it was

            var finished = Protector(NewTenant, format: "v2");
            Assert.Equal("db-one", finished.Unprotect(store.Rows[0].Value));
            Assert.Equal("server-two", finished.Unprotect(store.Rows[1].Value));
            Assert.Equal("mail-pw", finished.Unprotect(store.Rows[2].Value));

            var second = await TenantSecretRotator.RunAsync(store, rotating, NullLogger.Instance);
            Assert.Equal(0, second.Rewritten);                        // re-run changes nothing
            Assert.Equal(3, second.AlreadyCurrent);
        }

        [Fact]
        public async Task A_password_saved_at_the_same_moment_is_not_overwritten()
        {
            var store = new FakeStore { Rows = { new("Company", "1", Protector(OldTenant).Protect("db-one")) }, RefuseNext = true };
            var result = await TenantSecretRotator.RunAsync(store, Protector(NewTenant, OldTenant), NullLogger.Instance);
            Assert.Equal(1, result.ChangedMeanwhile);
            Assert.False(result.Complete);
        }

        [Fact]
        public void The_rotation_worker_is_idle_without_a_previous_key()
        {
            Assert.False(TenantSecretRotator.IsRotating(Config(("Tenant:SecretKey", NewTenant))));
            Assert.True(TenantSecretRotator.IsRotating(Config(("Tenant:SecretKey", NewTenant), ("Tenant:PreviousSecretKeys", OldTenant))));
        }

        // ── settings out of git ──────────────────────────────────────────

        [Fact]
        public void The_settings_file_is_ignored_by_git_and_the_example_holds_no_secret()
        {
            var root = Root();
            var ignore = File.ReadAllLines(Path.Combine(root, ".gitignore")).Select(l => l.Trim()).ToList();
            Assert.Contains("EncryptzAPI/appsettings.json", ignore);

            using var example = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "EncryptzAPI", "appsettings.Example.json")));
            string? Get(params string[] path)
            {
                var e = example.RootElement;
                foreach (var p in path) e = e.GetProperty(p);
                return e.GetString();
            }
            foreach (var value in new[]
                     {
                         Get("ConnectionStrings", "MainConnection"), Get("ConnectionStrings", "PersonalConnection"),
                         Get("Tenant", "SecretKey"), Get("Jwt", "Key"), Get("PlatformJwt", "Key")
                     })
                Assert.StartsWith("<secret>", value);
        }

        [Fact]
        public void The_secret_rotation_script_adds_only_procedures()
        {
            var sql = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "45_Tenant_Secret_Rotation.sql"));
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_TenantSecrets_List", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_TenantSecrets_Replace", sql);
            Assert.DoesNotContain("ALTER TABLE", sql);
            Assert.DoesNotContain("DROP ", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            // only where the row still holds the old value
            Assert.Contains("AND DbPasswordEnc = @OldValue", sql);
            Assert.Contains("AND AdminPasswordEnc = @OldValue", sql);
            Assert.Contains("AND SettingValue = @OldValue", sql);
        }
    }
}
