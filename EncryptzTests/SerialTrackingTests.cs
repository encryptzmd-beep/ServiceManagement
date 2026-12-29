using System.Reflection;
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
    /// <summary>Finance › Reports › Serial Tracking (page 46): where a piece is, its warranty and its life (ProjectDB 114, MainDB 133).</summary>
    public class SerialTrackingTests
    {
        private static ItemDto Ac(int? months, bool serial = true) => new() { Kind = 1, Name = "Split AC", BaseUnitId = 1, TrackSerial = serial, WarrantyMonths = months };

        [Fact]
        public void The_warranty_of_an_item_is_0_to_600_months_and_only_with_serial_numbers()
        {
            foreach (var m in new int?[] { null, 0, 12, 600 }) { var i = Ac(m); Assert.Null(ItemRules.Prepare(i)); Assert.Equal(m, i.WarrantyMonths); }
            Assert.Equal("Warranty is 0 to 600 months.", ItemRules.Prepare(Ac(-1)));
            Assert.Equal("Warranty is 0 to 600 months.", ItemRules.Prepare(Ac(601)));
            var plain = Ac(12, false);
            Assert.Null(ItemRules.Prepare(plain));
            Assert.Null(plain.WarrantyMonths);
            Assert.Contains("Warranty (months)", ItemRules.Changes(Ac(12), Ac(24), _ => null));
            Assert.DoesNotContain("Warranty", ItemRules.Changes(Ac(12), Ac(12), _ => null));
        }

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            var sql = Project("114_Finance_Serial_Tracking.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+COLUMN\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceStockReportController.SerialMenu}'", Source("EncryptzAPI", "Database", "MainDB", "133_Finance_Serial_Tracking_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\114_Finance_Serial_Tracking.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var name in new[] { "Serials", "Serial" })
            {
                var right = typeof(FinanceStockReportController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>();
                Assert.Equal((FinanceStockReportController.SerialMenu, MenuRightKind.View), (right!.MenuPath, right.Right));
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_piece_is_followed_and_its_warranty_stays_as_sold()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSN_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, @"
ALTER TABLE fin.Ledger ADD Mobile VARCHAR(15);
ALTER TABLE fin.Item ADD ProductMasterId INT;
ALTER TABLE fin.VoucherItem ADD ItemId INT;
CREATE TABLE fin.VoucherItemSerial (VoucherItemId INT, SerialNo NVARCHAR(60));
CREATE TABLE dbo.ProductMaster (ProductMasterId INT PRIMARY KEY, WarrantyMonths INT);
INSERT INTO dbo.ProductMaster VALUES (2, 12);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Project("108_Finance_Branch_Transfer.sql"), JobWorkTests.Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"), Project("113_Finance_Batch_Expiry.sql") })
                    await Exec(cs, sql);

                await Exec(cs, @"
UPDATE fin.Item SET ProductMasterId = 2 WHERE ItemId = 4;
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem, Mobile) VALUES (40, 7, 26, N'Kerala Electricals Supply', 0, NULL), (41, 7, 26, N'ABC Hospital', 0, '9000000041'), (42, 7, 26, N'Mary Thomas Clinic', 0, NULL);
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status, PartyLedgerId) VALUES
 (201, 7, 1, 12, N'GRN/0009', 1, 40), (202, 7, 1, 2, N'PI/0009', 1, 40), (203, 7, 1, 20, N'GT/0009', 1, NULL), (204, 7, 1, 11, N'DC/0009', 1, 41), (205, 7, 1, 1, N'INV/0009', 1, 41),
 (206, 7, 1, 7, N'CN/0009', 1, 41), (207, 7, 1, 1, N'INV/0010', 1, 42), (208, 7, 1, 8, N'DN/0009', 1, 40), (209, 7, 1, 1, N'INV/0008', 1, 42);
SET IDENTITY_INSERT fin.Voucher OFF;
INSERT INTO fin.VoucherItem (VoucherItemId, CompanyId, VoucherId, LineNum, ItemId, SourceItemId) VALUES (1, 7, 201, 1, 4, NULL), (2, 7, 202, 1, 4, 1), (3, 7, 204, 1, 4, NULL), (4, 7, 205, 1, 4, 3);
INSERT INTO fin.VoucherItemSerial VALUES (3, N'SN_1'), (4, N'SN_1');");
                static string M(string date, int dir, string serials, int godown = 3) => $"{{\"lineNo\":1,\"locationId\":1,\"godownId\":{godown},\"itemId\":4,\"date\":\"{date}\",\"qtyIn\":{(dir > 0 ? serials.Split(',').Length : 0)},\"qtyOut\":{(dir < 0 ? serials.Split(',').Length : 0)},\"rate\":100,\"serials\":[{string.Join(",", serials.Split(',').Select(s => $"\"{s}\""))}]}}";
                Task Write(int voucher, params string[] moves) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = {voucher}, @Moves = N'[{string.Join(",", moves)}]'");
                string Day(int back) => DateTime.UtcNow.AddMinutes(330).Date.AddDays(-back).ToString("yyyy-MM-dd");

                await Write(201, M(Day(500), 1, "SN_1,SN_2,SN_3,SN_4,SN-5"));
                await Write(209, M(Day(400), -1, "SN_4"));                       // sold before the script: no months kept
                await Exec(cs, Project("114_Finance_Serial_Tracking.sql"));
                await Exec(cs, Project("114_Finance_Serial_Tracking.sql"));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceStockReportService(h, new FinanceStockCostingService(h));
                async Task<SerialListDto> List(SerialQueryDto? q = null) { var r = await svc.Serials(7, 1, q ?? new()); Assert.True(r.Success, r.Message); return r.Data!; }
                async Task<SerialDetailDto> One(string no) { var r = await svc.Serial(7, 1, 4, no); Assert.True(r.Success, r.Message); return r.Data!; }
                async Task Months(string v) => await Exec(cs, $"EXEC fin.sp_Item_SetWarranty 7, 4, {v}");

                // bought, then moved to the other godown and delivered on one day, typed in the wrong order
                Assert.Equal((1, "Back store"), ((await One("SN_1")).Piece.State, (await One("SN_1")).Piece.WhereName));
                await Write(203, M(Day(350), -1, "SN_1"), M(Day(350), 1, "SN_1", 1));
                Assert.Equal((1, "Main godown"), ((await One("SN_1")).Piece.State, (await One("SN_1")).Piece.WhereName));
                await Write(204, M(Day(350), -1, "SN_1", 1));
                var one = await One("sn_1");
                Assert.Equal((2, "ABC Hospital", 12, "DC/0009"), (one.Piece.State, one.Piece.WhereName, one.Piece.WarrantyMonths, one.Piece.OutVoucherNo));
                Assert.Equal(one.On.AddDays(-350).AddMonths(12).AddDays(-1), one.Piece.WarrantyTill);
                Assert.Equal(("9000000041", "INV/0009", "PI/0009"), (one.Papers.Phone, one.Papers.InvoiceNo, one.Papers.BillNo));
                Assert.Equal(new[] { ("GRN/0009", 1), ("GT/0009", 0), ("DC/0009", -1) }, one.Lines.Select(l => (l.VoucherNo, l.Direction)));
                Assert.Equal(("to Main godown", "Back store"), (one.Lines[1].PartyName, one.Lines[1].GodownName));

                // the months of the item change: what is sold stays, also when its voucher is edited; a new serial number takes the new months
                await Months("24");
                await Write(204, M(Day(349), -1, "SN_1,SN_2", 3).Replace("\"SN_1\",", "").Replace("\"qtyOut\":2", "\"qtyOut\":1"), M(Day(349), -1, "SN_1", 1));
                Assert.Equal((12, 24), ((await One("SN_1")).Piece.WarrantyMonths, (await One("SN_2")).Piece.WarrantyMonths));
                Assert.Equal(24, (await One("SN_4")).Piece.WarrantyMonths);       // sold before the script: the item's present months
                await Months("NULL");
                Assert.Equal(12, (await One("SN_4")).Piece.WarrantyMonths);       // the linked product's
                await Months("0");
                Assert.Null((await One("SN_4")).Piece.WarrantyTill);              // none
                await Assert.ThrowsAnyAsync<Exception>(() => Months("601"));
                await Months("NULL");

                // cards: SN_4 is over, SN_1 ends within 30 days, SN_2 runs
                var c = (await List()).Counts;
                Assert.Equal((5, 2, 3, 1, 1, 0), (c.Pieces, c.InStock, c.WithCustomers, c.Ending, c.Ended, c.Other));
                Assert.Equal("SN_1", Assert.Single((await List(new() { Card = 3 })).Rows).SerialNo);
                Assert.Equal("SN_4", Assert.Single((await List(new() { Card = 4 })).Rows).SerialNo);
                Assert.True((await List(new() { Card = 4 })).Rows[0].DaysLeft < 0);

                // returned: in stock again, no warranty; sold again on the same day: with the new customer
                await Write(206, M(Day(5), 1, "SN_1"));
                Assert.Equal((1, (int?)null), ((await One("SN_1")).Piece.State, (await One("SN_1")).Piece.WarrantyMonths));
                await Write(207, M(Day(5), -1, "SN_1"));
                Assert.Equal(("Mary Thomas Clinic", 2), ((await One("SN_1")).Piece.WhereName, (await One("SN_1")).Piece.State));
                Assert.Equal(new[] { "GRN/0009", "GT/0009", "DC/0009", "CN/0009", "INV/0010" }, (await One("SN_1")).Lines.Select(l => l.VoucherNo));
                Assert.Equal("Kerala Electricals Supply", (await One("SN_1")).Piece.InFrom);

                await Write(208, M(Day(1), -1, "SN-5"));
                Assert.Equal((4, "Kerala Electricals Supply"), ((await One("SN-5")).Piece.State, (await One("SN-5")).Piece.WhereName));

                // find: "_" is a letter, not a wildcard; the exact number first; parts of the list; the filters
                Assert.Equal(4, (await List(new() { Find = "sn_" })).Counts.Pieces);
                Assert.Equal("SN_2", (await List(new() { Find = "SN_2" })).Rows[0].SerialNo);
                Assert.Equal(2, (await List(new() { Find = "mary" })).Counts.Pieces);
                Assert.Equal(new[] { "SN-5", "SN_1", "SN_2", "SN_4", "SN_3" }, (await List()).Rows.Select(r => r.SerialNo));
                var part = await List(new() { Skip = 1, Take = 2 });
                Assert.Equal((5, "SN_1,SN_2"), (part.Counts.Pieces, string.Join(",", part.Rows.Select(r => r.SerialNo))));
                Assert.Equal("SN_3", Assert.Single((await List(new() { GodownId = 3 })).Rows).SerialNo);
                Assert.Empty((await List(new() { ItemId = 9 })).Rows);

                // not of another branch or tenant
                Assert.Empty((await svc.Serials(7, 2, new())).Data!.Rows);
                Assert.Empty((await svc.Serials(8, 1, new())).Data!.Rows);
                Assert.False((await svc.Serials(7, 0, new())).Success);
                Assert.False((await svc.Serial(7, 2, 4, "SN_1")).Success);
                Assert.False((await svc.Serial(7, 1, 4, " ")).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
