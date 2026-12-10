using Xunit;

namespace EncryptzTests
{
    /// <summary>No duplicate accounts at registration (MainDB script 62): additive, mobile in any spelling, one at a time.</summary>
    public class RegistrationNoDuplicatesTests
    {
        private const string ScriptName = "62_Registration_No_Duplicates.sql";

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", ScriptName)).Replace("\r\n", "\n");
        }

        [Fact]
        public void The_script_changes_procedures_only_and_runs_after_61()
        {
            var s = Script();
            Assert.Contains("run 61_Google_Sign_In.sql before this script", s);
            Assert.Contains("SET NOEXEC ON;", s);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("ALTER TABLE", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("CREATE UNIQUE INDEX", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.Users", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DELETE ", s, StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void The_mobile_is_compared_in_every_spelling()
        {
            var s = Script();
            Assert.Contains("CREATE OR ALTER FUNCTION dbo.tvf_User_MobileTaken", s);
            // digits only, and an Indian number by its last ten digits with or without 91 / 0
            Assert.Contains("WHEN LEN(D) = 12 AND LEFT(D, 2) = N'91' THEN RIGHT(D, 10)", s);
            Assert.Contains("WHEN LEN(D) = 11 AND LEFT(D, 1) = N'0' THEN RIGHT(D, 10)", s);
            Assert.Contains("n.D = i.L OR n.D = N'91' + i.L OR n.D = N'0' + i.L", s);
            // the old as-typed comparison is gone from both registration procedures
            Assert.DoesNotContain("WHERE MobileNumber = @MobileNumber)", s);
        }

        [Theory]
        [InlineData("sp_User_SelfRegister\n")]
        [InlineData("sp_User_SelfRegisterGoogle\n")]
        public void Both_registrations_check_and_insert_under_one_lock(string procedure)
        {
            var s = Script();
            var start = s.IndexOf("CREATE OR ALTER PROCEDURE dbo." + procedure, StringComparison.Ordinal);
            Assert.True(start >= 0, procedure);
            var end = s.IndexOf("\nGO\n", start, StringComparison.Ordinal);
            var body = s.Substring(start, end - start);

            var tran = body.IndexOf("BEGIN TRANSACTION;", StringComparison.Ordinal);
            var applock = body.IndexOf("EXEC sys.sp_getapplock @Resource = N'dbo.Users.Registration', @LockMode = N'Exclusive'", StringComparison.Ordinal);
            var email = body.IndexOf("IF EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)", StringComparison.Ordinal);
            var mobile = body.IndexOf("dbo.tvf_User_MobileTaken(@MobileNumber)) = 1", StringComparison.Ordinal);
            var insert = body.IndexOf("INSERT INTO dbo.Users", StringComparison.Ordinal);

            Assert.True(tran > 0 && applock > tran, "the lock is taken inside the transaction");
            Assert.True(email > applock && mobile > applock, "the checks run under the lock");
            Assert.True(insert > email && insert > mobile, "the insert follows the checks");
            Assert.Contains("@LockOwner = N'Transaction'", body);
            Assert.Contains("'Email already registered'", body);
            Assert.Contains("'Mobile number already registered'", body);
        }

        [Fact]
        public void The_page_can_ask_before_any_code_is_sent()
        {
            var s = Script();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_User_RegistrationCheck", s);
            Assert.Contains("AS EmailTaken", s);
            Assert.Contains("AS MobileTaken", s);
        }
    }
}
