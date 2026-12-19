using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Customer ledgers (F1.7): one ledger per customer, kept up to date from the customer (script 66).</summary>
    public class FinanceCustomerLedgerTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        // ── rules ──

        private static LedgerDto Linked() => new()
        {
            LedgerId = 31, CustomerId = 77, Name = "Rahul Nair", PartyRole = 1, GroupId = 27, Mobile = "9847014821", Email = "rahul@example.invalid",
            Address = "Edappally, Kochi", Pin = "682024", GSTIN = "27AAPFU0939F1ZV", StateCode = "27", PAN = "AAPFU0939F", GstRegType = 1,
        };

        [Fact]
        public void A_customer_ledger_keeps_the_contact_fields_of_the_customer_and_its_link()
        {
            var old = Linked();
            var dto = new LedgerDto
            {
                LedgerId = 31, Name = "Rahul Nair Edappally", PartyRole = 1, GroupId = 27, Mobile = "9000000000", Email = "x@y.in", Address = "Other",
                Pin = "600001", GSTIN = null, StateCode = "33", PAN = null, GstRegType = 3, CreditDays = 30,
            };
            Assert.Null(LedgerRules.CustomerLinkProblem(old, dto, LedgerKind.Party));
            Assert.Equal(77, dto.CustomerId);
            Assert.Equal("9847014821", dto.Mobile);
            Assert.Equal("rahul@example.invalid", dto.Email);
            Assert.Equal("Edappally, Kochi", dto.Address);
            Assert.Equal("682024", dto.Pin);
            Assert.Equal("27AAPFU0939F1ZV", dto.GSTIN);
            Assert.Equal("27", dto.StateCode);
            Assert.Equal(1, dto.GstRegType);                   // the customer has a GSTIN: stays registered
            Assert.Equal("Rahul Nair Edappally", dto.Name);    // the name and the credit fields are the user's
            Assert.Equal(30, dto.CreditDays);
            Assert.Null(LedgerRules.Prepare(dto, LedgerKind.Party));
        }

        [Fact]
        public void A_customer_ledger_stays_a_party_and_an_ordinary_ledger_gets_no_link()
        {
            Assert.Equal("A customer's ledger stays under a party group such as Sundry Debtors.",
                LedgerRules.CustomerLinkProblem(Linked(), new LedgerDto { Name = "x" }, LedgerKind.Bank));
            var plain = new LedgerDto { Name = "Kerala Electricals", CustomerId = 5 };          // sent by a client: ignored
            Assert.Null(LedgerRules.CustomerLinkProblem(new LedgerDto { LedgerId = 9 }, plain, LedgerKind.Party));
            Assert.Null(plain.CustomerId);
            var fresh = new LedgerDto { Name = "New", CustomerId = 5 };
            Assert.Null(LedgerRules.CustomerLinkProblem(null, fresh, LedgerKind.Party));
            Assert.Null(fresh.CustomerId);
            // no GSTIN on the customer: a registered choice falls back to unregistered
            var old = Linked(); old.GSTIN = null; old.GstRegType = 4; old.PAN = null;
            var dto = new LedgerDto { Name = "Rahul Nair", PartyRole = 1, GstRegType = 1 };
            LedgerRules.CustomerLinkProblem(old, dto, LedgerKind.Party);
            Assert.Equal(4, dto.GstRegType);
            // a wrong GSTIN on the customer is sent back to Customers, not hidden
            var wrong = Linked(); wrong.GSTIN = "27AAPFU0939F1ZX";
            Assert.Contains("Correct it in Customers", LedgerRules.CustomerLinkProblem(wrong, new LedgerDto { Name = "Rahul Nair", PartyRole = 1 }, LedgerKind.Party));
        }

        // ── script ──

        [Fact]
        public void Script_66_only_adds_and_the_trigger_never_stops_a_customer_save()
        {
            var sql = Script("66_Finance_Customer_Ledgers.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+|TRUNCATE|ALTER\s+TABLE\s+\S+\s+DROP)", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s+\[", sql);
            Assert.DoesNotMatch(@"(?im)^\s*DELETE\s", sql);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Ledger_Customer'", sql);
            Assert.Contains("WHERE CustomerId IS NOT NULL", sql);
            foreach (Match m in Regex.Matches(sql, @"(?m)^CREATE\s+(\w+\s+)*(PROCEDURE|FUNCTION|TRIGGER)\b"))
                Assert.StartsWith("CREATE OR ALTER", m.Value);

            var trigger = sql[sql.IndexOf("CREATE OR ALTER TRIGGER dbo.trg_Customers_FinanceLedger", StringComparison.Ordinal)..];
            Assert.Contains("AFTER UPDATE", trigger);
            Assert.DoesNotMatch(@"(?i)\b(RAISERROR|THROW|ROLLBACK)\b", trigger);
            Assert.Contains("x.LedgerId <> r.LedgerId", trigger);    // a taken name is never used
            // the procedures stay inside the tenant
            foreach (var proc in new[] { "fin.sp_CustomerLedger_Summary", "fin.sp_CustomerLedger_Sync", "fin.sp_CustomerLedger_Create", "fin.sp_CustomerLedger_Get" })
                Assert.Matches(@"CREATE OR ALTER PROCEDURE " + Regex.Escape(proc) + @"\s+@CompanyId\s+INT", sql);
            Assert.Contains("ISNULL(c.CompanyId, @CompanyId) = @CompanyId", sql);
        }

        // ── the API ──

        [Fact]
        public void Create_needs_create_on_ledgers_and_create_ledgers_is_for_the_owner()
        {
            var type = typeof(FinanceLedgersController);
            var create = type.GetMethod(nameof(FinanceLedgersController.CreateCustomerLedger))!;
            var need = create.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal("/finance/masters/ledgers", need.MenuPath);
            Assert.Equal(MenuRightKind.Create, need.Right);
            Assert.Equal("customer-ledgers/sync", type.GetMethod(nameof(FinanceLedgersController.SyncCustomerLedgers))!.GetCustomAttribute<HttpPostAttribute>()!.Template);
            var controller = Source("EncryptzAPI", "Controllers", "FinanceLedgersController.cs");
            var sync = controller[controller.IndexOf("public async Task<IActionResult> SyncCustomerLedgers", StringComparison.Ordinal)..];
            Assert.Contains("ModuleAccess.IsCompanyAdminRole", sync[..400]);
            foreach (var p in create.GetParameters())
                Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{create.Name} takes '{p.Name}'");
        }

        [Fact]
        public void The_customers_page_reaches_finance_with_its_sales_token_and_finance_rights_decide()
        {
            // the Customers page runs with a Sales token: a Finance-only endpoint refuses it (ModuleBoundaryFilter)
            var type = typeof(CustomerFinanceController);
            var route = type.GetCustomAttribute<RouteAttribute>()!.Template;
            Assert.Equal("api/party-finance", route);
            // not "api/sa…" (the platform console's prefix) and not "api/customer…" (the UI sends the customer-portal token there)
            Assert.False(route.StartsWith("api/sa", StringComparison.OrdinalIgnoreCase));
            Assert.False(route.StartsWith("api/customer", StringComparison.OrdinalIgnoreCase));
            var module = type.GetCustomAttribute<AppModuleAttribute>()!;
            Assert.True(module.Accepts("SALES"));
            Assert.True(module.Accepts("ACCOUNTS"));
            Assert.False(module.Accepts("SERVICE"));
            Assert.NotNull(type.GetCustomAttribute<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>());

            var get = type.GetMethod(nameof(CustomerFinanceController.Get))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(("/finance/masters/ledgers", MenuRightKind.View), (get.MenuPath, get.Right));
            var create = type.GetMethod(nameof(CustomerFinanceController.CreateLedger))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(("/finance/masters/ledgers", MenuRightKind.Create), (create.MenuPath, create.Right));
            // the rights are judged in Finance, whatever token the page has
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(get.MenuPath));
            // the status never refuses; it reads the Finance switch and the Finance rights
            Assert.Null(type.GetMethod(nameof(CustomerFinanceController.Status))!.GetCustomAttribute<MenuRightAttribute>());
            var source = Source("EncryptzAPI", "Controllers", "CustomerFinanceController.cs");
            Assert.Contains("\"Finance.Enabled\") == \"1\"", source);
            Assert.Contains("rights.OutsidePlan.Contains(key)", source);
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_customers_get_one_ledger_that_follows_them()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFC_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
            async Task Exec(string connection, string sql)
            {
                await using var c = new SqlConnection(connection);
                await c.OpenAsync();
                foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
                {
                    await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 120 };
                    await cmd.ExecuteNonQueryAsync();
                }
            }
            async Task<object?> Scalar(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                return await cmd.ExecuteScalarAsync();
            }
            async Task<Dictionary<string, object?>> Row(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return Enumerable.Range(0, r.FieldCount).ToDictionary(r.GetName, i => r.IsDBNull(i) ? null : r.GetValue(i));
            }
            async Task<string?> Ledger(int customer, string column = "Name")
                => (await Scalar($"SELECT {column} FROM fin.Ledger WHERE CustomerId = {customer}")) is { } v and not DBNull ? v.ToString()!.Trim() : null;

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Customers (CustomerId INT IDENTITY PRIMARY KEY, UserId INT NOT NULL DEFAULT 0, CustomerName NVARCHAR(150) NOT NULL, Address NVARCHAR(500) NULL,
                            City NVARCHAR(100) NULL, [State] NVARCHAR(100) NULL, PinCode NVARCHAR(10) NULL, MobileNumber NVARCHAR(20) NOT NULL,
                            Email NVARCHAR(150) NULL, IsActive BIT NOT NULL DEFAULT 1, CompanyId INT NULL, ProjectId INT NOT NULL DEFAULT 1,
                            LocationId INT NOT NULL DEFAULT 1, GSTIN NVARCHAR(20) NULL);
CREATE TABLE dbo.SalesOrders (SalesOrderId INT IDENTITY PRIMARY KEY, CustomerId INT NOT NULL, IsActive BIT NOT NULL DEFAULT 1);
GO
CREATE SCHEMA crm;
GO
CREATE TABLE crm.Leads (LeadId INT IDENTITY PRIMARY KEY, CustomerId INT NULL);
CREATE TABLE crm.Quotations (QuotationId INT IDENTITY PRIMARY KEY, LeadId INT NOT NULL);
GO
CREATE FUNCTION dbo.fn_MobileKey (@Mobile NVARCHAR(50)) RETURNS NVARCHAR(20) WITH SCHEMABINDING AS
BEGIN
    DECLARE @d NVARCHAR(50) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(@Mobile, N''))), N' ', N''), N'-', N''), N'+', N''), N'(', N''), N')', N''), N'.', N'');
    RETURN RIGHT(@d, 10);
