using EncryptzBL.Common.Tenant;
using Xunit;

namespace EncryptzTests
{
    // ── Print Settings > Template: each company picks the layout it prints in (38_Print_Template.sql) ──
    public class PrintTemplateTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script38() => Read("EncryptzAPI", "Database", "ProjectDB", "38_Print_Template.sql");

        [Fact]
        public void Every_company_keeps_the_classic_layout_until_it_picks_another()
        {
            var s = Script38();
            Assert.Contains("('Print.Template', N'classic', 'Print', 'select:classic,blue'", s);
            Assert.Contains("WHEN NOT MATCHED THEN", s);
            Assert.DoesNotContain("WHEN MATCHED", s);
        }

        [Theory]
        [InlineData("classic", true)]
        [InlineData("blue", true)]
        [InlineData("green", false)]
        public void Only_a_known_template_can_be_saved(string value, bool allowed)
            => Assert.Equal(allowed, PrintSettingRules.Problem("Print.Template", value, "select:classic,blue") == null);

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\38_Print_Template.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("38_Print_Template.sql", Script38()).Batches);
        }
    }
}
