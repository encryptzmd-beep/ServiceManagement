using Xunit;

namespace EncryptzTests
{
    // ── Quotation list without superseded revisions, in quotation-number order (53_Quotation_List_Chronological.sql) ──
    public class QuotationListChronologicalTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script53() => Read("EncryptzAPI", "Database", "ProjectDB", "53_Quotation_List_Chronological.sql");

        private static string Body(string proc)
        {
            var s = Script53();
            var start = s.IndexOf("CREATE OR ALTER PROCEDURE " + proc + "\n", StringComparison.Ordinal);
            Assert.True(start >= 0, proc + " not found");
            var end = s.IndexOf("\nGO", start, StringComparison.Ordinal);
            return s.Substring(start, end - start);
        }

        [Fact]
        public void The_list_and_its_tabs_leave_out_superseded_revisions()
        {
            Assert.Contains("AND q.Status <> 'Superseded'", Body("crm.sp_Quotation_List"));
            Assert.Contains("AND q.Status <> 'Superseded'", Body("crm.sp_Quotation_StatusCounts"));
            Assert.DoesNotContain("'Superseded'", Read("encryptzUI", "src", "app", "Encryptz", "components", "crm-quotations-component", "crm-quotations-component.ts"));
        }

        [Fact]
        public void The_list_and_previous_next_follow_the_quotation_number_order()
        {
            Assert.Contains("ORDER BY f.FirstId DESC, q.RevisionNo DESC", Body("crm.sp_Quotation_List"));
            var n = Body("crm.sp_Quotation_Neighbours");
            Assert.Contains("SELECT QuotationNo, MIN(QuotationId) AS FirstId", n);
            Assert.Contains("WHERE ISNULL(@QuotationId, 0) = 0 OR FirstId < @Current\n         ORDER BY FirstId DESC", n);
            Assert.Contains("WHERE FirstId > @Current ORDER BY FirstId", n);
            // still only the latest revision of each quotation, and only what the caller may see
            Assert.Contains("q2.RevisionNo > q.RevisionNo", n);
            Assert.Contains("(@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId", n);
        }

        [Fact]
        public void The_script_only_changes_procedures_and_ships_with_new_companies()
        {
            var s = Script53();
            Assert.DoesNotContain("ALTER TABLE", s);
            Assert.DoesNotContain("CREATE TABLE", s);
            Assert.Contains(@"Database\ProjectDB\53_Quotation_List_Chronological.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("53_Quotation_List_Chronological.sql", s).Batches);
        }
    }
}