END
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant');
INSERT INTO dbo.Customers (CustomerName, Address, City, [State], PinCode, MobileNumber, Email, CompanyId, GSTIN) VALUES
    (N'ABC Hospital', N'NH 544', N'Thrissur', N'Kerala', N'680001', N'+91 94460-22310', N'accounts@abc.example.invalid', 7, N'32aabcm1234f1z5'),  -- 1 order
    (N'Rahul Nair', N'Kakkanad', N'Kochi', N'Kerala', N'682030', N'9895030117', NULL, 7, NULL),                                          -- 2 quotation
    (N'Rahul Nair', N'Edappally', N'Kochi', N'Kerala', N'682024', N'9847014821', NULL, 7, NULL),                                         -- 3 order, same name
    (N'Meera Pillai', NULL, N'Kollam', N'Kerala', NULL, N'9447155620', NULL, 7, NULL),                                                   -- 4 portal only
    (N'Fathima Traders', NULL, N'Calicut', N'Kerala', NULL, N'9400011122', NULL, 8, NULL);                                               -- 5 other tenant
INSERT INTO dbo.SalesOrders (CustomerId) VALUES (1), (3), (5);
INSERT INTO crm.Leads (CustomerId) VALUES (2);
INSERT INTO crm.Quotations (LeadId) VALUES (1);");
                await Exec(cs, Script("62_Finance_Foundation.sql"));
                await Exec(cs, Script("63_Finance_Ledgers.sql"));
                await Exec(cs, Script("64_Finance_Openings.sql"));
                await Exec(cs, Script("66_Finance_Customer_Ledgers.sql"));
                await Exec(cs, Script("66_Finance_Customer_Ledgers.sql"));   // twice: safe to re-run

                // before: three billing customers, two can be made (one Rahul Nair waits for the other)
                var s = await Row("EXEC fin.sp_CustomerLedger_Summary @CompanyId = 7");
                Assert.Equal(4, Convert.ToInt32(s["Customers"]));
                Assert.Equal(2, Convert.ToInt32(s["Ready"]));
                Assert.Equal(1, Convert.ToInt32(s["OnFirstUse"]));

                var sync = await Row("EXEC fin.sp_CustomerLedger_Sync @CompanyId = 7, @UserId = 5");
                Assert.Equal(2, Convert.ToInt32(sync["Id"]));
                Assert.Equal("ABC Hospital", await Ledger(1));
                Assert.Equal("32AABCM1234F1Z5", await Ledger(1, "GSTIN"));
                Assert.Equal("AABCM1234F", await Ledger(1, "PAN"));
                Assert.Equal("9446022310", await Ledger(1, "Mobile"));
                Assert.Equal("NH 544, Thrissur", await Ledger(1, "Address"));
                Assert.Equal("Sundry Debtors", (await Scalar("SELECT g.Name FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CustomerId = 1"))?.ToString());
                Assert.Equal("Rahul Nair", await Ledger(2));
                Assert.Null(await Ledger(3));                           // same name: waits for the user
                Assert.Null(await Ledger(4));                           // portal only: on first use
                Assert.Null(await Ledger(5));                           // another tenant
                Assert.Equal(2, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Ledger' AND Action = 'C'")));

                // again: nothing new, and the clash is listed with who has the name
                Assert.Equal(0, Convert.ToInt32((await Row("EXEC fin.sp_CustomerLedger_Sync @CompanyId = 7, @UserId = 5"))["Id"]));
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_CustomerLedger_Summary @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    await r.ReadAsync();
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("NeedName")));
                    await r.NextResultAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.Equal(3, r.GetInt32(r.GetOrdinal("CustomerId")));
                    Assert.Equal("customer", r.GetString(r.GetOrdinal("TakenByKind")));
                    Assert.Equal("Kochi", r.GetString(r.GetOrdinal("TakenByCity")));
                }

                // one customer: a taken name is refused with who has it, the user's name is used, a second ask returns the same ledger
                var taken = await Row("EXEC fin.sp_CustomerLedger_Create @CompanyId = 7, @CustomerId = 3, @UserId = 5");
                Assert.False(Convert.ToBoolean(taken["Success"]));
                Assert.True(Convert.ToBoolean(taken["NameTaken"]));
                Assert.Contains("another customer", taken["TakenBy"]!.ToString());
                var made = await Row("EXEC fin.sp_CustomerLedger_Create @CompanyId = 7, @CustomerId = 3, @Name = N'Rahul Nair Edappally', @UserId = 5");
                Assert.True(Convert.ToBoolean(made["Success"]));
                var again = await Row("EXEC fin.sp_CustomerLedger_Create @CompanyId = 7, @CustomerId = 3, @Name = N'Other', @UserId = 5");
                Assert.Equal(made["Id"], again["Id"]);
                Assert.False(Convert.ToBoolean((await Row("EXEC fin.sp_CustomerLedger_Create @CompanyId = 7, @CustomerId = 5, @UserId = 5"))["Success"]));  // other tenant
                Assert.True(Convert.ToBoolean((await Row("EXEC fin.sp_CustomerLedger_Create @CompanyId = 7, @CustomerId = 4, @UserId = 5"))["Success"]));  // first use
                Assert.Equal("10", await Ledger(4, "LEN(ISNULL(Mobile, ''))"));

                // a customer save: the contact follows; the name follows only while the ledger has the old customer name and the new one is free
                await Exec(cs, "UPDATE dbo.Customers SET MobileNumber = N'9847000001', GSTIN = NULL, CustomerName = N'ABC Hospitals' WHERE CustomerId = 1");
                Assert.Equal("ABC Hospitals", await Ledger(1));
                Assert.Equal("9847000001", await Ledger(1, "Mobile"));
                Assert.Null(await Ledger(1, "GSTIN"));
                Assert.Equal("3", await Ledger(1, "GstRegType"));
                await Exec(cs, "UPDATE dbo.Customers SET CustomerName = N'Rahul K Nair' WHERE CustomerId = 3");
                Assert.Equal("Rahul Nair Edappally", await Ledger(3));         // the user's own name stays
                await Exec(cs, "UPDATE dbo.Customers SET CustomerName = N'Rahul Nair Edappally' WHERE CustomerId = 2");
                Assert.Equal("Rahul Nair", await Ledger(2));                   // taken by another ledger: kept, and the save went through
                Assert.Equal("Rahul Nair Edappally", (await Scalar("SELECT CustomerName FROM dbo.Customers WHERE CustomerId = 2"))?.ToString());
                await Exec(cs, "UPDATE dbo.Customers SET City = City");        // nothing changed: no audit row
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Ledger' AND Action = 'U'")));

                // the Finance tab: the ledger and its openings per branch
                await Exec(cs, "INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr) SELECT LedgerId, 1, 7, 48500, 'D' FROM fin.Ledger WHERE CustomerId = 1");
                var tab = await Row("EXEC fin.sp_CustomerLedger_Get @CompanyId = 7, @CustomerId = 1");
                Assert.Equal(48500m, Convert.ToDecimal(tab["Balance"]));
                Assert.Equal("Sundry Debtors", tab["GroupName"]);
                var form = await Row($"EXEC fin.sp_Ledger_Get @CompanyId = 7, @LedgerId = {made["Id"]}");
                Assert.Equal("Rahul K Nair", form["CustomerName"]);

                // one ledger per customer, enforced by the index
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "UPDATE fin.Ledger SET CustomerId = 1 WHERE CustomerId = 2"));
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
