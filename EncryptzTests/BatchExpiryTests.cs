using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Xunit;
using static EncryptzTests.StockCountTests;

namespace EncryptzTests
{
    /// <summary>Finance › Reports › Batch / Expiry (page 45): the batches in stock, one batch and its customers (ProjectDB 113, MainDB 132).</summary>
    public class BatchExpiryTests
    {
        private static StockBatchLineDto B(string batch, int godown, decimal qty, string? expiry = null) => new() { ItemId = 9, GodownId = godown, BatchNo = batch, Qty = qty, ExpiryDate = expiry == null ? null : DateTime.Parse(expiry) };
        private static StockBatchListDto List(bool value, decimal qty, decimal worth, params StockBatchLineDto[] rows) => StockBatchRules.Build(
            new StockBatchListDto { ShowValue = value, Godowns = new() { new() { GodownId = 3, Name = "Back store" }, new() { GodownId = 1, Name = "Main godown" } } },
            new[] { new BatchItemRow { ItemId = 9, Name = "R32 gas", Qty = qty, Value = worth } }, rows);

        [Fact]
        public void The_values_of_the_batches_add_up_to_the_item()
        {
            var s = List(true, 7, 1000, B("LATER", 1, 2, "2027-12-31"), B("NODATE", 1, 1), B("SOON", 1, 1, "2027-01-01"), B("SOON", 3, 3, "2027-01-01"));
            Assert.Equal(new[] { "SOON", "SOON", "LATER", "NODATE" }, s.Rows.Select(r => r.BatchNo));
            Assert.Equal(new decimal?[] { 428.57m, 142.86m, 285.72m, 142.85m }, s.Rows.Select(r => r.Value));
            Assert.Equal((1000m, 1000m / 7), (s.Rows.Sum(r => r.Value), s.Items[0].Rate));
            Assert.All(List(true, 0, 0, B("OLD", 1, 0)).Rows, r => Assert.Equal(0m, r.Value));      // used up: worth nothing
        }

        [Fact]
        public void Without_the_value_right_no_cost_leaves_the_api()
        {
            var s = List(false, 3, 900, B("A", 1, 1), B("B", 1, 2));
            Assert.DoesNotMatch(new Regex("\"(Value|Rate)\":[0-9]"), JsonSerializer.Serialize(s) + JsonSerializer.Serialize(StockBatchRules.Detail(s, 9, "a")));
        }

        [Fact]
        public void One_batch_is_taken_out_of_the_list()
        {
            var s = List(true, 5, 500, B("A", 1, 0), B("A", 3, 2), B("B", 1, 3));
            var d = StockBatchRules.Detail(s, 9, "a")!;
            Assert.Equal(("A", 200m, 3), (d.BatchNo, d.Rows.Single().Value!.Value, d.Rows.Single().GodownId));
            Assert.Null(StockBatchRules.Detail(s, 9, "C"));
            Assert.Null(StockBatchRules.Detail(s, 8, "A"));
        }

