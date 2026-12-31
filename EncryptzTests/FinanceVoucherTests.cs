using System.Data;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The voucher shell and Journal (page 9): the engine of ProjectDB 72 and the menu of MainDB 95;
    /// Contra and the instrument of a bank line (page 10): ProjectDB 73 and MainDB 96;
    /// Receipt and bill-wise allocation (page 11): ProjectDB 74 and MainDB 97.</summary>
    public class FinanceVoucherTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static VoucherLineDto Line(int ledger, string drCr, decimal amount, string? note = null) => new() { LedgerId = ledger, DrCr = drCr, Amount = amount, LineNarration = note };

        private static VoucherDto Journal(params VoucherLineDto[] lines)
            => new() { VoucherTypeId = 5, SeriesId = 1, VoucherDate = new DateTime(2026, 12, 20), Lines = lines.ToList() };

        // ── rules ──

        [Fact]
        public void A_journal_must_balance_and_have_two_real_lines()
        {
            var ok = Journal(Line(1, "d", 25000, "  Koratty shop rent "), Line(2, "D", 4350), Line(3, "C", 29350), new VoucherLineDto());
            ok.Narration = "  Rent and electricity  ";
            Assert.Null(VoucherRules.Prepare(ok));
            Assert.Equal(3, ok.Lines.Count);                                   // the empty line on the screen is dropped
            Assert.Equal(new[] { 1, 2, 3 }, ok.Lines.Select(l => l.LineNum));
            Assert.Equal(("D", "Koratty shop rent", "Rent and electricity", 29350m), (ok.Lines[0].DrCr, ok.Lines[0].LineNarration, ok.Narration, ok.Amount));

            Assert.Equal("Debit and credit must be equal: difference 4,350.00 Dr.", VoucherRules.Prepare(Journal(Line(1, "D", 29350), Line(2, "C", 25000))));
            Assert.Equal("Debit and credit must be equal: difference 1,00,000.00 Cr.", VoucherRules.Prepare(Journal(Line(1, "D", 100), Line(2, "C", 100100))));
            Assert.Equal("Enter at least two lines.", VoucherRules.Prepare(Journal(Line(1, "D", 100))));
            Assert.Equal("Line 2: choose a ledger.", VoucherRules.Prepare(Journal(Line(1, "D", 100), Line(0, "C", 100))));
            Assert.Equal("Line 1: choose Dr or Cr.", VoucherRules.Prepare(Journal(Line(1, "X", 100), Line(2, "C", 100))));
            Assert.Equal("Line 1: enter an amount above zero.", VoucherRules.Prepare(Journal(Line(1, "D", -5), Line(2, "C", 100))));
            Assert.Equal("Line 1: at most 2 decimals.", VoucherRules.Prepare(Journal(Line(1, "D", 1.005m), Line(2, "C", 1.005m))));
            Assert.Contains("at most 100 lines", VoucherRules.Prepare(Journal(Enumerable.Range(1, 101).Select(i => Line(i, i % 2 == 0 ? "C" : "D", 10)).ToArray())));
            var noDate = Journal(Line(1, "D", 1), Line(2, "C", 1));
            noDate.VoucherDate = null;
            Assert.Equal("Enter the date.", VoucherRules.Prepare(noDate));
            var badNo = Journal(Line(1, "D", 1), Line(2, "C", 1));
            badNo.ManualNo = "JV 12";
            Assert.Contains("letters, digits", VoucherRules.Prepare(badNo));
        }

        [Fact]
        public void The_number_comes_from_the_series_and_its_period()
        {
            var s = new VoucherSeriesRow { SeriesId = 4, PrefixText = "JV", Separator = "/", FyFormat = 1, Digits = 4, StartNo = 1, RestartOn = 1, PartOrder = "P,B,Y,M,N,S" };
            var dec = new DateTime(2026, 12, 20);
            Assert.Equal("2026-27", VoucherRules.PeriodKey(1, dec));
            Assert.Equal("2026-27", VoucherRules.PeriodKey(1, new DateTime(2027, 3, 31)));
            Assert.Equal("2027-28", VoucherRules.PeriodKey(1, new DateTime(2027, 4, 1)));
            Assert.Equal("2026-12", VoucherRules.PeriodKey(2, dec));
            Assert.Equal("ALL", VoucherRules.PeriodKey(0, dec));
            Assert.Equal("JV/26-27/{N}", FinanceRules.NumberTemplate(VoucherRules.FormatOf(s, dec), dec));
            Assert.Equal("JV/26-27/0012", VoucherRules.NextNo(s, new[] { new SeriesCounterRow { SeriesId = 4, PeriodKey = "2026-27", LastNo = 11 } }, dec));
            Assert.Equal("JV/27-28/0001", VoucherRules.NextNo(s, new[] { new SeriesCounterRow { SeriesId = 4, PeriodKey = "2026-27", LastNo = 11 } }, new DateTime(2027, 4, 2)));
            Assert.Equal("JV/26-27/0001", FinanceRules.FormatNumber(VoucherRules.FormatOf(s, dec), 1, dec));   // the same look as Finance Settings › Numbering
        }

        [Fact]
        public void A_new_voucher_starts_on_today_or_the_last_date_used_never_before_the_books()
        {
            var today = new DateTime(2026, 12, 20);
            Assert.Equal(today, VoucherRules.DefaultDate("Today", new DateTime(2026, 12, 2), today, null));
            Assert.Equal(new DateTime(2026, 12, 2), VoucherRules.DefaultDate("LastUsed", new DateTime(2026, 12, 2), today, null));
            Assert.Equal(today, VoucherRules.DefaultDate("LastUsed", null, today, null));
            Assert.Equal(new DateTime(2027, 4, 1), VoucherRules.DefaultDate("Today", null, today, new DateTime(2027, 4, 1)));
        }

        [Fact]
        public void An_instrument_is_trimmed_checked_and_sent_with_its_line()
        {
            var v = Journal(Line(1, "D", 500), new VoucherLineDto { LedgerId = 2, DrCr = "C", Amount = 500, InstrumentType = 1, InstrumentNo = "  000231 ", InstrumentDate = new DateTime(2026, 12, 19) });
            v.VoucherTypeId = VoucherRules.Contra;
            Assert.Null(VoucherRules.Prepare(v));
            Assert.Equal("000231", v.Lines[1].InstrumentNo);
            var json = VoucherRules.LinesJson(v.Lines);
            Assert.Contains("\"instrumentType\":1,\"instrumentNo\":\"000231\",\"instrumentDate\":\"2026-12-19\"", json);
            Assert.Contains("\"instrumentType\":null", json);

            var none = Journal(Line(1, "D", 5), new VoucherLineDto { LedgerId = 2, DrCr = "C", Amount = 5, InstrumentType = 0, InstrumentDate = new DateTime(2026, 12, 19) });
            Assert.Null(VoucherRules.Prepare(none));
            Assert.Null(none.Lines[1].InstrumentType);
            Assert.Null(none.Lines[1].InstrumentDate);                       // a date alone is no instrument
            Assert.Equal("Line 2: choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.",
                VoucherRules.Prepare(Journal(Line(1, "D", 5), new VoucherLineDto { LedgerId = 2, DrCr = "C", Amount = 5, InstrumentType = 7 })));
            Assert.Equal("Line 2: the cheque number or UTR is at most 30 characters.",
                VoucherRules.Prepare(Journal(Line(1, "D", 5), new VoucherLineDto { LedgerId = 2, DrCr = "C", Amount = 5, InstrumentNo = new string('9', 31) })));
            Assert.True(VoucherRules.IsOpen(5) && VoucherRules.IsOpen(6) && VoucherRules.IsOpen(3) && VoucherRules.IsOpen(4) && !VoucherRules.IsOpen(1));
        }

        private static VoucherDto Payment(VoucherLineDto paidFrom, params VoucherLineDto[] lines)
            => new() { VoucherTypeId = VoucherRules.Payment, SeriesId = 1, VoucherDate = new DateTime(2026, 12, 21), Lines = new[] { paidFrom }.Concat(lines).ToList() };

        private static VoucherDto Receipt(VoucherLineDto receivedIn, params VoucherLineDto[] lines)
            => new() { VoucherTypeId = VoucherRules.Receipt, SeriesId = 1, VoucherDate = new DateTime(2026, 12, 21), Lines = new[] { receivedIn }.Concat(lines).ToList() };

        [Fact]
        public void A_receipt_names_its_lines_after_the_header_and_its_allocations_add_up()
        {
            var party = Line(9, "C", 15000);
            party.Allocations = new()
            {
                new BillAllocationDto { AllocType = 1, OpeningBillId = 4, RefNo = "ignored", Amount = 12500, DueDate = new DateTime(2027, 1, 1) },
                new BillAllocationDto { AllocType = 4, Amount = 2500, RefNo = " x " },
                new BillAllocationDto(),                                                     // an empty row on the screen
            };
            var ok = Receipt(new VoucherLineDto { LedgerId = 2, DrCr = "D", Amount = 15350, InstrumentType = 1, InstrumentNo = "458812", DrawnOn = "  South Indian Bank " },
                             party, Line(11, "C", 350));
            Assert.Null(VoucherRules.Prepare(ok));
            Assert.Equal(2, party.Allocations.Count);
            Assert.Null(party.Allocations[0].RefNo);                                         // Against: the bill's own number
            Assert.Null(party.Allocations[0].DueDate);
            Assert.Null(party.Allocations[1].RefNo);
            Assert.Equal("South Indian Bank", ok.Lines[0].DrawnOn);
            var json = VoucherRules.LinesJson(ok.Lines);
            Assert.Contains("\"drawnOn\":\"South Indian Bank\"", json);
            Assert.Contains("\"allocations\":[{\"allocType\":1,\"refNo\":null,\"dueDate\":null,\"openingBillId\":4,\"againstAllocationId\":null,\"amount\":12500}", json);

            Assert.Equal("Received in", VoucherRules.Label(3, 1));
            Assert.Equal("Line 2", VoucherRules.Label(3, 3));
            Assert.Equal("Line 3", VoucherRules.Label(5, 3));
            Assert.Equal("Choose where the money is received: a cash or bank ledger.", VoucherRules.Prepare(Receipt(new VoucherLineDto { DrCr = "D" }, Line(9, "C", 5))));
            Assert.Equal("Enter who the money is received from.", VoucherRules.Prepare(Receipt(Line(2, "D", 5))));
            Assert.Equal("Line 1: enter an amount above zero.", VoucherRules.Prepare(Receipt(Line(2, "D", 5), Line(9, "C", -5))));

            VoucherLineDto Party(params BillAllocationDto[] a) { var l = Line(9, "C", 15000); l.Allocations = a.ToList(); return l; }
            Assert.Equal("Allocate 15,000.00 on line 1: 2,500.00 is left.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 1, OpeningBillId = 4, Amount = 12500 }))));
            Assert.Equal("Allocate 15,000.00 on line 1: 100.00 too much.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 3, Amount = 15100 }))));
            Assert.Equal("Line 1: choose the bill it is against.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 1, Amount = 15000 }))));
            Assert.Equal("Line 1: type the number of the new reference.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 2, Amount = 15000 }))));
            Assert.Equal("Reference NR-1 is typed twice.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 2, RefNo = "NR-1", Amount = 5000 }, new BillAllocationDto { AllocType = 2, RefNo = "nr-1", Amount = 10000 }))));
            Assert.Equal("Line 1: choose Against ref, New ref, Advance or On account.",
                VoucherRules.Prepare(Receipt(Line(2, "D", 15000), Party(new BillAllocationDto { AllocType = 7, Amount = 15000 }))));
        }

        [Fact]
        public void A_payment_names_its_lines_after_Paid_from_and_keeps_no_drawn_on()
        {
            var ok = Payment(new VoucherLineDto { LedgerId = 2, DrCr = "C", Amount = 25005.90m, InstrumentType = 2, InstrumentNo = " FDRLN26355018842 ", DrawnOn = "SBI" },
                             Line(9, "D", 25000), Line(11, "D", 5.90m));
            Assert.Null(VoucherRules.Prepare(ok));
            Assert.Null(ok.Lines[0].DrawnOn);                                                   // the tenant's own bank: no drawn on
            Assert.Equal("FDRLN26355018842", ok.Lines[0].InstrumentNo);
            Assert.Equal(25005.90m, ok.Amount);
            Assert.Equal("Paid from", VoucherRules.Label(4, 1));
            Assert.Equal("Line 2", VoucherRules.Label(4, 3));
            Assert.Equal("Choose where the money is paid from: a cash or bank ledger.", VoucherRules.Prepare(Payment(new VoucherLineDto { DrCr = "C" }, Line(9, "D", 5))));
            Assert.Equal("Enter who the money is paid to.", VoucherRules.Prepare(Payment(Line(2, "C", 5))));
            Assert.Equal("Line 1: enter an amount above zero.", VoucherRules.Prepare(Payment(Line(2, "C", 5), Line(9, "D", 0.001m * 0))));
        }

        // ── API and scripts ──

        [Fact]
        public void Payment_has_its_own_endpoints_and_rights_and_reads_the_bills_on_the_Cr_side()
        {
            var type = typeof(FinanceVouchersController);
            MenuRightAttribute? Right(string method) => type.GetMethod(method)!.GetCustomAttribute<MenuRightAttribute>();
            foreach (var (m, kind) in new[] { ("PaymentList", MenuRightKind.View), ("PaymentGet", MenuRightKind.View), ("PaymentHistory", MenuRightKind.View),
                                              ("PaymentOpenBills", MenuRightKind.View), ("PaymentNew", MenuRightKind.View), ("PaymentSave", MenuRightKind.Save),
                                              ("PaymentCancel", MenuRightKind.Delete) })
            {
                Assert.Equal(kind, Right(m)!.Right);
                Assert.Equal("/finance/vouchers/payment", Right(m)!.MenuPath);
            }
            var src = Source("EncryptzAPI", "Controllers", "FinanceVouchersController.cs");
            Assert.Contains("OpenBills(Company(), Branch(), ledgerId, \"C\", exclude)", src);
            Assert.Contains("Payment = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.PaymentMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void Script_75_only_redefines_procedures_and_MainDB_98_adds_the_Payment_menu()
        {
            var sql = Script("75_Finance_Payment.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\b", sql);
            foreach (Match m in Regex.Matches(sql, @"(?i)\bDELETE\s+FROM\s+([\w.]+)"))
                Assert.Contains(m.Groups[1].Value, new[] { "fin.Posting", "fin.VoucherLedgerEntry", "fin.BillAllocation" });
            Assert.Contains("WHEN @VoucherTypeId = 4 AND @LineNum = 1 THEN N'Paid from'", sql);
            Assert.Contains("fin.OpeningBill b WITH (UPDLOCK, HOLDLOCK)", sql);
            Assert.Contains("75_Finance_Payment.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "98_Finance_Payment_Menu.sql");
            Assert.Contains("(N'/finance/vouchers/payment', N'Finance Payment'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        [Fact]
        public void Receipt_has_its_own_endpoints_and_rights()
        {
            var type = typeof(FinanceVouchersController);
            MenuRightAttribute? Right(string method) => type.GetMethod(method)!.GetCustomAttribute<MenuRightAttribute>();
            foreach (var (m, kind) in new[] { ("ReceiptList", MenuRightKind.View), ("ReceiptGet", MenuRightKind.View), ("ReceiptHistory", MenuRightKind.View),
                                              ("ReceiptOpenBills", MenuRightKind.View), ("ReceiptNew", MenuRightKind.View), ("ReceiptSave", MenuRightKind.Save),
                                              ("ReceiptCancel", MenuRightKind.Delete) })
            {
                Assert.Equal(kind, Right(m)!.Right);
                Assert.Equal("/finance/vouchers/receipt", Right(m)!.MenuPath);
            }
            Assert.Contains("Receipt = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.ReceiptMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void Script_74_only_adds_and_MainDB_97_adds_the_Receipt_menu()
        {
            var sql = Script("74_Finance_Receipt.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b", sql);
            foreach (Match m in Regex.Matches(sql, @"(?i)\bDELETE\s+FROM\s+([\w.]+)"))
                Assert.Contains(m.Groups[1].Value, new[] { "fin.Posting", "fin.VoucherLedgerEntry", "fin.BillAllocation", "fin.OpeningBill" });
            Assert.Contains("IF COL_LENGTH('fin.VoucherLedgerEntry', 'DrawnOn') IS NULL", sql);
            Assert.Contains("IF OBJECT_ID('fin.BillAllocation') IS NULL\nCREATE TABLE fin.BillAllocation", sql);
            Assert.Contains("fin.OpeningBill b WITH (UPDLOCK, HOLDLOCK)", sql);                // a settled bill is locked while it is changed
            Assert.Contains("WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey", sql);
            // the opening bills are no longer deleted all at once: only those not kept
            Assert.Contains("AND OpeningBillId NOT IN (SELECT KeepId FROM @r WHERE KeepId IS NOT NULL)", sql);
            Assert.Contains("74_Finance_Receipt.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "97_Finance_Receipt_Menu.sql");
            Assert.Contains("(N'/finance/vouchers/receipt', N'Finance Receipt'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        [Fact]
        public void Contra_has_its_own_endpoints_and_rights_and_the_type_comes_from_the_route()
        {
            var type = typeof(FinanceVouchersController);
            MenuRightAttribute? Right(string method) => type.GetMethod(method)!.GetCustomAttribute<MenuRightAttribute>();
            foreach (var (m, kind) in new[] { ("ContraList", MenuRightKind.View), ("ContraGet", MenuRightKind.View), ("ContraHistory", MenuRightKind.View),
                                              ("ContraNew", MenuRightKind.View), ("ContraSave", MenuRightKind.Save), ("ContraCancel", MenuRightKind.Delete) })
            {
                Assert.Equal(kind, Right(m)!.Right);
                Assert.Equal("/finance/vouchers/contra", Right(m)!.MenuPath);
                Assert.Null(Right(m)!.OrMenuPath);
            }
            Assert.Equal(nameof(VoucherDto.VoucherId), Right("ContraSave")!.IdProperty);
            // the Journal endpoints take no type from the caller
            Assert.DoesNotContain(type.GetMethod("NewVoucher")!.GetParameters(), p => p.Name == "type");
            var src = Source("EncryptzAPI", "Controllers", "FinanceVouchersController.cs");
            Assert.Contains("q.Type = type;", src);
            Assert.Contains("Contra = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.ContraMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            // the service refuses a voucher of another type on every call by id
            var svc = Source("EncryptzBL", "Infrastructure", "Finance", "FinanceVoucherService.cs");
            Assert.Equal(3, Regex.Matches(svc, @"v\.VoucherTypeId != type").Count);
            Assert.Contains("old.VoucherTypeId != type", svc);
            Assert.Contains("dto.VoucherTypeId != type", svc);
        }

        [Fact]
        public void Script_73_only_adds_and_MainDB_96_adds_the_Contra_menu()
        {
            var sql = Script("73_Finance_Contra.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b", sql);
            foreach (Match m in Regex.Matches(sql, @"(?i)\bDELETE\s+FROM\s+([\w.]+)"))
                Assert.Contains(m.Groups[1].Value, new[] { "fin.Posting", "fin.VoucherLedgerEntry" });
            foreach (var c in new[] { "InstrumentType", "InstrumentNo", "InstrumentDate" })
                Assert.Contains($"IF COL_LENGTH('fin.VoucherLedgerEntry', '{c}') IS NULL", sql);
            Assert.Contains("WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey", sql);   // the number lock is kept
            Assert.Contains("73_Finance_Contra.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "96_Finance_Contra_Menu.sql");
            Assert.Contains("(N'/finance/vouchers/contra', N'Finance Contra'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        [Fact]
        public void Every_call_follows_the_Journal_rights_and_the_tenant_and_branch_come_from_the_token()
        {
            var type = typeof(FinanceVouchersController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            MenuRightAttribute? Right(string method) => type.GetMethod(method)!.GetCustomAttribute<MenuRightAttribute>();
            Assert.Equal(MenuRightKind.View, Right("List")!.Right);
            Assert.Equal(MenuRightKind.View, Right("Get")!.Right);
            Assert.Equal(MenuRightKind.View, Right("History")!.Right);
            Assert.Equal(MenuRightKind.View, Right("NewVoucher")!.Right);
            Assert.Equal(MenuRightKind.Save, Right("Save")!.Right);
            Assert.Equal(nameof(VoucherDto.VoucherId), Right("Save")!.IdProperty);
            Assert.Equal(MenuRightKind.Delete, Right("Cancel")!.Right);
            Assert.Equal("/finance/vouchers/journal", Right("Save")!.MenuPath);
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company|location|branch", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            Assert.Contains("Journal = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.JournalMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.Contains("IFinanceVoucherService", Source("EncryptzAPI", "SrvInjection", "ServiceRegistration.cs"));
        }

        [Fact]
        public void Script_72_only_adds_and_takes_away_only_the_rows_it_makes()
        {
            var sql = Script("72_Finance_Vouchers.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b", sql);
            // the only rows deleted are the generated postings and the lines of the voucher being saved
            foreach (Match m in Regex.Matches(sql, @"(?i)\bDELETE\s+FROM\s+([\w.]+)"))
                Assert.Contains(m.Groups[1].Value, new[] { "fin.Posting", "fin.VoucherLedgerEntry" });
            foreach (var t in new[] { "Voucher", "VoucherLedgerEntry", "Posting", "LedgerMonthBalance", "VoucherAudit" })
                Assert.Contains($"IF OBJECT_ID('fin.{t}') IS NULL\nCREATE TABLE fin.{t}", sql);
            Assert.Contains("CONSTRAINT UX_fin_Voucher_No UNIQUE (CompanyId, SeriesId, VoucherNo)", sql);
            Assert.Contains("WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey", sql);
            Assert.Contains("72_Finance_Vouchers.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            // the copies keep what script 71's ledger list had
            Assert.Contains("AND v.Value LIKE N'%' + @Search + N'%'))", sql);
            Assert.Contains("OR l.GSTIN LIKE @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%'", sql);
        }

        [Fact]
        public void MainDB_95_adds_the_Journal_menu_and_changes_nothing_else()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "95_Finance_Journal_Menu.sql");
            Assert.Contains("(N'/finance/vouchers/journal', N'Finance Journal'", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_engine_keeps_the_books_right()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZJV_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<(bool Ok, string Message, int Id, string? No)> Answer(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                string? no = null;
                for (var i = 0; i < r.FieldCount; i++) if (r.GetName(i) == "VoucherNo" && !r.IsDBNull(i)) no = r.GetString(i);
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]), no);
            }
            string Json(params (int Ledger, string DrCr, decimal Amount, int? Project)[] lines)
                => "[" + string.Join(",", lines.Select(l => $"{{\"ledgerId\":{l.Ledger},\"drCr\":\"{l.DrCr}\",\"amount\":{l.Amount},\"finProjectId\":{(l.Project?.ToString() ?? "null")}}}")) + "]";
            Task<(bool Ok, string Message, int Id, string? No)> Save(string lines, string date = "2026-12-20", int id = 0, long? version = null, int company = 7, int location = 1, string? manual = null, int? series = null)
                => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = {company}, @LocationId = {location}, @VoucherId = {id}, @Version = {(version?.ToString() ?? "NULL")}, "
                        + $"@VoucherTypeId = 5, @SeriesId = {(series?.ToString() ?? "@s")}, @VoucherDate = '{date}', @PeriodKey = '2026-27', @Template = N'JV/26-27/{{N}}', "
                        + $"@ManualNo = {(manual == null ? "NULL" : "N'" + manual + "'")}, @Narration = N'Rent', @Lines = N'{lines}', @UserId = 1");
            async Task<long> Version(int id) => Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}"));
            async Task<decimal> Month(int ledger) => Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.LedgerMonthBalance WHERE LedgerId = {ledger}"));
            async Task AssertBooksBalance()
            {
                Assert.Equal(0m, Convert.ToDecimal(await Scalar("SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.Posting")));
                // the month balances are the postings, ledger by ledger
                Assert.Equal(0, Convert.ToInt32(await Scalar(@"SELECT COUNT(*) FROM fin.LedgerMonthBalance b
                    FULL JOIN (SELECT CompanyId, LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS D, SUM(Credit) AS C
                               FROM fin.Posting GROUP BY CompanyId, LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
                      ON p.CompanyId = b.CompanyId AND p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym
                    WHERE ISNULL(b.Debit, 0) <> ISNULL(p.D, 0) OR ISNULL(b.Credit, 0) <> ISNULL(p.C, 0)")));
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant'), (7, 1, N'Aluva');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (1, N'Leo Joseph', 7, 1), (2, N'Anu Thomas', 7, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql",
                                          "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql", "71_Finance_Custom_Fields.sql" })
                    await Exec(cs, Script(s));
                await Exec(cs, Script("72_Finance_Vouchers.sql"));
                await Exec(cs, Script("72_Finance_Vouchers.sql"));   // twice: safe to re-run
                await Exec(cs, Script("73_Finance_Contra.sql"));
                await Exec(cs, Script("73_Finance_Contra.sql"));
                await Exec(cs, Script("74_Finance_Receipt.sql"));
                await Exec(cs, Script("74_Finance_Receipt.sql"));
                await Exec(cs, Script("75_Finance_Payment.sql"));
                await Exec(cs, Script("75_Finance_Payment.sql"));
                await Exec(cs, @"EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureDefaults @CompanyId = 8, @UserId = 1;
                                 EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 8, @UserId = 1;
                                 EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;");
                var debtors = Convert.ToInt32(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Debtors'"));
                var expenses = Convert.ToInt32(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Indirect Expenses'"));
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {expenses}, N'Rent Expense'), (7, {debtors}, N'Joseph Medicals');
                                  INSERT INTO fin.Ledger (CompanyId, GroupId, Name, TrackBy) VALUES (7, {expenses}, N'Site Expenses', 2);
                                  INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsActive) VALUES (7, {expenses}, N'Old Expense', 0);");
                int Id(object? o) => Convert.ToInt32(o);
                var cash = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"));
                var rent = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Rent Expense'"));
                var site = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Site Expenses'"));
                var old = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Old Expense'"));
                var theirs = Id(await Scalar("SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = 8"));
                var project = Id(await Scalar("SELECT FinProjectId FROM fin.Project WHERE CompanyId = 7 AND LocationId = 1 AND IsDefault = 1"));
                var aluvaProject = Id(await Scalar("SELECT FinProjectId FROM fin.Project WHERE CompanyId = 7 AND LocationId = 3 AND IsDefault = 1"));
                var series = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 5 AND IsDefault = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> S(string lines, string date = "2026-12-20", int id = 0, long? version = null, int company = 7, int location = 1, string? manual = null)
                    => Save(lines, date, id, version, company, location, manual, series);
                await Exec(cs, "INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr) VALUES (" + cash + ", 1, 7, 10000, 'D');");

                // save: numbers 1, 2 from the series
                var first = await S(Json((rent, "D", 2500, null), (cash, "C", 2500, null)));
                Assert.True(first.Ok, first.Message);
                Assert.Equal("JV/26-27/0001", first.No);
                var second = await S(Json((rent, "D", 100, null), (cash, "C", 100, null)));
                Assert.Equal("JV/26-27/0002", second.No);
                Assert.Equal(2600m, await Month(rent));
                Assert.Equal(10000m - 2600m, Convert.ToDecimal(await Scalar($"DECLARE @t TABLE (LedgerId INT, Name NVARCHAR(150), GroupName NVARCHAR(100), TrackBy TINYINT, IsActive BIT, Balance DECIMAL(18,2)); INSERT INTO @t EXEC fin.sp_Ledger_Balance @CompanyId = 7, @LocationId = 1, @LedgerId = {cash}; SELECT Balance FROM @t;")));
                await AssertBooksBalance();

                // refusals
                Assert.StartsWith("Debit and credit must be equal", (await S(Json((rent, "D", 10, null), (cash, "C", 9, null)))).Message);
                Assert.Equal("Line 2: choose a ledger.", (await S(Json((rent, "D", 10, null), (theirs, "C", 10, null)))).Message);   // another tenant's ledger
                Assert.Equal("Line 1: the ledger is inactive.", (await S(Json((old, "D", 10, null), (cash, "C", 10, null)))).Message);
                Assert.Equal("Line 1: choose an open project of this branch.", (await S(Json((site, "D", 10, null), (cash, "C", 10, null)))).Message);
                Assert.Equal("Line 1: choose an open project of this branch.", (await S(Json((site, "D", 10, aluvaProject), (cash, "C", 10, null)))).Message);
                Assert.Equal("The date is before the books start (01-04-2026).", (await S(Json((rent, "D", 10, null), (cash, "C", 10, null)), date: "2026-03-31")).Message);
                Assert.Contains("number series", (await Save(Json((rent, "D", 10, null), (cash, "C", 10, null)), location: 3, series: series)).Message);   // Koratty's series at Aluva

                // a tracked ledger: the project brings its cost centre
                var tracked = await S(Json((site, "D", 700, project), (cash, "C", 700, null)));
                Assert.True(tracked.Ok, tracked.Message);
                Assert.NotNull(await Scalar($"SELECT CostCentreId FROM fin.Posting WHERE VoucherId = {tracked.Id} AND LedgerId = {site}"));

                // a change: postings and month balances follow; an old copy is refused, naming who changed it
                var v1 = await Version(first.Id);
                var changed = await S(Json((rent, "D", 3000, null), (cash, "C", 3000, null)), id: first.Id, version: v1);
                Assert.True(changed.Ok, changed.Message);
                Assert.Equal("JV/26-27/0001", changed.No);                         // the number stays
                Assert.Equal(3100m, await Month(rent));
                var stale = await S(Json((rent, "D", 1, null), (cash, "C", 1, null)), id: first.Id, version: v1);
                Assert.StartsWith("Changed by Leo Joseph at ", stale.Message);
                Assert.Equal("This voucher belongs to another branch. Switch to that branch to change it.",
                    (await S(Json((rent, "D", 1, null), (cash, "C", 1, null)), id: first.Id, version: await Version(first.Id), location: 3)).Message);
                await AssertBooksBalance();

                // cancel: the number stays, the amounts stop counting, no more changes
                var cancel = await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {second.Id}, @Version = {await Version(second.Id)}, @Reason = N'Entered twice', @UserId = 2");
                Assert.True(cancel.Ok, cancel.Message);
                Assert.Equal(3000m, await Month(rent));
                Assert.Equal(0, Id(await Scalar($"SELECT COUNT(*) FROM fin.Posting WHERE VoucherId = {second.Id}")));
                Assert.Equal("A cancelled voucher cannot be changed.", (await S(Json((rent, "D", 1, null), (cash, "C", 1, null)), id: second.Id, version: await Version(second.Id))).Message);
                Assert.Equal("This voucher is already cancelled.", (await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {second.Id}, @Version = {await Version(second.Id)}, @Reason = N'x', @UserId = 1")).Message);
                await AssertBooksBalance();

                // a number is never given again, also after a cancel
                Assert.Equal("JV/26-27/0004", (await S(Json((rent, "D", 5, null), (cash, "C", 5, null)))).No);

                // a typed number: refused on an automatic series; a duplicate refused on an override series
                Assert.Equal("This series numbers vouchers automatically.", (await S(Json((rent, "D", 5, null), (cash, "C", 5, null)), manual: "JV-99")).Message);
                await Exec(cs, $"UPDATE fin.VoucherSeries SET Method = 2 WHERE SeriesId = {series}");
                var typed = await S(Json((rent, "D", 5, null), (cash, "C", 5, null)), manual: "JV-99");
                Assert.True(typed.Ok, typed.Message);
                Assert.Equal(99, Id(await Scalar($"SELECT SeqNo FROM fin.Voucher WHERE VoucherId = {typed.Id}")));
                Assert.Equal("Number JV-99 is already used in this series.", (await S(Json((rent, "D", 5, null), (cash, "C", 5, null)), manual: "JV-99")).Message);

                // a new financial year is made with its first voucher
                var april = await S(Json((rent, "D", 5, null), (cash, "C", 5, null)), date: "2027-04-02");
                Assert.True(april.Ok, april.Message);
                Assert.Equal("2027-28", await Scalar("SELECT Name FROM fin.FinancialYear WHERE CompanyId = 7 AND StartDate = '2027-04-01'"));

                // previous / next follow the number; the history has every version
                var ds = await Scalar($"DECLARE @n INT; SELECT @n = (SELECT TOP (1) n.VoucherId FROM fin.Voucher n WHERE n.SeriesId = {series} AND n.SeqNo > 1 ORDER BY n.SeqNo); SELECT @n;");
                Assert.Equal(second.Id, Id(ds));
                Assert.Equal("C,U", await Scalar($"SELECT STRING_AGG(Action, ',') WITHIN GROUP (ORDER BY Version) FROM fin.VoucherAudit WHERE VoucherId = {first.Id}"));
                Assert.Equal("C,X", await Scalar($"SELECT STRING_AGG(Action, ',') WITHIN GROUP (ORDER BY Version) FROM fin.VoucherAudit WHERE VoucherId = {second.Id}"));
                Assert.Contains("\"ledger\":\"Rent Expense\"", (string)(await Scalar($"SELECT Snapshot FROM fin.VoucherAudit WHERE VoucherId = {first.Id} AND Version = 2"))!);

                // the ledger list counts the vouchers; another tenant sees none of it
                Assert.Equal(3000m + 5m + 5m + 5m, Convert.ToDecimal(await Scalar($"DECLARE @t TABLE (LedgerId INT, Name NVARCHAR(150), Alias NVARCHAR(100), GroupId INT, GroupName NVARCHAR(100), LedgerKind TINYINT, Nature TINYINT, PartyRole TINYINT, GSTIN CHAR(15), Mobile VARCHAR(15), TaxType TINYINT, TaxSide TINYINT, TaxRate DECIMAL(6,3), IsSystem BIT, IsActive BIT, TrackBy TINYINT, Balance DECIMAL(18,2)); INSERT INTO @t EXEC fin.sp_Ledger_List @CompanyId = 7, @Search = N'Rent Expense'; SELECT Balance FROM @t;")));
                Assert.Equal(0, Id(await Scalar("SELECT COUNT(*) FROM fin.Voucher WHERE CompanyId = 8")));
                Assert.False((await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 8, @LocationId = 2, @VoucherId = {first.Id}, @Version = {await Version(first.Id)}, @Reason = N'x', @UserId = 1")).Ok);

                // ── Contra (script 73): only cash and bank; an instrument only on a bank line ──
                var banks = Id(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Bank Accounts'"));
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {banks}, N'Federal Bank'), (7, {banks}, N'SBI Current');");
                var federal = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Federal Bank'"));
                var sbi = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'SBI Current'"));
                var cvSeries = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 6 AND IsDefault = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> Contra(string lines, int id = 0, long? version = null)
                    => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = {(version?.ToString() ?? "NULL")}, @VoucherTypeId = 6, "
                            + $"@SeriesId = {cvSeries}, @VoucherDate = '2026-12-20', @PeriodKey = '2026-27', @Template = N'CV/{{N}}', @Lines = N'{lines}', @UserId = 1");
                string Cheque(int ledger, string drCr, decimal amount, string no, int type = 1, string? date = null)
                    => $"{{\"ledgerId\":{ledger},\"drCr\":\"{drCr}\",\"amount\":{amount},\"instrumentType\":{type},\"instrumentNo\":\"{no}\",\"instrumentDate\":{(date == null ? "null" : "\"" + date + "\"")}}}";
                string Plain(int ledger, string drCr, decimal amount) => $"{{\"ledgerId\":{ledger},\"drCr\":\"{drCr}\",\"amount\":{amount}}}";

                var withdrawn = await Contra($"[{Plain(cash, "D", 5000)},{Cheque(federal, "C", 5000, "000231")}]");
                Assert.True(withdrawn.Ok, withdrawn.Message);
                Assert.Equal("CV/0001", withdrawn.No);
                // the cheque date starts as the voucher date; the cash line has none
                Assert.Equal("1|000231|2026-12-20", await Scalar($"SELECT CONCAT(InstrumentType, '|', InstrumentNo, '|', CONVERT(CHAR(10), InstrumentDate, 23)) FROM fin.VoucherLedgerEntry WHERE VoucherId = {withdrawn.Id} AND LedgerId = {federal}"));
                Assert.Equal(0, Id(await Scalar($"SELECT COUNT(*) FROM fin.VoucherLedgerEntry WHERE VoucherId = {withdrawn.Id} AND LedgerId = {cash} AND (InstrumentType IS NOT NULL OR InstrumentDate IS NOT NULL)")));
                Assert.Equal("Contra takes only cash and bank ledgers. Use Journal, Payment or Receipt for Rent Expense.",
                    (await Contra($"[{Plain(rent, "D", 10)},{Plain(cash, "C", 10)}]")).Message);
                Assert.Equal("Line 1: a cheque or transfer goes on a bank ledger only.",
                    (await Contra($"[{Cheque(cash, "D", 10, "77")},{Plain(federal, "C", 10)}]")).Message);
                // bank to bank by NEFT; a number alone is Other
                var neft = await Contra($"[{Cheque(sbi, "D", 200000, "FDRLH26354812345", 2, "2026-12-19")},{Cheque(federal, "C", 200000, "UTR-1", 0)}]");
                Assert.True(neft.Ok, neft.Message);
                Assert.Equal("9", (await Scalar($"SELECT InstrumentType FROM fin.VoucherLedgerEntry WHERE VoucherId = {neft.Id} AND LedgerId = {federal}"))!.ToString());
                // a change of the cheque number is in the snapshot (History)
                var recheque = await Contra($"[{Plain(cash, "D", 5000)},{Cheque(federal, "C", 5000, "000232")}]", withdrawn.Id, await Version(withdrawn.Id));
                Assert.True(recheque.Ok, recheque.Message);
                Assert.Contains("\"instrumentNo\":\"000232\"", (string)(await Scalar($"SELECT Snapshot FROM fin.VoucherAudit WHERE VoucherId = {withdrawn.Id} AND Version = 2"))!);
                // Find matches the cheque number; Journal still lists only journals
                Assert.Equal(withdrawn.Id, Id(await Scalar($"DECLARE @t TABLE (VoucherId INT, VoucherDate DATE, VoucherNo NVARCHAR(30), Reference NVARCHAR(50), Narration NVARCHAR(500), Amount DECIMAL(18,2), Status TINYINT, FirstDebit NVARCHAR(150), FirstCredit NVARCHAR(150), LineCount INT, InstrumentType TINYINT, InstrumentNo NVARCHAR(30)); INSERT INTO @t EXEC fin.sp_Voucher_List @CompanyId = 7, @LocationId = 1, @VoucherTypeId = 6, @Search = N'000232'; SELECT TOP (1) VoucherId FROM @t;")));
                Assert.Equal(0, Id(await Scalar($"SELECT COUNT(*) FROM fin.Voucher WHERE VoucherTypeId = 5 AND VoucherId IN ({withdrawn.Id}, {neft.Id})")));
                // a journal may still carry a cheque on a bank line, and none on other lines
                Assert.True((await S($"[{Plain(rent, "D", 10)},{Cheque(federal, "C", 10, "000240")}]")).Ok);
                await AssertBooksBalance();

                // ── Receipt (script 74): bill-wise allocation against opening bills, advances, cancel and edit ──
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsBillWise, CreditDays) VALUES (7, {debtors}, N'Ravi Traders', 1, 30);
                                  INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {debtors}, N'Walk-in Party');");
                var ravi = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Ravi Traders'"));
                var walkin = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Walk-in Party'"));
                var interest = rent;
                var bills = await Answer($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {ravi}, @LocationId = 1, @UserId = 1,
                    @Rows = N'[{{""RefType"":1,""BillNo"":""INV-0412"",""BillDate"":""2026-03-12"",""DueDate"":""2026-04-11"",""Amount"":12500,""DrCr"":""D""}},
                               {{""RefType"":1,""BillNo"":""INV-0448"",""BillDate"":""2026-03-20"",""DueDate"":""2026-04-19"",""Amount"":15000,""DrCr"":""D""}}]'");
                Assert.True(bills.Ok, bills.Message);
                var inv412 = Id(await Scalar("SELECT OpeningBillId FROM fin.OpeningBill WHERE BillNo = N'INV-0412'"));
                var inv448 = Id(await Scalar("SELECT OpeningBillId FROM fin.OpeningBill WHERE BillNo = N'INV-0448'"));
                var rvSeries = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 3 AND IsDefault = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> Rv(string lines, int id = 0, long? version = null)
                    => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = {(version?.ToString() ?? "NULL")}, @VoucherTypeId = 3, "
                            + $"@SeriesId = {rvSeries}, @VoucherDate = '2026-12-21', @PeriodKey = '2026-27', @Template = N'RV/{{N}}', @Lines = N'{lines}', @UserId = 1");
                string Party(int ledger, decimal amount, string allocations) => $"{{\"ledgerId\":{ledger},\"drCr\":\"C\",\"amount\":{amount},\"allocations\":[{allocations}]}}";
                string Against(int bill, decimal amount) => $"{{\"allocType\":1,\"openingBillId\":{bill},\"amount\":{amount}}}";
                string AgainstRef(int allocation, decimal amount) => $"{{\"allocType\":1,\"againstAllocationId\":{allocation},\"amount\":{amount}}}";
                string Kind(int type, decimal amount, string? no = null) => $"{{\"allocType\":{type},\"refNo\":{(no == null ? "null" : "\"" + no + "\"")},\"amount\":{amount}}}";
                async Task<decimal> Pending(int bill) => Convert.ToDecimal(await Scalar($"SELECT b.Amount - ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a WHERE a.OpeningBillId = b.OpeningBillId), 0) FROM fin.OpeningBill b WHERE b.OpeningBillId = {bill}"));

                // 15,000 from Ravi: INV-0412 in full + 2,500 on account; 350 interest; by cheque drawn on another bank
                var rv1 = await Rv($"[{{\"ledgerId\":{federal},\"drCr\":\"D\",\"amount\":15350,\"instrumentType\":1,\"instrumentNo\":\"458812\",\"drawnOn\":\"South Indian Bank\"}},"
                                 + $"{Party(ravi, 15000, Against(inv412, 12500) + "," + Kind(4, 2500))},{Plain(interest, "C", 350)}]");
                Assert.True(rv1.Ok, rv1.Message);
                Assert.Equal("RV/0001", rv1.No);
                Assert.Equal(0m, await Pending(inv412));
                Assert.Equal("South Indian Bank", await Scalar($"SELECT DrawnOn FROM fin.VoucherLedgerEntry WHERE VoucherId = {rv1.Id} AND LineNum = 1"));
                Assert.Equal(-15000m, await Month(ravi));
                // the open bills now: INV-0448 only (INV-0412 is settled)
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_Party_OpenBills @CompanyId = 7, @LocationId = 1, @LedgerId = {ravi}, @Side = 'D'", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.True(Convert.ToBoolean(r["IsBillWise"]));
                    Assert.True(await r.NextResultAsync());
                    var open = new List<string>();
                    while (await r.ReadAsync()) open.Add($"{r["RefNo"]} {Convert.ToDecimal(r["Pending"]):0.00}");
                    Assert.Equal(new[] { "INV-0448 15000.00" }, open);
                }
                Assert.Contains("\"refNo\":\"INV-0412\"", (string)(await Scalar($"SELECT Snapshot FROM fin.VoucherAudit WHERE VoucherId = {rv1.Id} AND Version = 1"))!);

                // refusals
                Assert.Equal("INV-0412 has 0.00 pending. You typed 100.00.", (await Rv($"[{Plain(cash, "D", 100)},{Party(ravi, 100, Against(inv412, 100))}]")).Message);
                Assert.Equal("INV-0448 has 15,000.00 pending. You typed 18,000.00.", (await Rv($"[{Plain(cash, "D", 18000)},{Party(ravi, 18000, Against(inv448, 18000))}]")).Message);
                Assert.Equal("Allocate 500.00 on line 1: 100.00 is left.", (await Rv($"[{Plain(cash, "D", 500)},{Party(ravi, 500, Against(inv448, 400))}]")).Message);
                Assert.Equal("Line 1: Walk-in Party is not bill-wise; it posts on account.", (await Rv($"[{Plain(cash, "D", 5)},{Party(walkin, 5, Kind(4, 5))}]")).Message);
                Assert.Equal("Federal Bank is a bank ledger. Use Contra to move money between cash and bank.", (await Rv($"[{Plain(cash, "D", 5)},{Plain(federal, "C", 5)}]")).Message);
                Assert.Equal("Choose where the money is received: a cash or bank ledger.", (await Rv($"[{Plain(rent, "D", 5)},{Plain(walkin, "C", 5)}]")).Message);
                Assert.Equal("Line 1: a cheque or transfer goes on a bank ledger only.", (await Rv($"[{Plain(cash, "D", 5)},{{\"ledgerId\":{walkin},\"drCr\":\"C\",\"amount\":5,\"drawnOn\":\"SBI\"}}]")).Message);
                Assert.StartsWith("A bill chosen is not an open bill", (await Rv($"[{Plain(cash, "D", 5)},{Party(ravi, 5, AgainstRef(999999, 5))}]")).Message);
                // a non bill-wise party posts on account without allocations
                Assert.True((await Rv($"[{Plain(cash, "D", 5)},{Plain(walkin, "C", 5)}]")).Ok);

                // an advance: numbered after the voucher; it cannot be settled by another receipt (same side)
                var rvAdv = await Rv($"[{Plain(cash, "D", 25000)},{Party(ravi, 25000, Kind(3, 25000))}]");
                Assert.True(rvAdv.Ok, rvAdv.Message);
                var adv = Id(await Scalar($"SELECT AllocationId FROM fin.BillAllocation WHERE VoucherId = {rvAdv.Id}"));
                Assert.Equal("ADV/" + rvAdv.No, await Scalar($"SELECT RefNo FROM fin.BillAllocation WHERE AllocationId = {adv}"));
                Assert.StartsWith("A bill chosen is not an open bill", (await Rv($"[{Plain(cash, "D", 5)},{Party(ravi, 5, AgainstRef(adv, 5))}]")).Message);
                // a journal settles part of it (Dr the party against the advance): cancel / remove of the advance is then refused
                var jvSettle = await S($"[{{\"ledgerId\":{ravi},\"drCr\":\"D\",\"amount\":1000,\"allocations\":[{AgainstRef(adv, 1000)}]}},{Plain(rent, "C", 1000)}]");
                Assert.True(jvSettle.Ok, jvSettle.Message);
                Assert.Equal($"ADV/{rvAdv.No} is settled by {jvSettle.No}. Cancel that first.",
                    (await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {rvAdv.Id}, @Version = {await Version(rvAdv.Id)}, @Reason = N'x', @UserId = 1")).Message);
                Assert.Equal($"ADV/{rvAdv.No} is settled by {jvSettle.No}. Cancel that first.",
                    (await Rv($"[{Plain(cash, "D", 25000)},{Party(ravi, 25000, Kind(4, 25000))}]", rvAdv.Id, await Version(rvAdv.Id))).Message);
                Assert.Equal($"ADV/{rvAdv.No}: 1,000.00 is settled by {jvSettle.No}; the amount cannot go below that.",
                    (await Rv($"[{Plain(cash, "D", 500)},{Party(ravi, 500, Kind(3, 500, "ADV/" + rvAdv.No))}]", rvAdv.Id, await Version(rvAdv.Id))).Message);
                // an edit that keeps the advance keeps its id (the journal's link stays)
                var advEdit = await Rv($"[{Plain(cash, "D", 20000)},{Party(ravi, 20000, Kind(3, 20000, "ADV/" + rvAdv.No))}]", rvAdv.Id, await Version(rvAdv.Id));
                Assert.True(advEdit.Ok, advEdit.Message);
                Assert.Equal(adv, Id(await Scalar($"SELECT AllocationId FROM fin.BillAllocation WHERE VoucherId = {rvAdv.Id}")));

                // a settled opening bill cannot be removed from Opening Balances, nor cut below what is settled
                Assert.Equal("INV-0412 is settled by RV/0001. It cannot be removed.", (await Answer($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {ravi}, @LocationId = 1, @UserId = 1,
                    @Rows = N'[{{""RefType"":1,""BillNo"":""INV-0448"",""BillDate"":""2026-03-20"",""Amount"":15000,""DrCr"":""D""}}]'")).Message);
                Assert.StartsWith("INV-0412: 12,500.00 is settled by RV/0001", (await Answer($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {ravi}, @LocationId = 1, @UserId = 1,
                    @Rows = N'[{{""RefType"":1,""BillNo"":""INV-0412"",""BillDate"":""2026-03-12"",""Amount"":100,""DrCr"":""D""}},{{""RefType"":1,""BillNo"":""INV-0448"",""BillDate"":""2026-03-20"",""Amount"":15000,""DrCr"":""D""}}]'")).Message);
                // an unchanged re-save keeps the ids
                Assert.True((await Answer($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {ravi}, @LocationId = 1, @UserId = 1,
                    @Rows = N'[{{""RefType"":1,""BillNo"":""INV-0412"",""BillDate"":""2026-03-12"",""Amount"":12500,""DrCr"":""D""}},{{""RefType"":1,""BillNo"":""INV-0448"",""BillDate"":""2026-03-20"",""Amount"":15000,""DrCr"":""D""}}]'")).Ok);
                Assert.Equal(inv412, Id(await Scalar("SELECT OpeningBillId FROM fin.OpeningBill WHERE BillNo = N'INV-0412'")));

                // cancel frees the bill; an edit re-allocates
                var rv1Edit = await Rv($"[{Plain(federal, "D", 10000)},{Party(ravi, 10000, Against(inv412, 4000) + "," + Against(inv448, 6000))}]", rv1.Id, await Version(rv1.Id));
                Assert.True(rv1Edit.Ok, rv1Edit.Message);
                Assert.Equal((8500m, 9000m), (await Pending(inv412), await Pending(inv448)));
                Assert.True((await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {rv1.Id}, @Version = {await Version(rv1.Id)}, @Reason = N'Cheque returned', @UserId = 1")).Ok);
                Assert.Equal((12500m, 15000m), (await Pending(inv412), await Pending(inv448)));
                // Find matches a bill number settled; the list carries the instrument
                // ── Payment (script 75): the mirror; a Dr line settles Cr references ──
                var creditors = Convert.ToInt32(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Creditors'"));
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsBillWise, CreditDays) VALUES (7, {creditors}, N'Kerala Electricals Supply', 1, 30);");
                var kes = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Kerala Electricals Supply'"));
                Assert.True((await Answer($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {kes}, @LocationId = 1, @UserId = 1,
                    @Rows = N'[{{""RefType"":1,""BillNo"":""KES/1184"",""BillDate"":""2026-02-12"",""DueDate"":""2026-03-14"",""Amount"":18500,""DrCr"":""C""}},
                               {{""RefType"":1,""BillNo"":""KES/1185"",""BillDate"":""2026-03-05"",""DueDate"":""2026-04-04"",""Amount"":31500,""DrCr"":""C""}}]'")).Ok);
                var k1184 = Id(await Scalar("SELECT OpeningBillId FROM fin.OpeningBill WHERE BillNo = N'KES/1184'"));
                var k1185 = Id(await Scalar("SELECT OpeningBillId FROM fin.OpeningBill WHERE BillNo = N'KES/1185'"));
                var pvSeries = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 4 AND IsDefault = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> Pv(string lines, int id = 0, long? version = null)
                    => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = {(version?.ToString() ?? "NULL")}, @VoucherTypeId = 4, "
                            + $"@SeriesId = {pvSeries}, @VoucherDate = '2026-12-21', @PeriodKey = '2026-27', @Template = N'PV/{{N}}', @Lines = N'{lines}', @UserId = 1");
                string Paid(int ledger, decimal amount, string allocations) => $"{{\"ledgerId\":{ledger},\"drCr\":\"D\",\"amount\":{amount},\"allocations\":[{allocations}]}}";

                // 25,000 to Kerala Electricals by NEFT: KES/1184 in full + 6,500 of KES/1185; 5.90 bank charges; drawn on is not kept
                var pv1 = await Pv($"[{{\"ledgerId\":{federal},\"drCr\":\"C\",\"amount\":25005.90,\"instrumentType\":2,\"instrumentNo\":\"FDRLN1\",\"drawnOn\":\"SBI\"}},"
                                 + $"{Paid(kes, 25000, Against(k1184, 18500) + "," + Against(k1185, 6500))},{Plain(rent, "D", 5.90m)}]");
                Assert.True(pv1.Ok, pv1.Message);
                Assert.Equal("PV/0001", pv1.No);
                Assert.Equal((0m, 25000m), (await Pending(k1184), await Pending(k1185)));
                Assert.Equal(DBNull.Value, await Scalar($"SELECT DrawnOn FROM fin.VoucherLedgerEntry WHERE VoucherId = {pv1.Id} AND LineNum = 1"));
                Assert.Equal(25000m, await Month(kes));
                // refusals: the receipt side is not offered or accepted; the lines must be debits; the header cash or bank
                Assert.StartsWith("A bill chosen is not an open bill", (await Pv($"[{Plain(cash, "C", 100)},{Paid(ravi, 100, Against(inv448, 100))}]")).Message);
                Assert.Equal("KES/1185 has 25,000.00 pending. You typed 30,000.00.", (await Pv($"[{Plain(cash, "C", 30000)},{Paid(kes, 30000, Against(k1185, 30000))}]")).Message);
                Assert.Equal("Line 1: a payment line is money paid (Dr).", (await Pv($"[{Plain(cash, "C", 5)},{Plain(rent, "C", 5)},{Plain(walkin, "D", 10)}]")).Message);
                Assert.Equal("Choose where the money is paid from: a cash or bank ledger.", (await Pv($"[{Plain(rent, "C", 5)},{Plain(walkin, "D", 5)}]")).Message);
                Assert.EndsWith(" is a cash ledger. Use Contra to move money between cash and bank.", (await Pv($"[{Plain(federal, "C", 5)},{Plain(cash, "D", 5)}]")).Message);
                Assert.Equal("Enter who the money is paid to.", (await Pv($"[{Plain(cash, "C", 5)}]")).Message);
                // an advance to the supplier: ADV/PV/…; a refund to Ravi settles his receipt advance (Dr against a Cr reference)
                var pvAdv = await Pv($"[{Plain(cash, "C", 4000)},{Paid(kes, 4000, Kind(3, 4000))}]");
                Assert.True(pvAdv.Ok, pvAdv.Message);
                Assert.Equal("ADV/" + pvAdv.No, await Scalar($"SELECT RefNo FROM fin.BillAllocation WHERE VoucherId = {pvAdv.Id}"));
                var refund = await Pv($"[{Plain(cash, "C", 2000)},{Paid(ravi, 2000, AgainstRef(adv, 2000))}]");
                Assert.True(refund.Ok, refund.Message);
                Assert.Equal(17000m, Convert.ToDecimal(await Scalar($"SELECT a.Amount - (SELECT SUM(x.Amount) FROM fin.BillAllocation x WHERE x.AgainstAllocationId = a.AllocationId) FROM fin.BillAllocation a WHERE a.AllocationId = {adv}")));
                // cancel frees the supplier's bills; the list finds it by the UTR
                Assert.Equal(pv1.Id, Id(await Scalar($"DECLARE @t TABLE (VoucherId INT, VoucherDate DATE, VoucherNo NVARCHAR(30), Reference NVARCHAR(50), Narration NVARCHAR(500), Amount DECIMAL(18,2), Status TINYINT, FirstDebit NVARCHAR(150), FirstCredit NVARCHAR(150), LineCount INT, InstrumentType TINYINT, InstrumentNo NVARCHAR(30)); INSERT INTO @t EXEC fin.sp_Voucher_List @CompanyId = 7, @LocationId = 1, @VoucherTypeId = 4, @Search = N'FDRLN1'; SELECT TOP (1) VoucherId FROM @t;")));
                Assert.True((await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {pv1.Id}, @Version = {await Version(pv1.Id)}, @Reason = N'Wrong bank', @UserId = 1")).Ok);
                Assert.Equal((18500m, 31500m), (await Pending(k1184), await Pending(k1185)));
                // Receipt labels are unchanged by script 75
                Assert.Equal("Choose where the money is received: a cash or bank ledger.", (await Rv($"[{Plain(rent, "D", 5)},{Plain(walkin, "C", 5)}]")).Message);

                Assert.Equal(rvAdv.Id, Id(await Scalar($"DECLARE @t TABLE (VoucherId INT, VoucherDate DATE, VoucherNo NVARCHAR(30), Reference NVARCHAR(50), Narration NVARCHAR(500), Amount DECIMAL(18,2), Status TINYINT, FirstDebit NVARCHAR(150), FirstCredit NVARCHAR(150), LineCount INT, InstrumentType TINYINT, InstrumentNo NVARCHAR(30)); INSERT INTO @t EXEC fin.sp_Voucher_List @CompanyId = 7, @LocationId = 1, @VoucherTypeId = 3, @Search = N'ADV/'; SELECT TOP (1) VoucherId FROM @t;")));
                await AssertBooksBalance();

                // ── Ledger report (script 76): opening, running balance and closing agree with the postings ──
                await Exec(cs, Script("76_Finance_Ledger_Report.sql"));
                await Exec(cs, Script("76_Finance_Ledger_Report.sql"));   // twice: safe to re-run
                async Task<DataTableCollection> Sets(string sql)
                {
                    await using var c = new SqlConnection(cs);
                    await c.OpenAsync();
                    using var a = new SqlDataAdapter(sql, c);
                    var ds = new DataSet();
                    a.Fill(ds);
                    return ds.Tables;
                }
                Task<DataTableCollection> Report(int ledger, string from, string to, int company = 7, int skip = 0, int take = 500)
                    => Sets($"EXEC fin.sp_Report_Ledger @CompanyId = {company}, @LocationId = 1, @LedgerId = {ledger}, @From = '{from}', @To = '{to}', @Skip = {skip}, @Take = {take}");
                async Task<decimal> BooksAt(int ledger, string before)
                    => Convert.ToDecimal(await Scalar($@"SELECT ISNULL((SELECT CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END FROM fin.LedgerOpening WHERE LedgerId = {ledger} AND LocationId = 1), 0)
                                                        + ISNULL((SELECT SUM(Debit - Credit) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {ledger} AND PostDate < '{before}'), 0)"));
                foreach (var ledger in new[] { federal, cash, kes, ravi, rent })
                {
                    var t = await Report(ledger, "2026-04-01", "2027-03-31");
                    var s = t[1].Rows[0];
                    var (opening, debit, credit, closing) = (Convert.ToDecimal(s["Opening"]), Convert.ToDecimal(s["Debit"]), Convert.ToDecimal(s["Credit"]), Convert.ToDecimal(s["Closing"]));
                    Assert.Equal(await BooksAt(ledger, "2026-04-01"), opening);
                    Assert.Equal(await BooksAt(ledger, "2027-04-01"), closing);
                    Assert.Equal(closing, opening + debit - credit);
                    Assert.Equal(Convert.ToInt32(s["Entries"]), t[2].Rows.Count);
                    if (t[2].Rows.Count > 0) Assert.Equal(closing, Convert.ToDecimal(t[2].Rows[t[2].Rows.Count - 1]["Balance"]));
                    Assert.Equal("Koratty", s["LocationName"]);
                    // a period that starts inside a month: the month totals before it, the days of the month from the postings
                    var mid = (await Report(ledger, "2026-12-21", "2027-03-31"))[1].Rows[0];
                    Assert.Equal(await BooksAt(ledger, "2026-12-21"), Convert.ToDecimal(mid["Opening"]));
                }
                var fed = await Report(federal, "2026-04-01", "2027-03-31");
                // a cancelled voucher is not listed; the lines and bills of the listed ones come along
                Assert.DoesNotContain(fed[2].Rows.Cast<DataRow>(), r => Convert.ToInt32(r["VoucherId"]) == pv1.Id);
                Assert.True(fed[3].Rows.Count >= fed[2].Rows.Count * 2);
                // paging: the second row alone has the same running balance
                if (fed[2].Rows.Count > 1)
                {
                    var page = await Report(federal, "2026-04-01", "2027-03-31", skip: 1, take: 1);
                    Assert.Single(page[2].Rows.Cast<DataRow>());
                    Assert.Equal(fed[2].Rows[1]["Balance"], page[2].Rows[0]["Balance"]);
                }
                // another tenant's ledger: nothing
                var other = await Report(federal, "2026-04-01", "2027-03-31", company: 8);
                Assert.Empty(other[0].Rows.Cast<DataRow>());
                // the bills of a party: pending and overdue; the advance on the Dr side
                var kesBills = (await Sets($"EXEC fin.sp_Report_LedgerBills @CompanyId = 7, @LocationId = 1, @LedgerId = {kes}, @ShowSettled = 0"))[0].Rows.Cast<DataRow>().ToList();
                var b1184 = kesBills.Single(r => (string)r["RefNo"] == "KES/1184");
                Assert.Equal(18500m, Convert.ToDecimal(b1184["Pending"]));
                Assert.True(Convert.ToInt32(b1184["OverdueDays"]) > 0);
                var advRow = kesBills.Single(r => ((string)r["RefNo"]).StartsWith("ADV/PV"));
                Assert.Equal(("D", 4000m), ((string)advRow["DrCr"], Convert.ToDecimal(advRow["Pending"])));
                // Ravi's receipt advance, partly refunded: settled by the payment
                var raviBills = (await Sets($"EXEC fin.sp_Report_LedgerBills @CompanyId = 7, @LocationId = 1, @LedgerId = {ravi}, @ShowSettled = 1"))[0].Rows.Cast<DataRow>().ToList();
                var raviAdv = raviBills.Single(r => Convert.ToInt32(r["RefKind"]) == 3);
                Assert.Contains(refund.No!, (string)raviAdv["SettledBy"]);
                Assert.Equal(17000m, Convert.ToDecimal(raviAdv["Pending"]));

                // ── Daybook (script 77): every saved voucher of the branch once, in order; totals from the postings ──
                await Exec(cs, Script("77_Finance_Daybook.sql"));
                await Exec(cs, Script("77_Finance_Daybook.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Day(string from, string to, string? types = null, int cancelled = 0, int company = 7, int skip = 0, int take = 500)
                    => Sets($"EXEC fin.sp_Report_Daybook @CompanyId = {company}, @LocationId = 1, @From = '{from}', @To = '{to}', @Types = {(types == null ? "NULL" : "N'" + types + "'")}, @ShowCancelled = {cancelled}, @Skip = {skip}, @Take = {take}");
                var day = await Day("2026-04-01", "2027-03-31");
                var dh = day[0].Rows[0];
                var saved = Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Voucher WHERE CompanyId = 7 AND LocationId = 1 AND Status = 1 AND VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'"));
                var cancelledCount = Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Voucher WHERE CompanyId = 7 AND LocationId = 1 AND Status = 3 AND VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'"));
                Assert.True(cancelledCount > 0);
                Assert.Equal(saved, Convert.ToInt32(dh["Vouchers"]));
                Assert.Equal(saved, day[3].Rows.Count);
                var postedDr = Convert.ToDecimal(await Scalar("SELECT SUM(p.Debit) FROM fin.Posting p JOIN fin.Voucher v ON v.VoucherId = p.VoucherId WHERE v.CompanyId = 7 AND v.LocationId = 1 AND v.Status = 1 AND v.VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'"));
                Assert.Equal(postedDr, Convert.ToDecimal(dh["Debit"]));
                Assert.Equal(Convert.ToDecimal(dh["Debit"]), Convert.ToDecimal(dh["Credit"]));
                Assert.Equal(saved, day[1].Rows.Cast<DataRow>().Sum(r => Convert.ToInt32(r["Vouchers"])));
                Assert.Equal(saved, day[2].Rows.Cast<DataRow>().Sum(r => Convert.ToInt32(r["Vouchers"])));
                // oldest first, no voucher twice, no cancelled one; its lines come along
                var ids = day[3].Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["VoucherId"])).ToList();
                Assert.Equal(ids.Count, ids.Distinct().Count());
                var dates = day[3].Rows.Cast<DataRow>().Select(r => (DateTime)r["VoucherDate"]).ToList();
                Assert.Equal(dates.OrderBy(d => d).ToList(), dates);
                Assert.DoesNotContain(pv1.Id, ids);
                Assert.True(day[4].Rows.Count >= ids.Count * 2);
                // Show cancelled: listed, never in the totals
                var withCx = await Day("2026-04-01", "2027-03-31", cancelled: 1);
                Assert.Equal(saved + cancelledCount, withCx[3].Rows.Count);
                Assert.Contains(pv1.Id, withCx[3].Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["VoucherId"])));
                Assert.Equal(dh["Debit"], withCx[0].Rows[0]["Debit"]);
                Assert.Equal(cancelledCount, Convert.ToInt32(withCx[0].Rows[0]["Cancelled"]));
                // a type filter: Receipt and Payment only
                var rp = await Day("2026-04-01", "2027-03-31", types: "3,4");
                Assert.All(rp[3].Rows.Cast<DataRow>(), r => Assert.Contains(Convert.ToInt32(r["VoucherTypeId"]), new[] { 3, 4 }));
                Assert.Equal(Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Voucher WHERE CompanyId = 7 AND LocationId = 1 AND Status = 1 AND VoucherTypeId IN (3, 4) AND VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'")), rp[3].Rows.Count);
                // paging: the second voucher alone
                if (ids.Count > 1)
                {
                    var pg = await Day("2026-04-01", "2027-03-31", skip: 1, take: 1);
                    Assert.Equal(ids[1], Convert.ToInt32(pg[3].Rows.Cast<DataRow>().Single()["VoucherId"]));
                    Assert.Equal(dh["Debit"], pg[0].Rows[0]["Debit"]);
                }
                // another tenant: nothing; a period with no voucher: one head row of zeros
                var none = await Day("2026-04-01", "2027-03-31", company: 8);
                Assert.Empty(none[3].Rows.Cast<DataRow>());
                Assert.Equal(0, Convert.ToInt32(none[0].Rows[0]["Vouchers"]));
                Assert.Equal(0m, Convert.ToDecimal((await Day("2020-01-01", "2020-01-31"))[0].Rows[0]["Debit"]));

                // ── Trial Balance (script 78): openings, period and closing of every ledger; equal totals ──
                await Exec(cs, Script("78_Finance_Trial_Balance.sql"));
                await Exec(cs, Script("78_Finance_Trial_Balance.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Tb(string from, string to, int company = 7, int zero = 0)
                    => Sets($"EXEC fin.sp_Report_TrialBalance @CompanyId = {company}, @LocationId = 1, @From = '{from}', @To = '{to}', @ShowZero = {zero}");
                static decimal D(DataRow r, string c) => Convert.ToDecimal(r[c]);
                var tb = await Tb("2026-04-01", "2027-03-31");
                var tl = tb[2].Rows.Cast<DataRow>().ToList();
                Assert.NotEmpty(tl);
                Assert.True(tb[1].Rows.Count > 20);                                         // every group comes for the tree
                // the period is the daybook's: debit = credit = the daybook total
                Assert.Equal(D(dh, "Debit"), tl.Sum(r => D(r, "Debit")));
                Assert.Equal(D(dh, "Credit"), tl.Sum(r => D(r, "Credit")));
                // closings add up to the openings entered (the difference in opening balances)
                var booksOpenings = Convert.ToDecimal(await Scalar("SELECT ISNULL(SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END), 0) FROM fin.LedgerOpening WHERE CompanyId = 7 AND LocationId = 1"));
                Assert.Equal(booksOpenings, tl.Sum(r => D(r, "BooksOpening")));
                Assert.Equal(booksOpenings, tl.Sum(r => D(r, "Opening") + D(r, "Debit") - D(r, "Credit")));
                // each closing = opening entered + every posting up to the To date (cancelled vouchers have none)
                foreach (var r in tl)
                {
                    var id = Convert.ToInt32(r["LedgerId"]);
                    var moved = Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {id} AND PostDate <= '2027-03-31'"));
                    Assert.Equal(D(r, "BooksOpening") + moved, D(r, "Opening") + D(r, "Debit") - D(r, "Credit"));
                }
                // a part month (from the 15th): the period from the postings alone
                var pm = (await Tb("2026-12-15", "2026-12-31"))[2].Rows.Cast<DataRow>().ToList();
                foreach (var r in pm)
                {
                    var id = Convert.ToInt32(r["LedgerId"]);
                    var dr = Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit), 0) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {id} AND PostDate BETWEEN '2026-12-15' AND '2026-12-31'"));
                    var before = Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {id} AND PostDate < '2026-12-15'"));
                    Assert.Equal(dr, D(r, "Debit"));
                    Assert.Equal(D(r, "BooksOpening") + before, D(r, "Opening"));
                }
                // the next year: income and expense start at zero, Profit & Loss A/c carries them; the sum stays the same
                var ny = (await Tb("2027-04-01", "2028-03-31"))[2].Rows.Cast<DataRow>().ToList();
                var plId = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'PROFIT_LOSS'"));
                var pnl = Convert.ToDecimal(await Scalar("SELECT ISNULL(SUM(p.Debit - p.Credit), 0) FROM fin.Posting p JOIN fin.Ledger l ON l.LedgerId = p.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE p.CompanyId = 7 AND p.LocationId = 1 AND g.Nature IN (3, 4) AND p.PostDate < '2027-04-01'"));
                Assert.NotEqual(0m, pnl);                                                    // the test data has income or expense
                var nature = (await Sets("SELECT l.LedgerId, g.Nature FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CompanyId = 7"))[0]
                    .Rows.Cast<DataRow>().ToDictionary(r => Convert.ToInt32(r["LedgerId"]), r => Convert.ToInt32(r["Nature"]));
                Assert.All(ny.Where(r => nature[Convert.ToInt32(r["LedgerId"])] >= 3 && Convert.ToInt32(r["LedgerId"]) != plId), r => Assert.Equal(0m, D(r, "Opening")));
                var plRow = ny.Single(r => Convert.ToInt32(r["LedgerId"]) == plId);
                var plBooks = D(plRow, "BooksOpening");
                var plMoved = Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {plId} AND PostDate < '2027-04-01'"));
                Assert.Equal(plBooks + plMoved + pnl, D(plRow, "Opening"));
                Assert.Equal(booksOpenings, ny.Sum(r => D(r, "Opening")));
                // the API's tree: group = sum of what is under it, Grand Total equal
                var tree = FinanceReportService.BuildTrialBalance(tb[1].ToList<TrialBalanceGroupRow>(), tb[2].ToList<TrialBalanceLedgerRow>());
                var rep = new TrialBalanceDto { Rows = tree };
                FinanceReportService.SetTrialBalanceTotals(rep, tb[2].ToList<TrialBalanceLedgerRow>());
                Assert.Equal(rep.ClosingDebit, rep.ClosingCredit);
                Assert.Equal(tl.Count, rep.Ledgers);
                // another tenant: nothing; ShowZero lists every ledger of the tenant
                Assert.Empty((await Tb("2026-04-01", "2027-03-31", company: 8))[2].Rows.Cast<DataRow>());
                Assert.Equal(Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 7")), (await Tb("2026-04-01", "2027-03-31", zero: 1))[2].Rows.Count);

                // ── Cash / Bank book (script 79): the cash and bank ledgers only, the Trial Balance's figures, months, cash below zero ──
                await Exec(cs, Script("79_Finance_Cash_Bank_Book.sql"));
                await Exec(cs, Script("79_Finance_Cash_Bank_Book.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Cbk(string from, string to, int company = 7, string ledger = "NULL", int zero = 0)
                    => Sets($"EXEC fin.sp_Report_CashBank @CompanyId = {company}, @LocationId = 1, @From = '{from}', @To = '{to}', @LedgerId = {ledger}, @ShowZero = {zero}");
                var kinds = (await Sets("SELECT l.LedgerId FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CompanyId = 7 AND g.LedgerKind IN (2, 3)"))[0]
                    .Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["LedgerId"])).ToHashSet();
                var cb = await Cbk("2026-04-01", "2027-03-31");
                var cl = cb[2].Rows.Cast<DataRow>().ToList();
                Assert.Contains(cl, r => Convert.ToInt32(r["LedgerId"]) == cash);
                Assert.Contains(cl, r => Convert.ToInt32(r["LedgerId"]) == federal);
                Assert.All(cl, r => Assert.Contains(Convert.ToInt32(r["LedgerId"]), kinds));
                Assert.All(cb[1].Rows.Cast<DataRow>(), r => Assert.Contains(Convert.ToInt32(r["LedgerKind"]), new[] { 2, 3 }));
                // the same opening, debit and credit as the Trial Balance
                foreach (var r in cl)
                {
                    var t = tl.Single(x => Convert.ToInt32(x["LedgerId"]) == Convert.ToInt32(r["LedgerId"]));
                    Assert.Equal((D(t, "Opening"), D(t, "Debit"), D(t, "Credit")), (D(r, "Opening"), D(r, "Debit"), D(r, "Credit")));
                }
                // a part month at both ends: the Trial Balance's figures for the same days
                var cpm = (await Cbk("2026-12-15", "2027-01-10"))[2].Rows.Cast<DataRow>().ToList();
                var tpm = (await Tb("2026-12-15", "2027-01-10"))[2].Rows.Cast<DataRow>().ToList();
                foreach (var r in cpm)
                {
                    var t = tpm.Single(x => Convert.ToInt32(x["LedgerId"]) == Convert.ToInt32(r["LedgerId"]));
                    Assert.Equal((D(t, "Opening"), D(t, "Debit"), D(t, "Credit")), (D(r, "Opening"), D(r, "Debit"), D(r, "Credit")));
                }
                // the month summary: the months add up to the period; a ledger that is not cash / bank gets nothing
                var fm = await Cbk("2026-04-01", "2027-03-31", ledger: federal.ToString());
                var fl = fm[2].Rows.Cast<DataRow>().Single();
                Assert.Equal(D(fl, "Debit"), fm[3].Rows.Cast<DataRow>().Sum(r => D(r, "Debit")));
                Assert.Equal(D(fl, "Credit"), fm[3].Rows.Cast<DataRow>().Sum(r => D(r, "Credit")));
                var months = FinanceReportService.BuildMonths(new DateTime(2026, 4, 1), new DateTime(2027, 3, 31), D(fl, "Opening"), fm[3].ToList<CashBankMonthRow>());
                Assert.Equal(12, months.Count);
                Assert.Equal(D(fl, "Opening") + D(fl, "Debit") - D(fl, "Credit"), months[^1].Closing);
                var rentRows = await Cbk("2026-04-01", "2027-03-31", ledger: rent.ToString());
                Assert.Empty(rentRows[2].Rows.Cast<DataRow>());
                // cash paid out beyond what it held: marked with the first day below zero and the lowest balance
                Assert.True(cl.All(r => r["LowBalance"] == DBNull.Value));
                var big = await Pv($"[{Plain(cash, "C", 90000)},{Plain(rent, "D", 90000)}]");
                Assert.True(big.Ok, big.Message);
                var low = (await Cbk("2026-04-01", "2027-03-31"))[2].Rows.Cast<DataRow>().Single(r => Convert.ToInt32(r["LedgerId"]) == cash);
                var cashOpen = D(low, "Opening");
                var byDay = (await Sets($"SELECT PostDate, SUM(Debit - Credit) AS Net FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {cash} AND PostDate BETWEEN '2026-04-01' AND '2027-03-31' GROUP BY PostDate ORDER BY PostDate"))[0]
                    .Rows.Cast<DataRow>().ToList();
                decimal run = cashOpen, min = decimal.MaxValue; DateTime? firstNeg = null;
                foreach (var r in byDay)
                {
                    run += D(r, "Net");
                    if (run < 0 && firstNeg == null) firstNeg = (DateTime)r["PostDate"];
                    min = Math.Min(min, run);
                }
                Assert.True(min < 0);
                Assert.Equal((min, firstNeg), (D(low, "LowBalance"), (DateTime?)(DateTime)low["LowDate"]));
                Assert.All((await Cbk("2026-04-01", "2027-03-31"))[2].Rows.Cast<DataRow>().Where(r => Convert.ToInt32(r["Kind"]) == 2), r => Assert.Equal(DBNull.Value, r["LowBalance"]));
                // the API's list: totals of the ledgers listed
                var list = FinanceReportService.BuildCashBank(cb[1].ToList<TrialBalanceGroupRow>(), cb[2].ToList<CashBankLedgerRow>());
                Assert.Equal(cl.Sum(r => D(r, "Opening") + D(r, "Debit") - D(r, "Credit")), list.Closing);
                // another tenant: nothing; ShowZero lists every cash and bank ledger
                Assert.Empty((await Cbk("2026-04-01", "2027-03-31", company: 8))[2].Rows.Cast<DataRow>());
                Assert.Equal(kinds.Count, (await Cbk("2026-04-01", "2027-03-31", zero: 1))[2].Rows.Count);

                // ── Profit & Loss (script 80): the income and expense ledgers of the Trial Balance; stock from Stock-in-Hand ──
                await Exec(cs, Script("80_Finance_Profit_Loss.sql"));
                await Exec(cs, Script("80_Finance_Profit_Loss.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Pnl(string from, string to, int company = 7)
                    => Sets($"EXEC fin.sp_Report_ProfitLoss @CompanyId = {company}, @LocationId = 1, @From = '{from}', @To = '{to}'");
                var plSets = await Pnl("2026-04-01", "2027-03-31");
                var tbNow = (await Tb("2026-04-01", "2027-03-31"))[2].Rows.Cast<DataRow>().ToList();
                var plLedgers = plSets[2].Rows.Cast<DataRow>().Where(r => !(bool)r["Stock"]).ToList();
                Assert.NotEmpty(plLedgers);
                // each income / expense ledger: the Trial Balance's period debit and credit (books start year: with its opening entered)
                foreach (var r in plLedgers)
                {
                    var t = tbNow.Single(x => Convert.ToInt32(x["LedgerId"]) == Convert.ToInt32(r["LedgerId"]));
                    Assert.Equal(D(t, "Opening") + D(t, "Debit") - D(t, "Credit"), D(r, "Debit") - D(r, "Credit"));
                }
                // every income / expense ledger the Trial Balance has a movement for is here
                Assert.Equal(tbNow.Where(x => nature[Convert.ToInt32(x["LedgerId"])] >= 3 && (D(x, "Opening") != 0 || D(x, "Debit") != 0 || D(x, "Credit") != 0))
                                  .Select(x => Convert.ToInt32(x["LedgerId"])).OrderBy(x => x),
                             plLedgers.Select(x => Convert.ToInt32(x["LedgerId"])).OrderBy(x => x));
                // the API: nett profit = − Σ (debit − credit) of income and expense + closing stock − opening stock; the sides agree
                var pl = FinanceReportService.BuildProfitLoss(plSets[1].ToList<ProfitLossGroupRow>(), plSets[2].ToList<ProfitLossLedgerRow>());
                Assert.Equal(-plLedgers.Sum(r => D(r, "Debit") - D(r, "Credit")) + pl.ClosingStock - pl.OpeningStock, pl.NettProfit);
                Assert.Equal(pl.OpeningStock + pl.DirectCost + Math.Max(0, pl.GrossProfit), pl.TradingTotal);
                Assert.Equal(pl.Sales + pl.ClosingStock + Math.Max(0, -pl.GrossProfit), pl.TradingTotal);
                Assert.Equal(pl.IndirectIncomes + Math.Max(0, pl.GrossProfit) + Math.Max(0, -pl.NettProfit), pl.PlTotal);
                // stock: a Stock-in-Hand ledger with an opening shows it on both days when nothing moved
                var stockGroup = Convert.ToInt32(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND LedgerKind = 7"));
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {stockGroup}, N'Stock of Spare Parts');");
                var stockId = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Stock of Spare Parts'"));
                await Exec(cs, $"INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr) VALUES ({stockId}, 1, 7, 38000, 'D');");
                var withStock = await Pnl("2026-04-01", "2027-03-31");
                var st = FinanceReportService.BuildProfitLoss(withStock[1].ToList<ProfitLossGroupRow>(), withStock[2].ToList<ProfitLossLedgerRow>());
                Assert.Equal((38000m, 38000m, pl.NettProfit), (st.OpeningStock, st.ClosingStock, st.NettProfit));
                // a part month and a later year: only the movements of those days, no opening entered
                foreach (var (pf, pt) in new[] { ("2026-12-15", "2027-01-10"), ("2027-04-01", "2028-03-31") })
                    foreach (var r in (await Pnl(pf, pt))[2].Rows.Cast<DataRow>().Where(r => !(bool)r["Stock"]))
                    {
                        var id = Convert.ToInt32(r["LedgerId"]);
                        var net = Convert.ToDecimal(await Scalar($"SELECT ISNULL(SUM(Debit - Credit), 0) FROM fin.Posting WHERE CompanyId = 7 AND LocationId = 1 AND LedgerId = {id} AND PostDate BETWEEN '{pf}' AND '{pt}'"));
                        Assert.Equal(net, D(r, "Debit") - D(r, "Credit"));
                    }
                Assert.Equal(0, (await Pnl("2026-04-01", "2027-03-31", company: 8))[2].Rows.Count);

                // ── Balance Sheet (script 81): the asset and liability ledgers of the Trial Balance; the profit line; equal sides ──
                await Exec(cs, Script("81_Finance_Balance_Sheet.sql"));
                await Exec(cs, Script("81_Finance_Balance_Sheet.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Bsh(string from, string to, int company = 7)
                    => Sets($"EXEC fin.sp_Report_BalanceSheet @CompanyId = {company}, @LocationId = 1, @From = '{from}', @To = '{to}'");
                async Task<BalanceSheetDto> BsOf(string from, string to)
                {
                    var b = await Bsh(from, to);
                    var p = await Pnl(from, to);
                    var np = FinanceReportService.BuildProfitLoss(p[1].ToList<ProfitLossGroupRow>(), p[2].ToList<ProfitLossLedgerRow>()).NettProfit;
                    var x = b[3].Rows[0];
                    return FinanceReportService.BuildBalanceSheet(b[1].ToList<BalanceSheetGroupRow>(), b[2].ToList<BalanceSheetLedgerRow>(), D(x, "PriorProfit"), np, D(x, "OpeningDifference"));
                }
                var openingsNow = Convert.ToDecimal(await Scalar("SELECT ISNULL(SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END), 0) FROM fin.LedgerOpening WHERE CompanyId = 7 AND LocationId = 1"));
                var bs = await Bsh("2026-04-01", "2027-03-31");
                var bl = bs[2].Rows.Cast<DataRow>().ToList();
                var tbBs = (await Tb("2026-04-01", "2027-03-31"))[2].Rows.Cast<DataRow>().ToList();
                var natureNow = (await Sets("SELECT l.LedgerId, g.Nature FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CompanyId = 7"))[0]
                    .Rows.Cast<DataRow>().ToDictionary(r => Convert.ToInt32(r["LedgerId"]), r => Convert.ToInt32(r["Nature"]));
                Assert.All(bs[1].Rows.Cast<DataRow>(), r => Assert.Contains(Convert.ToInt32(r["Nature"]), new[] { 1, 2 }));
                // each ledger: the Trial Balance's opening, debit, credit; every asset / liability ledger with something is here
                foreach (var r in bl)
                {
                    var t = tbBs.Single(x => Convert.ToInt32(x["LedgerId"]) == Convert.ToInt32(r["LedgerId"]));
                    Assert.Equal((D(t, "Opening"), D(t, "Debit"), D(t, "Credit")), (D(r, "Opening"), D(r, "Debit"), D(r, "Credit")));
                }
                Assert.Equal(tbBs.Where(x => natureNow[Convert.ToInt32(x["LedgerId"])] <= 2 && (D(x, "Opening") != 0 || D(x, "Debit") != 0 || D(x, "Credit") != 0))
                                 .Select(x => Convert.ToInt32(x["LedgerId"])).OrderBy(x => x),
                             bl.Select(x => Convert.ToInt32(x["LedgerId"])).OrderBy(x => x));
                Assert.Equal(0m, D(bs[3].Rows[0], "PriorProfit"));                          // the books start: nothing before
                Assert.Equal(openingsNow, D(bs[3].Rows[0], "OpeningDifference"));
                // the API: the profit line is the Profit & Loss page's; the only gap is the openings' difference; the sides agree
                foreach (var (bf, bt) in new[] { ("2026-04-01", "2027-03-31"), ("2026-12-15", "2027-01-10"), ("2027-04-01", "2028-03-31") })
                {
                    var b = await BsOf(bf, bt);
                    Assert.Equal(openingsNow, b.Difference);
                    Assert.Equal(b.TotalAssets, b.TotalLiabilities);
                }
                // a later period carries the profit of the days before it
                var fy1 = await BsOf("2026-04-01", "2027-03-31");
                var fy2 = await BsOf("2027-04-01", "2028-03-31");
                Assert.Equal(fy1.PlTotal, fy2.PlOpening);
                var p1 = await Pnl("2026-04-01", "2026-12-14");
                var npBefore = FinanceReportService.BuildProfitLoss(p1[1].ToList<ProfitLossGroupRow>(), p1[2].ToList<ProfitLossLedgerRow>()).NettProfit;
                Assert.Equal(npBefore, D((await Bsh("2026-12-15", "2027-01-10"))[3].Rows[0], "PriorProfit"));
                Assert.Equal(0, (await Bsh("2026-04-01", "2027-03-31", company: 8))[2].Rows.Count);

                // ── Voucher Register (script 82): months, the list with filters, out of order over the whole series ──
                await Exec(cs, Script("82_Finance_Voucher_Register.sql"));
                await Exec(cs, Script("82_Finance_Voucher_Register.sql"));   // twice: safe to re-run
                Task<DataTableCollection> Reg(string extra = "", int company = 7)
                    => Sets($"EXEC fin.sp_Voucher_Register @CompanyId = {company}, @LocationId = 1, @From = '2026-04-01', @To = '2027-03-31', @Status = 0{extra}");
                var allV = Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Voucher WHERE CompanyId = 7 AND LocationId = 1 AND Status IN (1, 3) AND VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'"));
                var savedAmt = Convert.ToDecimal(await Scalar("SELECT ISNULL(SUM(Amount), 0) FROM fin.Voucher WHERE CompanyId = 7 AND LocationId = 1 AND Status = 1 AND VoucherDate BETWEEN '2026-04-01' AND '2027-03-31'"));
                Assert.True(allV > 1);
                var reg = await Reg();
                Assert.Equal((allV, savedAmt), (Convert.ToInt32(reg[0].Rows[0]["RowsFound"]), D(reg[0].Rows[0], "Amount")));
                Assert.Equal(allV, reg[1].Rows.Count);
                // in series and number order; lines only of the rows listed
                var regRows = reg[1].Rows.Cast<DataRow>().ToList();
                var seqOf = (await Sets("SELECT VoucherId, SeqNo FROM fin.Voucher WHERE CompanyId = 7"))[0].Rows.Cast<DataRow>().ToDictionary(r => Convert.ToInt32(r["VoucherId"]), r => Convert.ToInt32(r["SeqNo"]));
                foreach (var grp in regRows.GroupBy(r => Convert.ToInt32(r["SeriesId"])))
                    Assert.Equal(grp.Select(r => Convert.ToInt32(r["RowNo"])).OrderBy(x => x), grp.OrderBy(r => seqOf[Convert.ToInt32(r["VoucherId"])]).Select(r => Convert.ToInt32(r["RowNo"])));
                Assert.All(reg[2].Rows.Cast<DataRow>(), l => Assert.Contains(regRows, r => Convert.ToInt32(r["VoucherId"]) == Convert.ToInt32(l["VoucherId"])));
                // the months: the same counts and total
                var regMonths = await Sets("EXEC fin.sp_Voucher_RegisterMonths @CompanyId = 7, @LocationId = 1, @From = '2026-04-01', @To = '2027-03-31'");
                var mRows = regMonths[1].Rows.Cast<DataRow>().ToList();
                Assert.Equal(allV, mRows.Sum(r => Convert.ToInt32(r["Vouchers"]) + Convert.ToInt32(r["Cancelled"])));
                Assert.Equal(savedAmt, mRows.Sum(r => D(r, "Amount")));
                // filters: a ledger on any line; saved only; a type list; paging; another tenant sees nothing
                var aLedger = Convert.ToInt32(reg[2].Rows[0]["LedgerId"]);
                var withLedger = Convert.ToInt32(await Scalar($"SELECT COUNT(DISTINCT e.VoucherId) FROM fin.VoucherLedgerEntry e JOIN fin.Voucher v ON v.VoucherId = e.VoucherId WHERE v.CompanyId = 7 AND v.LocationId = 1 AND v.Status IN (1, 3) AND v.VoucherDate BETWEEN '2026-04-01' AND '2027-03-31' AND e.LedgerId = {aLedger}"));
                Assert.Equal(withLedger, (await Reg($", @LedgerId = {aLedger}"))[1].Rows.Count);
                Assert.All((await Sets("EXEC fin.sp_Voucher_Register @CompanyId = 7, @LocationId = 1, @From = '2026-04-01', @To = '2027-03-31'"))[1].Rows.Cast<DataRow>(), r => Assert.Equal(1, Convert.ToInt32(r["Status"])));
                Assert.Equal(0, (await Reg(", @Types = N'0'"))[1].Rows.Count);
                Assert.Equal(1, (await Reg(", @Skip = 1, @Take = 1"))[1].Rows.Count);
                Assert.Equal(0, (await Reg(company: 8))[1].Rows.Count);
                // out of order: the last voucher of a series dated before the one before it is marked, with that voucher
                var last = regRows.GroupBy(r => Convert.ToInt32(r["SeriesId"])).First(g => g.Count() > 1).OrderBy(r => Convert.ToInt32(r["RowNo"])).ToList();   // in number order
                var (lastId, prevNo) = (Convert.ToInt32(last[^1]["VoucherId"]), last[^2]["VoucherNo"].ToString());
                var oldDate = Convert.ToDateTime(last[^1]["VoucherDate"]);
                await Exec(cs, $"UPDATE fin.Voucher SET VoucherDate = '{Convert.ToDateTime(last[^2]["VoucherDate"]).AddDays(-1):yyyy-MM-dd}' WHERE VoucherId = {lastId};");
                var ooo = (await Reg())[1].Rows.Cast<DataRow>().Single(r => Convert.ToInt32(r["VoucherId"]) == lastId);
                Assert.Equal(prevNo, ooo["PrevNo"].ToString());
                Assert.True(Convert.ToInt32((await Sets("EXEC fin.sp_Voucher_RegisterMonths @CompanyId = 7, @LocationId = 1, @From = '2026-04-01', @To = '2027-03-31'"))[0].Rows[0]["OutOfOrder"]) >= 1);
                // even when a filter hides the voucher before it
                var onlyIt = (await Reg($", @Search = N'{ooo["VoucherNo"]}'"))[1].Rows.Cast<DataRow>().Single(r => Convert.ToInt32(r["VoucherId"]) == lastId);
                Assert.Equal(prevNo, onlyIt["PrevNo"].ToString());
                await Exec(cs, $"UPDATE fin.Voucher SET VoucherDate = '{oldDate:yyyy-MM-dd}' WHERE VoucherId = {lastId};");
                Assert.All((await Reg())[1].Rows.Cast<DataRow>().Where(r => Convert.ToInt32(r["VoucherId"]) == lastId), r => Assert.Equal(DBNull.Value, r["PrevNo"]));

                // ---- Outstanding and Group Vouchers (page 20): ProjectDB 83 ----
                await Exec(cs, Script("83_Finance_Outstanding_Group_Vouchers.sql"));
                await Exec(cs, Script("83_Finance_Outstanding_Group_Vouchers.sql"));   // twice: safe to re-run
                async Task<OutstandingDto> Outs(string asOn)
                {
                    var s = await Sets($"EXEC fin.sp_Report_Outstanding @CompanyId = 7, @LocationId = 1, @AsOn = '{asOn}'");
                    Assert.Equal(4, s.Count);
                    return FinanceReportService.BuildOutstanding(s[1].ToList<OutstandingPartyRow>(), s[2].ToList<OutstandingRefRow>(), s[3].ToList<OutstandingEntryRow>(), DateTime.Parse(asOn), false);
                }
                // the day before RV/0001: both opening bills of Ravi are open in full
                var outBefore = await Outs("2026-12-20");
                var raviBefore = outBefore.Receivables.Parties.Single(p => p.LedgerId == ravi);
                Assert.Equal(new[] { "INV-0412 12500.00", "INV-0448 15000.00" }, raviBefore.Lines.Where(l => l.Kind == "bill").Select(l => $"{l.RefNo} {l.Pending:0.00}"));
                // every party adds up to its balance, on both sides
                var later = await Outs("2027-03-31");
                Assert.All(later.Receivables.Parties.Concat(later.Payables.Parties), p => Assert.Equal(p.Balance, p.Lines.Sum(l => l.Pending)));
                // a bill shows what the saved (not cancelled) vouchers left of it
                var live412 = Convert.ToDecimal(await Scalar($"SELECT 12500 - ISNULL(SUM(a.Amount), 0) FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId WHERE a.OpeningBillId = {inv412} AND v.Status <> 3"));
                Assert.Equal(live412, later.Receivables.Parties.Concat(later.Payables.Parties).Where(p => p.LedgerId == ravi).SelectMany(p => p.Lines).Where(l => l.RefNo == "INV-0412").Sum(l => Math.Abs(l.Pending)));
                // another tenant sees nothing
                Assert.Equal(0, (await Sets("EXEC fin.sp_Report_Outstanding @CompanyId = 8, @LocationId = 1, @AsOn = '2027-03-31'"))[1].Rows.Count);

                // group vouchers: the balance runs from the opening to the closing
                var gv = await Sets($"EXEC fin.sp_Report_GroupVouchers @CompanyId = 7, @LocationId = 1, @GroupId = {debtors}, @From = '2026-04-01', @To = '2027-03-31'");
                var gh = gv[0].Rows[0];
                var gRows = gv[1].Rows.Cast<DataRow>().ToList();
                Assert.Equal(Convert.ToInt32(gh["RowsFound"]), gRows.Count);
                Assert.NotEmpty(gRows);
                Assert.Equal(Convert.ToDecimal(gh["Opening"]) + Convert.ToDecimal(gh["Debit"]) - Convert.ToDecimal(gh["Credit"]), Convert.ToDecimal(gRows[^1]["Balance"]));
                Assert.Contains(gRows, r => Convert.ToInt32(r["LedgerId"]) == ravi);
                Assert.Equal(DBNull.Value, (await Sets($"EXEC fin.sp_Report_GroupVouchers @CompanyId = 8, @LocationId = 1, @GroupId = {debtors}, @From = '2026-04-01', @To = '2027-03-31'"))[0].Rows[0]["GroupName"]);
                var page2 = (await Sets($"EXEC fin.sp_Report_GroupVouchers @CompanyId = 7, @LocationId = 1, @GroupId = {debtors}, @From = '2026-04-01', @To = '2027-03-31', @Skip = 1, @Take = 1"))[1];
                if (gRows.Count > 1) Assert.Equal(gRows[1]["RowNo"], Assert.Single(page2.Rows.Cast<DataRow>())["RowNo"]);

                // ---- Credit / Debit Note, batches and schedules (page 21): ProjectDB 84 ----
                await Exec(cs, Script("84_Finance_Notes_Batches_Recurring.sql"));
                await Exec(cs, Script("84_Finance_Notes_Batches_Recurring.sql"));   // twice: safe to re-run
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {expenses}, N'Trade Discount Given');");
                var discount = Id(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Trade Discount Given'"));
                var cnSeries = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 7 AND IsDefault = 1"));
                var dnSeries = Id(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 8 AND IsDefault = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> Note(int type, string lines, string reason = "3", int id = 0, long? version = null)
                    => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = {(version?.ToString() ?? "NULL")}, @VoucherTypeId = {type}, "
                            + $"@SeriesId = {(type == 7 ? cnSeries : dnSeries)}, @VoucherDate = '2026-12-21', @PeriodKey = '2026-27', @Template = N'{(type == 7 ? "CN" : "DN")}/{{N}}', "
                            + $"@Lines = N'{lines}', @UserId = 1, @NoteReason = {reason}");
                var p448 = await Pending(inv448);
                // a credit note of 590 against INV-0448: the party credited, the discount debited
                var cn = await Note(7, $"[{Party(ravi, 590, Against(inv448, 590))},{Plain(discount, "D", 590)}]");
                Assert.True(cn.Ok, cn.Message);
                Assert.Equal("CN/0001", cn.No);
                Assert.Equal(p448 - 590, await Pending(inv448));
                Assert.Equal(3, Convert.ToInt32(await Scalar($"SELECT NoteReason FROM fin.Voucher WHERE VoucherId = {cn.Id}")));
                var cnGet = await Sets($"EXEC fin.sp_Voucher_Get @CompanyId = 7, @VoucherId = {cn.Id}");
                Assert.Equal(3, Convert.ToInt32(cnGet[0].Rows[0]["NoteReason"]));
                Assert.Equal(DBNull.Value, cnGet[0].Rows[0]["BatchId"]);
                Assert.Contains("\"noteReason\":3", (string)(await Scalar($"SELECT Snapshot FROM fin.VoucherAudit WHERE VoucherId = {cn.Id} AND Version = 1"))!);
                await AssertBooksBalance();
                // refusals
                Assert.Equal("Choose the reason.", (await Note(7, $"[{Party(ravi, 10, "")},{Plain(discount, "D", 10)}]", "NULL")).Message);
                Assert.Equal("Choose the reason.", (await Note(7, $"[{Party(ravi, 10, "")},{Plain(discount, "D", 10)}]", "9")).Message);
                Assert.Equal("The party must be a customer or supplier ledger (Sundry Debtors / Creditors or their sub-groups).",
                    (await Note(7, $"[{Plain(rent, "C", 10)},{Plain(discount, "D", 10)}]")).Message);
                Assert.Equal("A line cannot be the party itself or a cash / bank ledger (use a Receipt or Payment).",
                    (await Note(7, $"[{Party(ravi, 10, "")},{Plain(cash, "D", 10)}]")).Message);
                Assert.Equal("A line cannot be the party itself or a cash / bank ledger (use a Receipt or Payment).",
                    (await Note(7, $"[{Party(ravi, 10, "")},{Plain(ravi, "D", 10)}]")).Message);
                Assert.Equal("Line 2: a credit note line is a debit (Dr).", (await Note(7, $"[{Party(ravi, 20, "")},{Plain(discount, "D", 30)},{Plain(rent, "C", 10)}]")).Message);
                Assert.Equal($"INV-0448 has {VoucherRules.Money(p448 - 590)} pending. You typed {VoucherRules.Money(p448)}.",
                    (await Note(7, $"[{Party(ravi, p448, Against(inv448, p448))},{Plain(discount, "D", p448)}]")).Message);
                Assert.Equal("Party: a debit note debits the party (Dr).", (await Note(8, $"[{Party(kes, 10, "")},{Plain(rent, "D", 10)}]")).Message);
                // a debit note to the supplier against KES/1185: the supplier debited, purchase returns credited
                var k1185Before = await Pending(k1185);
                var dn = await Note(8, $"[{Paid(kes, 1000, Against(k1185, 1000))},{Plain(rent, "C", 1000)}]", "1");
                Assert.True(dn.Ok, dn.Message);
                Assert.Equal("DN/0001", dn.No);
                Assert.Equal(k1185Before - 1000, await Pending(k1185));
                // cancelling the credit note puts the bill back
                Assert.True((await Answer($"EXEC fin.sp_Voucher_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {cn.Id}, @Version = {await Version(cn.Id)}, @Reason = N'Wrong rate', @UserId = 1")).Ok);
                Assert.Equal(p448, await Pending(inv448));
                // a note reason is not kept on another type
                var jvPlain = await Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherTypeId = 5, @SeriesId = {series}, @VoucherDate = '2026-12-21', @PeriodKey = '2026-27', "
                                         + $"@Template = N'JV/26-27/{{N}}', @Lines = N'[{Plain(rent, "D", 50)},{Plain(cash, "C", 50)}]', @UserId = 1, @NoteReason = 2");
                Assert.True(jvPlain.Ok, jvPlain.Message);
                Assert.Equal(DBNull.Value, await Scalar($"SELECT NoteReason FROM fin.Voucher WHERE VoucherId = {jvPlain.Id}"));

                // a batch: two copies saved in it, then undone at once
                async Task<int> Batch(int source, int? schedule = null) => Id(await Scalar($"EXEC fin.sp_VoucherBatch_Start @CompanyId = 7, @LocationId = 1, @Source = {source}, @SourceVoucherId = {jvPlain.Id}, @ScheduleId = {(schedule?.ToString() ?? "NULL")}, @UserId = 1"));
                Task<(bool Ok, string Message, int Id, string? No)> InBatch(int batch, string date)
                    => Answer($"EXEC fin.sp_Voucher_Save @CompanyId = 7, @LocationId = 1, @VoucherTypeId = 5, @SeriesId = {series}, @VoucherDate = '{date}', @PeriodKey = '2026-27', "
                            + $"@Template = N'JV/26-27/{{N}}', @Lines = N'[{Plain(rent, "D", 25000)},{Plain(cash, "C", 25000)}]', @UserId = 1, @BatchId = {batch}");
                var b1 = await Batch(1);
                Assert.True((await InBatch(b1, "2027-01-01")).Ok);
                Assert.True((await InBatch(b1, "2027-02-01")).Ok);
                var batchSets = await Sets("EXEC fin.sp_VoucherBatch_List @CompanyId = 7, @LocationId = 1");
                var bRow = batchSets[0].Rows.Cast<DataRow>().Single(r => Convert.ToInt32(r["BatchId"]) == b1);
                Assert.Equal((2, 50000m), (Convert.ToInt32(bRow["VoucherCount"]), Convert.ToDecimal(bRow["Total"])));
                Assert.Equal(2, batchSets[1].Rows.Cast<DataRow>().Count(r => Convert.ToInt32(r["BatchId"]) == b1));
                Assert.Equal(RecurringRules.BatchNo(b1), bRow["BatchNo"].ToString());
                var rentBefore = await Month(rent);
                // another tenant or branch cannot undo it; a reason is needed
                Assert.Equal("Batch not found.", (await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 8, @LocationId = 1, @BatchId = {b1}, @Reason = N'x', @UserId = 1")).Message);
                Assert.StartsWith("This batch belongs to another branch", (await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 7, @LocationId = 3, @BatchId = {b1}, @Reason = N'x', @UserId = 1")).Message);
                Assert.Equal("Type why the batch is undone.", (await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 7, @LocationId = 1, @BatchId = {b1}, @Reason = N' ', @UserId = 1")).Message);
                var undo = await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 7, @LocationId = 1, @BatchId = {b1}, @Reason = N'Rent agreement changed', @UserId = 1");
                Assert.True(undo.Ok, undo.Message);
                Assert.Equal($"{RecurringRules.BatchNo(b1)} undone: 2 vouchers cancelled.", undo.Message);
                Assert.Equal(rentBefore - 50000m, await Month(rent));
                Assert.Equal(2, Id(await Scalar($"SELECT COUNT(*) FROM fin.Voucher WHERE BatchId = {b1} AND Status = 3 AND CancelReason LIKE N'B-%undone: Rent agreement changed'")));
                Assert.Equal(2, Id(await Scalar($"SELECT COUNT(*) FROM fin.VoucherAudit a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId WHERE v.BatchId = {b1} AND a.Action = 'X'")));
                await AssertBooksBalance();
                Assert.EndsWith("is already undone.", (await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 7, @LocationId = 1, @BatchId = {b1}, @Reason = N'again', @UserId = 1")).Message);
                // an undone batch takes no more vouchers
                var late = await InBatch(b1, "2027-03-01");
                Assert.True(late.Ok);
                Assert.Equal(DBNull.Value, await Scalar($"SELECT BatchId FROM fin.Voucher WHERE VoucherId = {late.Id}"));

                // a schedule: saved, posted in a batch, and the undo puts it back where it was
                Task<(bool Ok, string Message, int Id, string? No)> Sched(string name, int voucher, int id = 0, long? version = null, int company = 7)
                    => Answer($"EXEC fin.sp_Recurring_Save @CompanyId = {company}, @LocationId = 1, @ScheduleId = {id}, @Version = {(version?.ToString() ?? "NULL")}, @Name = N'{name}', "
                            + $"@VoucherId = {voucher}, @SeriesId = {series}, @Frequency = 3, @DayOfMonth = 1, @StartDate = '2027-01-01', @NextDate = '2027-01-01', @UserId = 1");
                var sc = await Sched("Rent Koratty", jvPlain.Id);
                Assert.True(sc.Ok, sc.Message);
                Assert.Equal("A schedule named Rent Koratty already exists at this branch.", (await Sched("Rent Koratty", jvPlain.Id)).Message);
                Assert.Equal("A cancelled voucher cannot be copied.", (await Sched("From a cancelled one", cn.Id)).Message);
                Assert.Equal("Choose a saved voucher of this branch to copy.", (await Sched("Other tenant", jvPlain.Id, company: 8)).Message);
                var schedRow = (await Sets("EXEC fin.sp_Recurring_List @CompanyId = 7, @LocationId = 1"))[0].Rows.Cast<DataRow>().Single(r => Convert.ToInt32(r["ScheduleId"]) == sc.Id);
                Assert.Equal((false, true, 0), (Convert.ToBoolean(schedRow["AutoPost"]), Convert.ToBoolean(schedRow["IsActive"]), Convert.ToInt32(schedRow["RunsDone"])));
                Assert.Empty((await Sets("EXEC fin.sp_Recurring_List @CompanyId = 7, @AutoDueOn = '2027-12-31'"))[0].Rows);   // Ask me first: never in the night run
                var b2 = await Batch(2, sc.Id);
                var posted = await InBatch(b2, "2027-01-01");
                await Exec(cs, $"EXEC fin.sp_Recurring_Posted @CompanyId = 7, @ScheduleId = {sc.Id}, @BatchId = {b2}, @VoucherId = {posted.Id}, @Runs = 1, @NextDate = '2027-02-01', @UserId = 1");
                Assert.Equal((1, "2027-02-01"), (Id(await Scalar($"SELECT RunsDone FROM fin.RecurringSchedule WHERE ScheduleId = {sc.Id}")),
                                                 Convert.ToDateTime(await Scalar($"SELECT NextDate FROM fin.RecurringSchedule WHERE ScheduleId = {sc.Id}")).ToString("yyyy-MM-dd")));
                Assert.True((await Answer($"EXEC fin.sp_VoucherBatch_Undo @CompanyId = 7, @LocationId = 1, @BatchId = {b2}, @Reason = N'Wrong month', @UserId = 1")).Ok);
                Assert.Equal((0, "2027-01-01"), (Id(await Scalar($"SELECT RunsDone FROM fin.RecurringSchedule WHERE ScheduleId = {sc.Id}")),
                                                 Convert.ToDateTime(await Scalar($"SELECT NextDate FROM fin.RecurringSchedule WHERE ScheduleId = {sc.Id}")).ToString("yyyy-MM-dd")));
                // paused, then posting automatically: only an active automatic one is in the night run
                Assert.Equal("Schedule paused.", (await Answer($"EXEC fin.sp_Recurring_SetActive @CompanyId = 7, @LocationId = 1, @ScheduleId = {sc.Id}, @IsActive = 0, @UserId = 1")).Message);
                await Exec(cs, $"UPDATE fin.RecurringSchedule SET AutoPost = 1 WHERE ScheduleId = {sc.Id}");
                Assert.Empty((await Sets("EXEC fin.sp_Recurring_List @CompanyId = 7, @AutoDueOn = '2027-12-31'"))[0].Rows);
                Assert.Equal("Schedule resumed.", (await Answer($"EXEC fin.sp_Recurring_SetActive @CompanyId = 7, @LocationId = 1, @ScheduleId = {sc.Id}, @IsActive = 1, @UserId = 1")).Message);
                Assert.Single((await Sets("EXEC fin.sp_Recurring_List @CompanyId = 7, @AutoDueOn = '2027-12-31'"))[0].Rows);
                Assert.Empty((await Sets("EXEC fin.sp_Recurring_List @CompanyId = 7, @AutoDueOn = '2026-12-31'"))[0].Rows);
                Assert.Equal("Schedule not found in this branch.", (await Answer($"EXEC fin.sp_Recurring_SetActive @CompanyId = 8, @LocationId = 1, @ScheduleId = {sc.Id}, @IsActive = 0, @UserId = 1")).Message);
                await AssertBooksBalance();
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
