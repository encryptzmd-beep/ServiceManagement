using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Purchase Invoice (ProjectDB 96, MainDB 117): the rules, the scripts, and a journey on LocalDB (EZ_LOCALDB_TESTS=1).</summary>
    public class PurchaseInvoiceTests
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

        private static readonly DateTime Today = new(2026, 12, 23);
        private static PurchaseDto Bill(params PurchaseItemDto[] items) => new()
        {
            VoucherDate = Today, PartyLedgerId = 5, PartyRefNo = "KES/2026/1412", PartyRefDate = Today.AddDays(-2), Items = items.ToList(),
        };
        private static PurchaseItemDto Line(int item, decimal qty, decimal rate, decimal disc = 0) => new() { ItemId = item, Qty = qty, Rate = rate, DiscountPct = disc, UnitId = 1 };

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var b = Bill(Line(1, 1, 10)); b.VoucherDate = Today.AddDays(1);
            Assert.Equal("A purchase cannot be on a future date.", PurchaseRules.Prepare(b, Today));
            b = Bill(Line(1, 1, 10)); b.PartyRefNo = " ";
            Assert.Equal("Type the supplier's bill number and date.", PurchaseRules.Prepare(b, Today));
            b = Bill(Line(1, 1, 10)); b.PartyRefDate = Today.AddDays(1);
            Assert.Equal("The bill date cannot be after the voucher date.", PurchaseRules.Prepare(b, Today));
            b = Bill(Line(1, 1, 10)); b.DueDate = Today.AddDays(-5);
            Assert.Equal("The due date is before the bill date.", PurchaseRules.Prepare(b, Today));
            b = Bill(Line(1, 1, 10)); b.PlaceOfSupply = "99";
            Assert.Equal("Place of supply 99 is not a state code.", PurchaseRules.Prepare(b, Today));
            Assert.Equal("Add at least one item.", PurchaseRules.Prepare(Bill(new PurchaseItemDto()), Today));
            Assert.Equal("Line 1: type the quantity.", PurchaseRules.Prepare(Bill(Line(1, 0, 10)), Today));
            b = Bill(Line(1, 1, 10)); b.Charges.Add(new PurchaseChargeDto { LedgerId = 41, Amount = 0 });
            Assert.Equal("Charge 1: type an amount above 0.", PurchaseRules.Prepare(b, Today));
            b = Bill(Line(1, 2, 10)); b.Items[0].Serials = new() { "A1", " a1 " };
            Assert.Equal("Serial number A1 is typed twice.", PurchaseRules.Prepare(b, Today));
            Assert.Null(PurchaseRules.Prepare(Bill(Line(1, 20, 180, 5), new PurchaseItemDto()), Today));
        }

        [Fact]
        public void Charges_are_shared_by_value_and_the_last_line_takes_the_rounding()
        {
            var charges = new List<PurchaseChargeDto> { new() { LedgerId = 41, Amount = 100m, AddToCost = true }, new() { LedgerId = 42, Amount = 10m, AddToCost = false } };
            var r = PurchaseRules.ShareCharges(new[] { 1m, 1m, 1m, 0m }, charges)!.Value;
            Assert.Equal(new[] { 36.66m, 36.66m, 36.68m, 0m }, r.Share);
            Assert.Equal(new[] { 33.33m, 33.33m, 33.34m, 0m }, r.CostShare);
            Assert.Equal(110m, r.Share.Sum());
            Assert.Null(PurchaseRules.ShareCharges(new[] { 0m }, charges));
            Assert.Equal(new[] { 0m }, PurchaseRules.ShareCharges(new[] { 5m }, new List<PurchaseChargeDto>())!.Value.Share);
            Assert.Equal(3420.00m, PurchaseRules.LineValue(20, 180, 5));
        }

        private static GstResultDto Gst(params GstLineResult[] lines)
        {
            var r = new GstResultDto { Lines = lines.ToList(), TaxMode = "CGST + SGST" };
            foreach (var l in lines)
            {
                r.Taxable += l.Taxable;
                if (l.Charged) { r.Cgst += l.Cgst; r.Sgst += l.Sgst; r.Igst += l.Igst; r.Cess += l.Cess; }
                else if (l.ReverseCharge) r.ReverseChargeTax += l.Cgst + l.Sgst + l.Igst + l.Cess;
            }
            r.Tax = r.Cgst + r.Sgst + r.Igst + r.Cess;
            r.Gross = r.Taxable + r.Tax;
            r.Total = Math.Round(r.Gross, 0, MidpointRounding.AwayFromZero);
            r.RoundOff = r.Total - r.Gross;
            return r;
        }

        [Fact]
        public void Apply_posts_a_balanced_bill_with_charges_credit_and_cost()
        {
            // relays 3,420 (18%) + ACs 73,800 (28%), freight 1,200 added to the cost
            var b = Bill(Line(1, 20, 180, 5), Line(2, 2, 36900));
            b.Charges.Add(new PurchaseChargeDto { LedgerId = 41, Amount = 1200, AddToCost = true });
            Assert.Null(PurchaseRules.Prepare(b, Today));
            var values = b.Items.Select(i => PurchaseRules.LineValue(i.Qty, i.Rate, i.DiscountPct)).ToList();
            var (share, cost) = PurchaseRules.ShareCharges(values, b.Charges)!.Value;
            Assert.Equal(1200m, share.Sum());
            var gst = Gst(
                new GstLineResult { Key = "0", Taxable = values[0] + share[0], GstRate = 18, Cgst = 319.74m, Sgst = 319.74m, Charged = true, ItcEligible = true },
                new GstLineResult { Key = "1", Taxable = values[1] + share[1], GstRate = 28, Cgst = 10472.19m, Sgst = 10472.19m, Charged = true, ItcEligible = true });
            var (bill, ledger) = PurchaseRules.Apply(b, gst, values, share, cost, new[] { true, true });
            Assert.Equal(0m, PurchaseRules.Difference(ledger, bill.Total));
            Assert.Equal(77220m, ledger.Single(l => l.LedgerKey == PurchaseRules.ItemsKey).Amount);
            Assert.Equal(1200m, ledger.Single(l => l.LedgerId == 41).Amount);
            Assert.Equal(b.Items[0].Taxable - share[0] + cost[0], b.Items[0].StockValue);
            Assert.Equal(180m, bill.Discount);
            Assert.Equal(1200m, bill.Charges);
            Assert.Equal(bill.Total, b.Items.Sum(i => i.Amount) + bill.RoundOff);
        }

        [Fact]
        public void Apply_books_reverse_charge_as_payable_and_lost_credit_as_cost()
        {
            var b = Bill(Line(1, 1, 5000), Line(2, 1, 1000));
            Assert.Null(PurchaseRules.Prepare(b, Today));
            var values = new List<decimal> { 5000m, 1000m };
            var none = new decimal[2];
            var gst = Gst(
                new GstLineResult { Key = "0", Taxable = 5000, GstRate = 5, Igst = 250, Charged = false, ReverseCharge = true, ItcEligible = true },
                new GstLineResult { Key = "1", Taxable = 1000, GstRate = 18, Cgst = 90, Sgst = 90, Charged = true, ItcEligible = false });
            var (bill, ledger) = PurchaseRules.Apply(b, gst, values, none, none, new[] { false, true });
            Assert.Equal(0m, PurchaseRules.Difference(ledger, bill.Total));
            Assert.Equal(6180m, bill.Total);                                                         // the RCM tax is not paid to the supplier
            Assert.Equal(250m, ledger.Single(l => l.LedgerKey == PurchaseRules.RcmPayable && l.DrCr == "C").Amount);
            Assert.Equal(250m, ledger.Single(l => l.LedgerKey == PurchaseRules.Igst).Amount);       // its credit
            Assert.Equal(6180m, ledger.Single(l => l.LedgerKey == PurchaseRules.ItemsKey).Amount);  // 5,000 + 1,000 + 180 no credit
            Assert.DoesNotContain(ledger, l => l.LedgerKey == PurchaseRules.Cgst);
            Assert.Null(b.Items[0].StockValue);
            Assert.Equal(1180m, b.Items[1].StockValue);
            Assert.Equal(0m, b.Items[0].Igst);                                                       // not charged on the bill
        }

        [Fact]
        public void Json_has_the_names_the_procedure_reads()
        {
            var json = PurchaseRules.ItemsJson(new[] { new PurchaseItemDto { ItemId = 3, Qty = 2, FreeQty = 1, UnitId = 1, Rate = 5, SourceItemId = 9, StockValue = 10, ExpiryDate = new DateTime(2027, 6, 30), Serials = { "S1" } } });
            foreach (var k in new[] { "sourceItemId", "itemId", "godownId", "qty", "freeQty", "unitId", "factor", "rate", "discountPct", "chargeShare", "taxable", "gstRate",
                                      "cgst", "sgst", "igst", "cess", "amount", "stockValue", "batchNo", "expiryDate", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
            Assert.Contains("\"2027-06-30\"", json);
            Assert.Contains("\"ledgerKey\":\"ITEMS\"", PurchaseRules.LedgerJson(new[] { new PurchaseLedgerLine { LedgerKey = "ITEMS", Amount = 1 } }));
            Assert.Contains("\"addToCost\":true", PurchaseRules.ChargesJson(new[] { new PurchaseChargeDto { LedgerId = 1, Amount = 1 } }));
            Assert.Contains("\"hsnCode\":\"8415\"", PurchaseRules.GstJson(new[] { new GstHsnRow { HsnCode = "8415" } }));
            var sql = Project("96_Finance_Purchase_Invoice.sql");
            Assert.Contains("WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), freeQty DECIMAL(18,4)", sql);
            Assert.Contains("WITH (ledgerId INT, ledgerKey VARCHAR(30), drCr CHAR(1), amount DECIMAL(18,2))", sql);
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("96_Finance_Purchase_Invoice.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bDELETE\s+FROM\s+fin\.Voucher\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains("COL_LENGTH('fin.Voucher', 'ItemLedgerId') IS NULL", sql);
            Assert.Contains("IF OBJECT_ID('fin.VoucherCharge') IS NULL", sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            var menu = Main("117_Finance_Purchase_Menu.sql");
            Assert.Contains("/finance/vouchers/purchase", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\96_Finance_Purchase_Invoice.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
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

        private static async Task<string> Answer(string cs, string exec)
        {
            try
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(exec, c) { CommandTimeout = 120 };
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (r.GetBoolean(0) ? "ok: " : "") + r.GetString(1);
            }
            catch (SqlException ex) when (ex.Number == StockRules.RefusalNumber) { return "refused: " + ex.Message; }
        }

        [Fact]
        public async Task On_a_real_database_a_bill_picks_a_grv_and_an_order_and_posts()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZPI_" + Guid.NewGuid().ToString("N")[..8];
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
INSERT INTO dbo.Roles (RoleId, RoleName, CompanyId, IsActive) VALUES (1, N'Admin', 7, 1);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, RoleId) VALUES (1, N'Leo Joseph', 7, 1, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql",
                                          "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql", "71_Finance_Custom_Fields.sql",
                                          "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "85_Finance_Hsn_Own_List.sql", "86_Finance_Items.sql",
                                          "88_Finance_Stock_Openings.sql", "89_Finance_Gst_Engine.sql", "93_Finance_Stock_Engine.sql", "94_Finance_Purchase_Order.sql",
                                          "95_Finance_Goods_Received.sql" })
                    await Exec(cs, Project(s));
                await Exec(cs, Project("96_Finance_Purchase_Invoice.sql"));
                await Exec(cs, Project("96_Finance_Purchase_Invoice.sql"));   // twice: safe to re-run
                await Exec(cs, @"EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_EnsureGodownDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;");
                int Id(object? o) => Convert.ToInt32(o);
                var creditors = Id(await Scalar(cs, "SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Creditors'"));
                var expenses = Id(await Scalar(cs, "SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Direct Expenses'"));
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsBillWise, CreditDays) VALUES (7, {creditors}, N'Kerala Electricals Supply', 1, 30), (7, {creditors}, N'Anand Hardware Stores', 0, 0);
                                  INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {expenses}, N'Freight Inward');");
                var supplier = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Kerala Electricals Supply'"));
                var other = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Anand Hardware Stores'"));
                var freight = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Freight Inward'"));
                var purchase = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'PURCHASE'"));
                await Exec(cs, @"DECLARE @nos INT = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS');
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId) VALUES (7, 1, N'Compressor relay', 'CR-220', @nos);
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId, TrackSerial) VALUES (7, 1, N'Split AC 1.5 T', 'SAC-15', @nos, 1);");
                var relay = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'CR-220'"));
                var ac = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'SAC-15'"));
                var nos = Id(await Scalar(cs, "SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS'"));
                var poSeries = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 10 AND IsDefault = 1"));
                var grvSeries = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 12 AND IsDefault = 1"));
                var series = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 2 AND IsDefault = 1"));
                var godown = Id(await Scalar(cs, "SELECT TOP 1 GodownId FROM fin.Godown WHERE CompanyId = 7 AND LocationId = 1 ORDER BY GodownId"));

                // an order of 4 ACs and 20 relays; a GRV of 2 ACs at 36,900
                string PoItem(int item, decimal qty, decimal rate) =>
                    $"{{\"voucherItemId\":0,\"itemId\":{item},\"qty\":{qty},\"unitId\":{nos},\"factor\":1,\"rate\":{rate},\"discountPct\":0,\"taxable\":{qty * rate},\"amount\":{qty * rate}}}";
                Assert.Equal("ok: PO/0001 saved.", await Answer(cs, $"EXEC fin.sp_Order_Save @CompanyId = 7, @LocationId = 1, @SeriesId = {poSeries}, @VoucherDate = '2026-12-15', " +
                    $"@PeriodKey = '2026-27', @Template = N'PO/{{N}}', @PartyLedgerId = {supplier}, @DueDate = '2026-12-30', @Items = N'[{PoItem(ac, 4, 36900)},{PoItem(relay, 20, 150)}]', @UserId = 1"));
                var poAc = Id(await Scalar(cs, $"SELECT x.VoucherItemId FROM fin.VoucherItem x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId WHERE v.VoucherNo = 'PO/0001' AND x.ItemId = {ac}"));
                var poRelay = Id(await Scalar(cs, $"SELECT x.VoucherItemId FROM fin.VoucherItem x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId WHERE v.VoucherNo = 'PO/0001' AND x.ItemId = {relay}"));
                Assert.Equal("ok: GRN/0001 saved: the stock is in.", await Answer(cs, $"EXEC fin.sp_Grv_Save @CompanyId = 7, @LocationId = 1, @SeriesId = {grvSeries}, " +
                    $"@VoucherDate = '2026-12-20', @PeriodKey = '2026-27', @Template = N'GRN/{{N}}', @PartyLedgerId = {supplier}, @GodownId = {godown}, " +
                    $"@Items = N'[{{\"sourceItemId\":{poAc},\"itemId\":{ac},\"qty\":2,\"unitId\":{nos},\"factor\":1,\"rate\":36900,\"taxable\":73800,\"serials\":[\"LG1\",\"LG2\"]}}]', @UserId = 1"));
                var grv = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'GRN/0001'"));
                var grvAc = Id(await Scalar(cs, $"SELECT VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {grv}"));

                // the bill (no GST: a plain example): 2 ACs from the GRV at 37,000, 10 relays from the order + 1 free, freight 220 added to the cost
                string Item(int item, decimal qty, decimal rate, int source, decimal share, decimal free = 0) =>
                    $"{{\"sourceItemId\":{source},\"itemId\":{item},\"qty\":{qty},\"freeQty\":{free},\"unitId\":{nos},\"factor\":1,\"rate\":{rate},\"chargeShare\":{share}," +
                    $"\"taxable\":{qty * rate + share},\"amount\":{qty * rate + share},\"stockValue\":{qty * rate + share},\"godownId\":{godown},\"serials\":[]}}";
                var items = Item(ac, 2, 37000, grvAc, 218.81m) + "," + Item(relay, 10, 150, poRelay, 1.19m, 1);
                string Ledger(decimal items, decimal charge) => $"[{{\"ledgerKey\":\"ITEMS\",\"drCr\":\"D\",\"amount\":{items}}},{{\"ledgerId\":{freight},\"drCr\":\"D\",\"amount\":{charge}}}]";
                Task<string> Save(string lines, decimal amount, string ledger, int id = 0, string billNo = "KES/2026/1412", int party = 0, int confirm = 0, string date = "2026-12-23")
                    => Answer(cs, $"DECLARE @v BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}); " +
                                  $"EXEC fin.sp_Purchase_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = @v, @SeriesId = {series}, @VoucherDate = '{date}', " +
                                  $"@PeriodKey = '2026-27', @Template = N'PI/{{N}}', @PartyLedgerId = {(party == 0 ? supplier : party)}, @PartyRefNo = N'{billNo}', " +
                                  $"@PartyRefDate = '2026-12-21', @GodownId = {godown}, @Amount = {amount}, @Items = N'{"[" + lines + "]"}', " +
                                  $"@Charges = N'[{{\"ledgerId\":{freight},\"amount\":220,\"addToCost\":true}}]', @Ledger = N'{ledger}', @ConfirmDuplicate = {confirm}, @UserId = 1");
                Task<decimal> Stock(int item) => Scalar(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND ItemId = {item}").ContinueWith(t => Convert.ToDecimal(t.Result));
                Task<decimal> GrvValue() => Scalar(cs, $"SELECT SUM(Value) FROM fin.StockMove WHERE SourceKind = 1 AND SourceId = {grv}").ContinueWith(t => Convert.ToDecimal(t.Result));

                // refusals
                Assert.Equal("Line 1 bills 3 of Split AC 1.5 T but GRN/0001 has only 2 not billed.",
                    await Save(Item(ac, 3, 37000, grvAc, 0), 111000, Ledger(110780, 220)));
                Assert.Equal("Line 1: GRN/0001 is of another supplier.", await Save(Item(ac, 2, 37000, grvAc, 0), 74000, Ledger(73780, 220), party: other));
                Assert.StartsWith("Debit and credit must be equal", await Save(items, 75720, Ledger(75500, 200)));
                Assert.Equal("The bill date cannot be after the voucher date.", await Save(items, 75720, Ledger(75500, 220), date: "2026-12-19"));

                Assert.Equal("ok: PI/0001 saved.", await Save(items, 75720, Ledger(75500, 220)));
                var pi = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'PI/0001'"));
                Assert.Equal(GrvRules.StateBilled, Convert.ToByte(await Scalar(cs, $"SELECT fin.fn_GrvState({grv})")));
                Assert.Equal(2m, await Stock(ac));           // not twice
                Assert.Equal(11m, await Stock(relay));       // 10 + 1 free, from the order line
                Assert.Equal(74218.81m, await GrvValue());   // the GRV takes the bill's value
                Assert.Equal(10m, Convert.ToDecimal(await Scalar(cs, $"SELECT fin.fn_OrderLineReceived({poRelay})")));
                Assert.Equal(0m, Convert.ToDecimal(await Scalar(cs, $"SELECT SUM(Debit) - SUM(Credit) FROM fin.Posting WHERE VoucherId = {pi}")));
                Assert.Equal(75720m, Convert.ToDecimal(await Scalar(cs, $"SELECT Credit FROM fin.Posting WHERE VoucherId = {pi} AND LedgerId = {supplier}")));
                Assert.Equal(75500m, Convert.ToDecimal(await Scalar(cs, $"SELECT Debit FROM fin.Posting WHERE VoucherId = {pi} AND LedgerId = {purchase}")));
                Assert.Equal("KES/2026/1412|2027-01-20", (string)(await Scalar(cs, $"SELECT RefNo + '|' + CONVERT(CHAR(10), DueDate, 23) FROM fin.BillAllocation WHERE VoucherId = {pi} AND AllocType = 2"))!);
                Assert.Equal(75720m, Convert.ToDecimal(await Scalar(cs, $"SELECT Credit FROM fin.LedgerMonthBalance WHERE CompanyId = 7 AND LedgerId = {supplier} AND Ym = 202612")));

                // the same bill number again: asked first, then saved with the voucher number in the bill reference
                Assert.Equal("Bill KES/2026/1412 of Kerala Electricals Supply is already entered as PI/0001 on 23-12-2026. Save anyway?",
                    await Save(Item(relay, 2, 150, 0, 0), 300, "[{\"ledgerKey\":\"ITEMS\",\"drCr\":\"D\",\"amount\":300}]"));
                Assert.Equal("ok: PI/0002 saved.", await Save(Item(relay, 2, 150, 0, 0), 300, "[{\"ledgerKey\":\"ITEMS\",\"drCr\":\"D\",\"amount\":300}]", confirm: 1));
                var pi2 = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'PI/0002'"));
                Assert.Equal("KES/2026/1412 · PI/0002", (string)(await Scalar(cs, $"SELECT RefNo FROM fin.BillAllocation WHERE VoucherId = {pi2}"))!);
                Assert.Equal(13m, await Stock(relay));

                // a change: the ACs at 36,900 again; the GRV value follows
                var items2 = Item(ac, 2, 36900, grvAc, 218.81m) + "," + Item(relay, 10, 150, poRelay, 1.19m, 1);
                Assert.Equal("ok: PI/0001 changed.", await Save(items2, 75520, Ledger(75300, 220), pi, confirm: 1));
                Assert.Equal(74018.81m, await GrvValue());
                Assert.Equal(75520m, Convert.ToDecimal(await Scalar(cs, $"SELECT Credit FROM fin.LedgerMonthBalance WHERE CompanyId = 7 AND LedgerId = {supplier} AND Ym = 202612")) - 300m);

                // the list and the GRV's bills
                Assert.Equal("PI/0001", (string)(await Scalar(cs, $"CREATE TABLE #b (VoucherId INT, VoucherNo NVARCHAR(30), VoucherDate DATE); INSERT INTO #b EXEC fin.sp_Grv_Bills @CompanyId = 7, @VoucherId = {grv}; SELECT TOP 1 VoucherNo FROM #b"))!);

                // a payment settles part of the bill: cancel is refused
                await Exec(cs, $@"INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Amount)
SELECT 7, 1, 4, SeriesId, N'PV/0009', 9, '2026-27', '2026-12-23', 1000 FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 4 AND IsDefault = 1;
INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefDate, AgainstAllocationId, DrCr, Amount)
SELECT 7, 1, SCOPE_IDENTITY(), 2, {supplier}, 1, '2026-12-23', AllocationId, 'D', 1000 FROM fin.BillAllocation WHERE VoucherId = {pi};");
                string Cancel(int id, string reason) => $"DECLARE @v BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}); " +
                    $"EXEC fin.sp_Purchase_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = @v, @Reason = N'{reason}', @UserId = 1";
                Assert.Equal("KES/2026/1412 is settled by PV/0009. Cancel that first.", await Answer(cs, Cancel(pi, "Wrong rate")));
                Assert.Equal("The bill is settled by PV/0009 for 1,000.00: the amount cannot go below that.",
                    await Save(Item(relay, 1, 150, 0, 0), 150, "[{\"ledgerKey\":\"ITEMS\",\"drCr\":\"D\",\"amount\":150}]", pi, confirm: 1));
                await Exec(cs, "DELETE FROM fin.BillAllocation WHERE AllocType = 1; DELETE FROM fin.Voucher WHERE VoucherNo = N'PV/0009';");

                // cancel: postings, bill and stock out; the GRV is not billed again, at its own value
                Assert.Equal("ok: PI/0001 cancelled: its postings and stock are taken out.", await Answer(cs, Cancel(pi, "Wrong rate")));
                Assert.Equal(GrvRules.StateNotBilled, Convert.ToByte(await Scalar(cs, $"SELECT fin.fn_GrvState({grv})")));
                Assert.Equal(73800m, await GrvValue());
                Assert.Equal(2m, await Stock(ac));
                Assert.Equal(2m, await Stock(relay));
                Assert.Equal(0, Id(await Scalar(cs, $"SELECT COUNT(*) FROM fin.Posting WHERE VoucherId = {pi}")));
                Assert.Equal(0, Id(await Scalar(cs, $"SELECT COUNT(*) FROM fin.BillAllocation WHERE VoucherId = {pi}")));
                Assert.Equal(0m, Convert.ToDecimal(await Scalar(cs, $"SELECT fin.fn_OrderLineReceived({poRelay})")));
                Assert.Equal("A cancelled purchase cannot be changed.", await Save(items, 75720, Ledger(75500, 220), pi));

                // open lines: the GRV line again, then the order lines not received
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_Purchase_OpenLines @CompanyId = 7, @LocationId = 1, @PartyLedgerId = {supplier}", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var rows = new List<string>();
                    while (await r.ReadAsync()) rows.Add($"{r.GetInt32(0)}:{r.GetString(r.GetOrdinal("ItemName"))}:{r.GetDecimal(r.GetOrdinal("OpenQty")):0.##}");
                    Assert.Equal(new[] { "12:Split AC 1.5 T:2", "10:Split AC 1.5 T:2", "10:Compressor relay:20" }, rows.ToArray());
                }
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