        [Fact]
        public void The_script_only_reads_and_the_page_needs_its_right()
        {
            var sql = Project("113_Finance_Batch_Expiry.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceStockReportController.BatchMenu}'", Source("EncryptzAPI", "Database", "MainDB", "132_Finance_Batch_Expiry_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\113_Finance_Batch_Expiry.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var name in new[] { "Batches", "Batch" })
            {
                var right = typeof(FinanceStockReportController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>();
                Assert.Equal((FinanceStockReportController.BatchMenu, MenuRightKind.View), (right!.MenuPath, right.Right));
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_batch_is_followed_from_the_supplier_to_the_customer()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZBX_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, "ALTER TABLE fin.Ledger ADD Mobile VARCHAR(15);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Project("108_Finance_Branch_Transfer.sql"), JobWorkTests.Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"),
                    Project("113_Finance_Batch_Expiry.sql"), Project("113_Finance_Batch_Expiry.sql") })
                    await Exec(cs, sql);

                await Exec(cs, @"
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem, Mobile) VALUES (40, 7, 26, N'Kerala Electricals Supply', 0, NULL), (41, 7, 26, N'ABC Hospital', 0, '9000000041'), (42, 7, 26, N'Mary Thomas Clinic', 0, NULL);
UPDATE fin.Voucher SET VoucherTypeId = 2, VoucherNo = N'PI/0001', PartyLedgerId = 40 WHERE VoucherId = 101;
UPDATE fin.Voucher SET PartyLedgerId = 41 WHERE VoucherId = 102;
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status, PartyLedgerId) VALUES (103, 7, 1, 7, N'CN/0001', 1, 41), (104, 7, 1, 11, N'DC/0001', 1, 42), (105, 7, 1, 20, N'GT/0001', 1, NULL), (106, 7, 1, 2, N'PI/0002', 1, 24);
SET IDENTITY_INSERT fin.Voucher OFF;");
                static string M(int no, string date, int qin, int qout, string batch, string? expiry, decimal? rate = null, int godown = 3, int item = 9)
                    => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate?.ToString() ?? "null"},\"batchNo\":\"{batch}\",\"expiryDate\":{(expiry == null ? "null" : $"\"{expiry}\"")}}}";
                Task Write(int voucher, params string[] moves) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = {voucher}, @Moves = N'[{string.Join(",", moves)}]'");
                await Write(101, M(1, "2026-04-10", 10, 0, "B1", "2026-12-01", 100), M(2, "2026-04-10", 4, 0, "B2", null, 100));
                await Write(106, M(1, "2026-06-01", 2, 0, "B1", "2026-12-31", 100));                       // the same batch, another date
                await Write(105, M(1, "2026-06-05", 0, 3, "B1", null), M(2, "2026-06-05", 3, 0, "B1", "2026-12-01", godown: 1));
                await Write(102, M(1, "2026-07-01", 0, 5, "B1", null));
                await Write(103, M(1, "2026-07-09", 1, 0, "B1", "2026-12-01", 100));
                await Write(104, M(1, "2026-08-01", 0, 2, "B1", null, godown: 1), M(2, "2026-08-01", 0, 4, "B2", null));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceStockReportService(h, new FinanceStockCostingService(h));
                async Task<StockBatchListDto> At(string on, bool used = false, bool value = true) { var r = await svc.Batches(7, 1, DateTime.Parse(on), used, value); Assert.True(r.Success, r.Message); return r.Data!; }

                var now = await At("2026-12-29");
                Assert.Equal(new[] { ("B1", 3, 5m, 500m), ("B1", 1, 1m, 100m) }, now.Rows.Select(r => (r.BatchNo, r.GodownId, r.Qty, r.Value!.Value)));
                Assert.All(now.Rows, r => Assert.Equal((new DateTime(2026, 12, 31), new DateTime(2026, 12, 1), new DateTime(2026, 4, 10), "Kerala Electricals Supply"), (r.ExpiryDate, r.OtherExpiry, r.InDate, r.InFrom)));
                var summary = (await svc.Summary(7, 1, new() { From = new(2026, 4, 1), To = new(2026, 12, 29) }, true)).Data!;
                Assert.Equal(summary.Items.Single(i => i.ItemId == 9).CloseValue, now.Rows.Sum(r => r.Value));        // as the Stock Summary

                var old = Assert.Single((await At("2026-12-29", true)).Rows, r => r.BatchNo == "B2");                 // used up: once, with nothing left
                Assert.Equal((0m, 0m), (old.Qty, old.Value));
                Assert.Equal(4m, (await At("2026-05-01")).Rows.Single(r => r.BatchNo == "B2").Qty);                   // a day in the past
                Assert.Null((await At("2026-05-01")).Rows[0].OtherExpiry);
                Assert.Empty((await At("2026-04-01")).Rows);
                Assert.Null((await At("2026-12-29", value: false)).Rows[0].Value);

                var b = (await svc.Batch(7, 1, 9, "b1", new(2026, 12, 29), true)).Data!;
                Assert.Equal(new[] { "PI/0001", "PI/0002", "INV/0001", "CN/0001", "DC/0001" }, b.Lines.Select(l => l.VoucherNo));   // the godown transfer changes nothing
                Assert.Equal(new[] { 10m, 12m, 7m, 8m, 6m }, b.Lines.Select(l => l.BalQty));
                Assert.Equal((5, 13m, 7m, 6m), (b.Moves, b.QtyIn, b.QtyOut, b.Rows.Sum(r => r.Qty)));
                Assert.Equal(new[] { ("ABC Hospital", "9000000041", 5m, 1m), ("Mary Thomas Clinic", null, 2m, 0m) }, b.Customers.Select(c => (c.Name, c.Phone, c.Sold, c.Returned)));
                Assert.Empty((await svc.Batch(7, 1, 9, "B2", new(2026, 12, 29), true)).Data!.Rows);

                // not of another branch or tenant
                Assert.False((await svc.Batch(7, 2, 9, "B1", null, true)).Success);
                Assert.Empty((await svc.Batches(7, 2, null, true, true)).Data!.Rows);
                Assert.Empty((await svc.Batches(8, 1, null, true, true)).Data!.Rows);
                Assert.False((await svc.Batches(7, 0, null, true, true)).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
