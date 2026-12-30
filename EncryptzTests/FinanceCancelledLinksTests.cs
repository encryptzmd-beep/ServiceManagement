using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>A voucher whose later voucher was cancelled can be changed again (ProjectDB 122).</summary>
    public class FinanceCancelledLinksTests
    {
        private const string Script = "122_Finance_Cancelled_Links.sql";
        private static readonly string[] Rewritten = { "sp_SalesInvoice_Save", "sp_Purchase_Save", "sp_DeliveryNote_Save", "sp_Grv_Save" };

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Project(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", file)).Replace("\r\n", "\n");

        [Fact]
        public void The_script_changes_the_five_saves_only_and_no_data()
        {
            var sql = Project(Script);
            foreach (var name in Rewritten.Append("sp_Order_Save")) Assert.Contains($"(N'{name}'", sql);
            Assert.Contains("bv.CompanyId = @CompanyId AND bv.Status = 3", sql);        // cancelled vouchers of the tenant only
            Assert.DoesNotContain("bv.Status <> 3", sql);
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE|COLUMN)\b", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains(@"Database\ProjectDB\" + Script, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1): small saves with the statements the script looks for ─────
        private const string Schema = @"
CREATE SCHEMA fin;
GO
CREATE TABLE fin.GstReturnFiled (Id INT);
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, Status TINYINT);
CREATE TABLE fin.VoucherItem (VoucherItemId INT IDENTITY PRIMARY KEY, VoucherId INT, LineNum SMALLINT, ItemId INT, SourceItemId INT NULL
    CONSTRAINT FK_fin_VoucherItem_Source REFERENCES fin.VoucherItem (VoucherItemId));
GO";
        private static string Rewrites(string name) => $@"
GO
CREATE PROCEDURE fin.{name} @CompanyId INT, @VoucherId INT, @Items NVARCHAR(MAX) AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @i TABLE (LineNum INT, ItemId INT);
    INSERT INTO @i SELECT l, i FROM OPENJSON(@Items) WITH (l INT, i INT);
    IF EXISTS (SELECT 1 FROM fin.Voucher WHERE VoucherId = @VoucherId)
    BEGIN
        DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;
    END
    ELSE INSERT INTO fin.Voucher VALUES (@VoucherId, @CompanyId, 1);
    INSERT INTO fin.VoucherItem (VoucherId, LineNum, ItemId)
    SELECT @VoucherId, x.LineNum, x.ItemId FROM @i x
    ORDER BY x.LineNum;
END";
        private const string Order = @"
GO
CREATE PROCEDURE fin.sp_Order_Save @CompanyId INT, @VoucherId INT, @Keep INT AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @i TABLE (VoucherItemId INT);
    INSERT INTO @i VALUES (@Keep);
        DELETE o FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId = o.VoucherItemId);
END";

        private static async Task<string> One(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c);
            return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? "";
        }

        [Fact]
        public async Task A_cancelled_later_voucher_no_longer_stops_a_change_and_a_live_one_still_does()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCL_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                Task Exec(string sql) => StockCountTests.Exec(cs, sql);
                await Exec(Schema + string.Concat(Rewritten.Select(Rewrites)) + "\nGO\nCREATE PROCEDURE fin.sp_Order_Save AS SELECT 1;");

                // one of the five is not as expected: none is changed
                await Assert.ThrowsAsync<SqlException>(() => Exec(Project(Script)));
                Assert.Equal("0", await One(cs, "SELECT COUNT(*) FROM sys.sql_modules WHERE definition LIKE '%script 122%'"));

                await Exec("DROP PROCEDURE fin.sp_Order_Save;" + Order);
                await Exec(Project(Script));
                const string all = "SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), CONVERT(CHAR(64), HASHBYTES('SHA2_256', definition), 2)), ',') WITHIN GROUP (ORDER BY object_id) FROM sys.sql_modules";
                var first = await One(cs, all);
                await Exec(Project(Script));                                                          // safe to re-run
                Assert.Equal(first, await One(cs, all));
                Assert.Equal("5", await One(cs, "SELECT COUNT(*) FROM sys.sql_modules WHERE definition LIKE '%script 122%'"));

                var id = 0;
                foreach (var name in Rewritten)
                {
                    int v = id += 10, back = v + 1;
                    Task Save(string items) => Exec($"EXEC fin.{name} 7, {v}, N'{items}'");
                    // the line and item of the voucher each line of the cancelled one points to
                    Task<string> Links() => One(cs, $@"SELECT STRING_AGG(ISNULL(CONVERT(VARCHAR(9), o.LineNum) + ':' + CONVERT(VARCHAR(9), o.ItemId), '-'), ' ') WITHIN GROUP (ORDER BY b.LineNum)
                                                       FROM fin.VoucherItem b LEFT JOIN fin.VoucherItem o ON o.VoucherItemId = b.SourceItemId WHERE b.VoucherId = {back}");
                    await Save(@"[{""l"":1,""i"":5},{""l"":2,""i"":6},{""l"":3,""i"":5}]");
                    await Exec($@"INSERT INTO fin.Voucher VALUES ({back}, 7, 1);
                                  INSERT INTO fin.VoucherItem (VoucherId, LineNum, ItemId, SourceItemId) SELECT {back}, LineNum, ItemId, VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {v}");
                    await Assert.ThrowsAsync<SqlException>(() => Save(@"[{""l"":1,""i"":5}]"));       // live: still closed
                    Assert.Equal("1:5 2:6 3:5", await Links());

                    await Exec($"UPDATE fin.Voucher SET Status = 3 WHERE VoucherId = {back}");
                    await Save(@"[{""l"":1,""i"":5},{""l"":2,""i"":6},{""l"":3,""i"":5}]");
                    Assert.Equal("1:5 2:6 3:5", await Links());                                       // the same lines
                    await Save(@"[{""l"":1,""i"":6},{""l"":2,""i"":5}]");
                    Assert.Equal("2:5 1:6 2:5", await Links());                                       // the first line dropped: the nearest line of the item
                    await Save(@"[{""l"":1,""i"":6}]");
                    Assert.Equal("- 1:6 -", await Links());                                           // the item is gone: no link
                }

                // an order keeps its lines: only a dropped one lets go
                await Exec(@"INSERT INTO fin.Voucher VALUES (100, 7, 1), (101, 7, 3), (102, 7, 1);
                             SET IDENTITY_INSERT fin.VoucherItem ON;
                             INSERT INTO fin.VoucherItem (VoucherItemId, VoucherId, LineNum, ItemId, SourceItemId)
                             VALUES (900, 100, 1, 5, NULL), (901, 100, 2, 6, NULL), (902, 101, 1, 5, 900), (903, 101, 2, 6, 901), (904, 102, 1, 5, 900);
                             SET IDENTITY_INSERT fin.VoucherItem OFF;");
                await Exec("EXEC fin.sp_Order_Save 7, 100, 900");
                Assert.Equal("900 - 900", await One(cs, "SELECT STRING_AGG(ISNULL(CONVERT(VARCHAR(9), SourceItemId), '-'), ' ') WITHIN GROUP (ORDER BY VoucherItemId) FROM fin.VoucherItem WHERE VoucherItemId > 901"));
                await Assert.ThrowsAsync<SqlException>(() => Exec("EXEC fin.sp_Order_Save 7, 100, 0"));  // a live goods receipt holds line 1
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
