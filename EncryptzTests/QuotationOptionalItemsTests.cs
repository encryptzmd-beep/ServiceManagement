using System.Text.RegularExpressions;
using EncryptzBL.Common.Crm;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    // ── Quotation: its own additional parts (IF REQUIRED), defaulted from Print Settings (39_Quotation_Optional_Items.sql) ──
    public class QuotationOptionalItemsTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script39() => Read("EncryptzAPI", "Database", "ProjectDB", "39_Quotation_Optional_Items.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        private static QuotationSaveDto Quote(string? parts) => new()
        {
            OptionalItems = parts,
            Items = new() { new() { ProductName = "Split AC", Qty = 1, Rate = 36500m } }
        };

        [Theory]
        [InlineData(null, null)]
        [InlineData("", null)]
        [InlineData("Outdoor Stand | 1,200 | 1 Nos\nCopper Piping | ₹ 1800 | 2 Mtr", null)]
        [InlineData("Outdoor Stand | 1200", null)]
        [InlineData(" | 1200 | 1 Nos", "Additional part 1 needs a description")]
        [InlineData("Outdoor Stand | 1200\nCopper Piping | abc", "Additional part 2 needs a price")]
        [InlineData("Outdoor Stand | -5", "Additional part 1 needs a price")]
        [InlineData("Outdoor Stand", "Additional part 1: write it as Description | Price | Quantity")]
        public void Each_part_needs_a_description_and_a_price(string? parts, string? problem)
            => Assert.Equal(problem, CrmRules.QuotationProblem(Quote(parts)));

        [Fact]
        public void Blank_lines_are_dropped_and_null_keeps_the_list()
        {
            var q = Quote("\r\n Outdoor Stand | 1200 | 1 Nos \r\n\r\n");
            Assert.Null(CrmRules.QuotationProblem(q));
            Assert.Equal("Outdoor Stand | 1200 | 1 Nos", q.OptionalItems);

            var kept = Quote(null);
            Assert.Null(CrmRules.QuotationProblem(kept));
            Assert.Null(kept.OptionalItems);
        }

        [Fact]
        public void At_most_thirty_parts()
        {
            var parts = string.Join("\n", Enumerable.Range(1, 31).Select(i => $"Part {i} | 100 | 1 Nos"));
            Assert.Equal("Up to 30 additional parts can be listed", CrmRules.OptionalItemsProblem(parts));
        }

        [Fact]
        public void The_print_settings_default_list_is_checked_the_same_way()
        {
            Assert.Null(PrintSettingRules.Problem("Print.OptionalItems", "Outdoor Stand | 1200 | 1 Nos", "textarea"));
            Assert.Equal("Additional part 1 needs a price", PrintSettingRules.Problem("Print.OptionalItems", "Outdoor Stand | ", "textarea"));
            Assert.Null(PrintSettingRules.Problem("Print.Terms", "Outdoor Stand | ", "textarea"));
        }

        [Fact]
        public void The_quotation_saves_its_list_and_a_revision_copies_it()
        {
            var s = Script39();
            Assert.Contains("ALTER TABLE crm.Quotations ADD OptionalItems NVARCHAR(4000) NOT NULL CONSTRAINT DF_crm_Quotations_OptionalItems DEFAULT (N'')", s);

            var save = Proc(s, "crm.sp_Quotation_Save");
            Assert.Contains("@OptionalItems NVARCHAR(4000) = NULL", save);
            Assert.Contains("OptionalItems = CASE WHEN @OptionalItems IS NULL THEN OptionalItems ELSE LTRIM(RTRIM(@OptionalItems)) END", save);
            Assert.Contains("LTRIM(RTRIM(ISNULL(@OptionalItems, '')))", save);

            Assert.Contains("PricesIncludeGst, WarrantyText, OptionalItems, 'Draft', @UserId", Proc(s, "crm.sp_Quotation_Revise"));
            Assert.Contains("q.WarrantyText, q.OptionalItems, q.Status", Proc(s, "crm.sp_Quotation_Get"));
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\39_Quotation_Optional_Items.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("39_Quotation_Optional_Items.sql", Script39()).Batches);
        }
    }
}
