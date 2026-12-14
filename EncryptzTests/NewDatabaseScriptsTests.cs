using Xunit;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;

namespace EncryptzTests
{
    /// <summary>Which scripts a new tenant database gets: the base files, then only what is published, in number order.</summary>
    public class NewDatabaseScriptsTests
    {
        private static TenantFollowUp File(string key) => TenantScript.ParseFollowUp(key + ".sql", $"SELECT '{key}';\nGO\n");
        private static RegistryScript Published(string key) => new(key, DbScriptRules.Checksum($"SELECT '{key}';"), $"SELECT '{key}';");
        private static string[] Keys(IEnumerable<TenantFollowUp> files, params RegistryScript[] published)
            => NewDatabaseScripts.For(files.ToList(), published).Select(s => s.Key).ToArray();

        private static readonly TenantFollowUp[] Base = { File("10_Branch_Access"), File("53_Last"), File("54_Schema_History") };

        [Fact]
        public void A_shipped_file_that_is_not_published_is_left_out()
            => Assert.Equal(new[] { "10_Branch_Access", "53_Last", "54_Schema_History", "58_Published" },
                Keys(Base.Append(File("58_Published")).Append(File("59_Draft_Or_Retired")),
                     Published("10_Branch_Access"), Published("53_Last"), Published("58_Published")));

        [Fact]
        public void The_base_files_always_run_even_54_as_a_draft()
            => Assert.Equal(new[] { "10_Branch_Access", "53_Last", "54_Schema_History" }, Keys(Base, Published("10_Branch_Access")));

        [Fact]
        public void Files_and_console_scripts_run_in_one_number_order()
            => Assert.Equal(new[] { "10_Branch_Access", "53_Last", "54_Schema_History", "55_Console", "58_File", "100_Console" },
                Keys(Base.Append(File("58_File")), Published("55_Console"), Published("58_File"), Published("100_Console")));

        [Fact]
        public void Nothing_published_or_a_list_that_could_not_be_read_gives_every_file()
            => Assert.Equal(new[] { "10_Branch_Access", "53_Last", "54_Schema_History", "58_File" }, Keys(Base.Append(File("58_File"))));

        [Fact]
        public void Without_the_history_script_no_console_script_runs()
            => Assert.Equal(new[] { "10_Branch_Access" }, Keys(new[] { File("10_Branch_Access") }, Published("55_Console")));

        [Fact]
        public void What_is_recorded_for_the_tenant_is_what_ran()
        {
            var dir = Directory.CreateTempSubdirectory("ezplan").FullName;
            try
            {
                System.IO.File.WriteAllText(Path.Combine(dir, "New_Tenant_Database.sql"),
                    TenantScript.CreateSettingsTableSql + "\nGO\nSELECT 1;\nGO\n");
                foreach (var key in new[] { "10_Branch_Access", "54_Schema_History", "58_Draft" })
                    System.IO.File.WriteAllText(Path.Combine(dir, key + ".sql"), "SELECT 1;\n");
                var server = new SqlTenantDatabaseServer(TenantScript.LoadLazily(Path.Combine(dir, "New_Tenant_Database.sql")));
                var job = new ProvisionJob { RegistryScripts = new[] { Published("10_Branch_Access"), Published("55_Console") } };

                Assert.Equal(new[] { "10_Branch_Access", "54_Schema_History", "55_Console" }, server.AppliedScripts(job).Select(s => s.Key));
            }
            finally { Directory.Delete(dir, true); }
        }
    }
}
