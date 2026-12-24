using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Purchase Order (ProjectDB 94, MainDB 115): the rules, the scripts, and a journey on LocalDB (EZ_LOCALDB_TESTS=1).</summary>
    public class PurchaseOrderTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);

        private static OrderDto Order(params OrderItemDto[] items) => new()
        {
            VoucherDate = new DateTime(2026, 12, 23), PartyLedgerId = 5, DueDate = new DateTime(2026, 12, 30), Items = items.ToList(),
        };
        private static OrderItemDto Line(int item, decimal qty, decimal rate, decimal disc = 0) => new() { ItemId = item, Qty = qty, Rate = rate, DiscountPct = disc, UnitId = 1 };

        [Fact]
        public void Line_taxable_is_qty_times_rate_less_the_discount_to_the_paisa()
        {
            Assert.Equal(3420.00m, OrderRules.LineTaxable(20, 180, 5));
            Assert.Equal(147600.00m, OrderRules.LineTaxable(4, 36900, 0));
            Assert.Equal(0.33m, OrderRules.LineTaxable(1, 0.333m, 0));
        }

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            Assert.Equal("Choose the supplier: an active customer or supplier ledger.", OrderRules.Prepare(new OrderDto { VoucherDate = DateTime.Today }));
            var o = Order(Line(1, 2, 10)); o.DueDate = null;
            Assert.Equal("Enter the date the goods are due.", OrderRules.Prepare(o));
            o = Order(Line(1, 2, 10)); o.DueDate = new DateTime(2026, 12, 1);
            Assert.Equal("The due date is before the order date.", OrderRules.Prepare(o));
            Assert.Equal("Add at least one item.", OrderRules.Prepare(Order(new OrderItemDto())));
            Assert.Equal("Line 1: type a quantity above 0.", OrderRules.Prepare(Order(Line(1, 0, 10))));
            Assert.Equal("Line 1: the discount is 0 to 100%.", OrderRules.Prepare(Order(Line(1, 1, 10, 101))));
            Assert.Equal("Line 1: type the rate (above 0).", OrderRules.Prepare(Order(Line(1, 1, 0))));
            Assert.Equal("Line 1: choose an item.", OrderRules.Prepare(Order(new OrderItemDto { Qty = 1, UnitId = 1 })));
        }

        [Fact]
        public void Prepare_drops_empty_lines_and_works_out_the_amounts()
        {
            var o = Order(Line(1, 20, 180, 5), new OrderItemDto(), Line(2, 4, 36900));
            Assert.Null(OrderRules.Prepare(o));
            Assert.Equal(2, o.Items.Count);
            Assert.Equal(3420.00m, o.Items[0].Taxable);
            Assert.Equal(1, o.Items[1].Factor);
        }

        [Fact]
        public void Gst_estimate_goes_on_the_lines_reverse_charge_is_not_paid_to_the_supplier()
        {
            var o = Order(Line(1, 20, 180, 5), Line(2, 4, 36900));
            OrderRules.Prepare(o);
            OrderRules.ApplyGst(o, new GstResultDto
            {
                Lines =
                {
                    new GstLineResult { Key = "0", Taxable = 3420, GstRate = 18, Cgst = 307.8m, Sgst = 307.8m, Charged = true },
                    new GstLineResult { Key = "1", Taxable = 147600, GstRate = 28, Igst = 41328, Charged = false, ReverseCharge = true },
                },
            });
            Assert.Equal(4035.60m, o.Items[0].Amount);
            Assert.Equal(147600m, o.Items[1].Amount);
            Assert.Equal(28m, o.Items[1].GstRate);
            Assert.Equal(151635.60m, o.Amount);
        }

        [Fact]
        public void Items_json_has_the_names_the_procedure_reads()
        {
            var json = OrderRules.ItemsJson(new[] { new OrderItemDto { ItemId = 3, Qty = 2, UnitId = 1, Factor = 1, Rate = 5, DueDate = new DateTime(2027, 1, 5) } });
            foreach (var k in new[] { "voucherItemId", "itemId", "godownId", "qty", "unitId", "factor", "rate", "discountPct", "taxable", "gstRate", "cgst", "sgst", "igst", "cess", "amount", "dueDate", "lineNote" })
                Assert.Contains($"\"{k}\"", json);
            Assert.Contains("\"2027-01-05\"", json);
            var sql = Project("94_Finance_Purchase_Order.sql");
            Assert.Contains("WITH (voucherItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4)", sql);
        }

        [Fact]
        public void State_names_follow_the_procedure()
        {
            Assert.Equal("Waiting for approval", OrderRules.StateName(OrderRules.StateWaiting));
            Assert.Equal("Partly received", OrderRules.StateName(OrderRules.StatePartly));
            Assert.Equal("Closed", OrderRules.StateName(OrderRules.StateClosed));
            Assert.Equal("Open", OrderRules.StateName(OrderRules.StateOpen));
            Assert.Equal("The reason is at most 200 characters.", OrderRules.Reason(new string('x', 201), "m"));
            Assert.Equal("m", OrderRules.Reason("  ", "m"));
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("94_Finance_Purchase_Order.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bDELETE\s+FROM\s+fin\.Voucher\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains("IF OBJECT_ID('fin.VoucherItem') IS NULL", sql);
            Assert.Contains("COL_LENGTH('fin.Voucher', 'PartyLedgerId') IS NULL", sql);
            var menu = Main("115_Finance_Purchase_Order_Menu.sql");
            Assert.Contains("/finance/vouchers/purchase-order", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\94_Finance_Purchase_Order.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 300 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<object?> Scalar(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 120 };
            var v = await cmd.ExecuteScalarAsync();
            return v == DBNull.Value ? null : v;
        }

        /// <summary>Runs a procedure that answers Success, Message, Id (…): the message, prefixed "ok: " when it worked.</summary>
        private static async Task<string> Answer(string cs, string exec)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(exec, c) { CommandTimeout = 120 };
            await using var r = await cmd.ExecuteReaderAsync();
            Assert.True(await r.ReadAsync());
            return (r.GetBoolean(0) ? "ok: " : "") + r.GetString(1);
        }

        [Fact]
        public async Task On_a_real_database_an_order_is_saved_approved_received_and_closed()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZPO_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL, RoleId INT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.ProductMaster (ProductMasterId INT IDENTITY PRIMARY KEY, ProductCode VARCHAR(50) NULL, ProductName VARCHAR(200) NULL, Category VARCHAR(100) NULL,
                                SubCategory VARCHAR(100) NULL, MRP DECIMAL(18,2) NULL, IsActive BIT NULL, UpdatedDate DATETIME NULL, CompanyId INT NOT NULL,
                                ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1, HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, SalesRate DECIMAL(18,2) NULL);
CREATE TABLE dbo.SpareParts (SparePartId INT IDENTITY PRIMARY KEY, PartName NVARCHAR(200) NOT NULL, PartNumber NVARCHAR(100) NULL, StockQuantity INT NULL,
                             UnitPrice DECIMAL(10,2) NULL, IsActive BIT NULL, CompanyId INT NULL, ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1,
                             HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, MRP DECIMAL(18,2) NULL, SalesRate DECIMAL(18,2) NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (7, 1, N'Aluva');
INSERT INTO dbo.Roles (RoleId, RoleName, CompanyId, IsActive) VALUES (1, N'Admin', 7, 1), (2, N'Accounts Manager', 7, 1);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, RoleId) VALUES (1, N'Leo Joseph', 7, 1, 1), (2, N'Anitha Mathew', 7, 1, 2);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql",
                                          "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql", "71_Finance_Custom_Fields.sql",
                                          "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "86_Finance_Items.sql", "88_Finance_Stock_Openings.sql", "93_Finance_Stock_Engine.sql" })
                    await Exec(cs, Project(s));
                await Exec(cs, Project("94_Finance_Purchase_Order.sql"));
                await Exec(cs, Project("94_Finance_Purchase_Order.sql"));   // twice: safe to re-run
                await Exec(cs, @"EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_EnsureGodownDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;");
                int Id(object? o) => Convert.ToInt32(o);
                var creditors = Id(await Scalar(cs, "SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Creditors'"));
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {creditors}, N'Kerala Electricals Supply');");
                var supplier = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Kerala Electricals Supply'"));
                var cash = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"));
                await Exec(cs, @"DECLARE @nos INT = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS');
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId) VALUES (7, 1, N'Compressor relay', 'CR-220', @nos), (7, 1, N'Split AC 1.5 T', 'SAC-15', @nos);");
                var relay = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'CR-220'"));
                var ac = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'SAC-15'"));
                var nos = Id(await Scalar(cs, "SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS'"));
                var series = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 10 AND IsDefault = 1"));
                await Exec(cs, "INSERT INTO fin.ApprovalRule (CompanyId, VoucherTypeId, LocationId, MinAmount, ApproverRoleId, IsActive) VALUES (7, 10, 0, 100000, 2, 1);");

                string Item(int item, decimal qty, decimal rate, int lineId = 0) =>
                    $"{{\"voucherItemId\":{lineId},\"itemId\":{item},\"qty\":{qty},\"unitId\":{nos},\"factor\":1,\"rate\":{rate},\"discountPct\":0,\"taxable\":{qty * rate},\"amount\":{qty * rate}}}";
                Task<string> Save(string items, int id = 0, string party = "", int location = 1)
                    => Answer(cs, $"DECLARE @v BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}); " +
                                  $"EXEC fin.sp_Order_Save @CompanyId = 7, @LocationId = {location}, @VoucherId = {id}, @Version = @v, @SeriesId = {series}, @VoucherDate = '2026-12-23', " +
                                  $"@PeriodKey = '2026-27', @Template = N'PO/{{N}}', @PartyLedgerId = {(party == "" ? supplier.ToString() : party)}, @DueDate = '2026-12-30', " +
                                  $"@Items = N'[{items}]', @UserId = 1");
                Task<long> Version(int id) => Scalar(cs, $"SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}").ContinueWith(t => Convert.ToInt64(t.Result));
                Task<byte> State(int id) => Scalar(cs, $"SELECT fin.fn_OrderState({id})").ContinueWith(t => Convert.ToByte(t.Result));

                // refusals
                Assert.Equal("Choose the supplier: an active customer or supplier ledger.", await Save(Item(relay, 1, 10), party: cash.ToString()));
                Assert.StartsWith("Type a quantity above 0", await Save(Item(relay, 0, 10)));

                // below the approval amount: open at once, numbered from the series
                Assert.Equal("ok: PO/0001 saved.", await Save(Item(relay, 20, 180)));
                var small = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'PO/0001'"));
                Assert.Equal(OrderRules.StateOpen, await State(small));

                // above it: waiting for the Accounts Manager; only that role (or the owner) approves
                Assert.Equal("ok: PO/0002 saved: waiting for approval.", await Save(Item(relay, 20, 180) + "," + Item(ac, 4, 36900)));
                var big = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'PO/0002'"));
                Assert.Equal(OrderRules.StateWaiting, await State(big));
                Assert.Equal("Only the Accounts Manager role approves this order.",
                    await Answer(cs, $"EXEC fin.sp_Order_Approve @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Approve = 1, @UserId = 1, @IsOwner = 0"));
                Assert.Equal("Type why the order is sent back.",
                    await Answer(cs, $"EXEC fin.sp_Order_Approve @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Approve = 0, @UserId = 2"));
                Assert.Equal("ok: PO/0002 sent back.",
                    await Answer(cs, $"EXEC fin.sp_Order_Approve @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Approve = 0, @Reason = N'Second quote', @UserId = 2"));
                Assert.Equal(OrderRules.StateWaiting, await State(big));
                Assert.Equal("ok: PO/0002 approved.",
                    await Answer(cs, $"EXEC fin.sp_Order_Approve @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Approve = 1, @UserId = 2"));
                Assert.Equal(OrderRules.StateOpen, await State(big));
                Assert.Equal("This order belongs to another branch. Switch to that branch.",
                    await Answer(cs, $"EXEC fin.sp_Order_ShortClose @CompanyId = 7, @LocationId = 2, @VoucherId = {big}, @Version = {await Version(big)}, @Reason = N'x', @UserId = 1"));

                var line1 = Id(await Scalar(cs, $"SELECT VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {big} AND LineNum = 1"));
                var line2 = Id(await Scalar(cs, $"SELECT VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {big} AND LineNum = 2"));

                // a lower quantity keeps the approval; a higher rate asks for it again
                Assert.Equal("ok: PO/0002 changed.", await Save(Item(relay, 20, 180, line1) + "," + Item(ac, 3, 36900, line2), big));
                Assert.Equal(OrderRules.StateOpen, await State(big));
                Assert.Equal("ok: PO/0002 changed: waiting for approval.", await Save(Item(relay, 20, 181, line1) + "," + Item(ac, 3, 36900, line2), big));
                Assert.Equal("ok: PO/0002 approved.",
                    await Answer(cs, $"EXEC fin.sp_Order_Approve @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Approve = 1, @UserId = 1, @IsOwner = 1"));

                // goods received against it (a goods-received line that points at the order line): partly received
                await Exec(cs, $@"DECLARE @s INT = (SELECT TOP 1 SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 12);
INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Amount) VALUES (7, 1, 12, @s, N'GRV/1', 1, '2026-27', '2026-12-26', 0);
INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, Qty, UnitId, Factor, Rate, Taxable, Amount, SourceItemId)
VALUES (SCOPE_IDENTITY(), 7, 1, {relay}, 20, {nos}, 1, 181, 0, 0, {line1}), (IDENT_CURRENT('fin.Voucher'), 7, 2, {ac}, 2, {nos}, 1, 36900, 0, 0, {line2});");
                Assert.Equal(OrderRules.StatePartly, await State(big));
                Assert.Equal(1, Id(await Scalar(cs, "CREATE TABLE #p (VoucherId INT, VoucherNo NVARCHAR(30), VoucherDate DATE, PartyLedgerId INT, PartyName NVARCHAR(150), VoucherItemId INT, LineNum SMALLINT, ItemId INT, ItemName NVARCHAR(200), UnitId INT, UnitSymbol NVARCHAR(20), Factor DECIMAL(18,6), Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), GodownId INT, DueDate DATE, Qty DECIMAL(18,4), Received DECIMAL(18,4), Pending DECIMAL(18,4)); " +
                    $"INSERT INTO #p EXEC fin.sp_Order_PendingLines @CompanyId = 7, @LocationId = 1, @PartyLedgerId = {supplier}; SELECT COUNT(*) FROM #p WHERE VoucherId = {big}")));
                // a received line cannot go below what came, nor be removed
                Assert.Contains("cannot be below what is received (2)", await Save(Item(relay, 20, 181, line1) + "," + Item(ac, 1, 36900, line2), big));
                Assert.Contains("has goods received", await Save(Item(ac, 3, 36900, line2), big));

                // short-close: the pending 1 will not come
                Assert.Equal("Type why the pending quantity will not come.",
                    await Answer(cs, $"EXEC fin.sp_Order_ShortClose @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Reason = N' ', @UserId = 1"));
                Assert.Equal("ok: PO/0002 closed: the pending quantity will not come.",
                    await Answer(cs, $"EXEC fin.sp_Order_ShortClose @CompanyId = 7, @LocationId = 1, @VoucherId = {big}, @Version = {await Version(big)}, @Reason = N'Model discontinued', @UserId = 1"));
                Assert.Equal(OrderRules.StateClosed, await State(big));
                Assert.Equal(1m, Convert.ToDecimal(await Scalar(cs, $"SELECT ClosedQty FROM fin.VoucherItem WHERE VoucherItemId = {line2}")));
                Assert.Equal("A closed order cannot be changed.", await Save(Item(relay, 20, 181, line1) + "," + Item(ac, 3, 36900, line2), big));

                // the list: counts by chip
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Order_List @CompanyId = 7, @LocationId = 1, @Chip = 4, @Today = '2027-01-05'", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("OpenCount")));
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("OverdueCount")));     // PO/0001, due 30-12-2026
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("ClosedCount")));
                    Assert.Equal(2, r.GetInt32(r.GetOrdinal("AllCount")));
                    await r.NextResultAsync();
                    var n = 0; while (await r.ReadAsync()) n++;
                    Assert.Equal(2, n);
                }

                // the history keeps every step
                Assert.Equal(1, Id(await Scalar(cs, $"SELECT COUNT(*) FROM fin.VoucherAudit WHERE VoucherId = {big} AND Snapshot LIKE N'%Short-closed%'")));
                Assert.Equal(1, Id(await Scalar(cs, $"SELECT COUNT(*) FROM fin.VoucherAudit WHERE VoucherId = {big} AND Snapshot LIKE N'%Sent back%'")));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
