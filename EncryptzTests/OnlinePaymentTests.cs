using System.Data;
using System.Net;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 85: online payments through Razorpay, payment links and the payment step of Create tenant.</summary>
    [Collection("DevDb")]
    public class OnlinePaymentTests
    {
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";
        private static readonly DateTime Today = new(2026, 12, 14);

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs"))) dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", "85_Online_Payments.sql")).Replace("\r\n", "\n");
        }

        [Fact]
        public void The_script_only_adds_and_starts_switched_off()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION)\b", s);
            Assert.Matches(@"'RazorpayMode',\s*N?'Off'", s);
            foreach (Match m in Regex.Matches(s, @"CREATE TABLE dbo\.(\w+)"))
                Assert.Contains($"OBJECT_ID('dbo.{m.Groups[1].Value}'", s.Replace("OBJECT_ID(N'", "OBJECT_ID('"));
        }

        // ── what is paid ─────────────────────────────────────────────────

        private static PayFacts Facts(string state = "Trial", DateTime? trial = null, DateTime? period = null, decimal? asked = null) => new()
        {
            Company = new PayCompany { CompanyId = 5, CompanyName = "MEERA COOL CARE", Enforced = true, SellerStateCode = "32", Address = "12/4 Market Road", City = "Palakkad" },
            Subscriptions = { new PaySubscription { ModuleId = 3, ModuleName = "CRM", PlanId = 10, PlanName = "Basic", State = state, TrialEndsOn = trial, PeriodEndsOn = period, GraceDays = 7, BillingCycle = "Monthly" } },
            Plans = { new PayPlan { PlanId = 10, ModuleId = 3, ModuleName = "CRM", PlanName = "Basic", IsPublic = true }, new PayPlan { PlanId = 11, ModuleId = 3, ModuleName = "CRM", PlanName = "Standard", IsPublic = true },
                      new PayPlan { PlanId = 12, ModuleId = 3, ModuleName = "CRM", PlanName = "Special", IsPublic = false } },
            Prices = { new PayPlanPrice { PlanPriceId = 1, PlanId = 10, BillingCycle = "Monthly", Price = 499, GstPercent = 18, EffectiveFrom = new(2026, 1, 1) },
                       new PayPlanPrice { PlanPriceId = 2, PlanId = 11, BillingCycle = "Monthly", Price = 799, GstPercent = 18, EffectiveFrom = new(2026, 1, 1) },
                       new PayPlanPrice { PlanPriceId = 3, PlanId = 12, BillingCycle = "Monthly", Price = 100, GstPercent = 18, EffectiveFrom = new(2026, 1, 1) } },
            Requests = asked == null ? new() : new() { new PayOpenRequest { ModuleId = 3, WantedPlanId = 10, BillingCycle = "Monthly", Price = asked, GstPercent = 18, Source = "SignUp" } }
        };
        private static PayPick Pick(int plan = 10, string cycle = "Monthly") => new() { ModuleId = 3, PlanId = plan, BillingCycle = cycle };

        [Fact]
        public void The_free_days_are_kept_and_the_paid_period_starts_after_them()
        {
            var (items, problem) = OnlinePayRules.Quote(Facts(trial: new(2026, 12, 28)), new[] { Pick() }, Today, false);
            Assert.Null(problem);
            var i = Assert.Single(items);
            Assert.Equal((new DateTime(2026, 12, 28), new DateTime(2026, 12, 29), new DateTime(2027, 1, 28)), (i.FreeUntil!.Value, i.PaidFrom!.Value, i.PaidUntil!.Value));
            Assert.Equal(588.82m, OnlinePayRules.Total(items, "32", "32"));
            Assert.Equal(588.82m, OnlinePayRules.Total(items, "33", "32"));
            Assert.Equal(58882, OnlinePayRules.Paise(588.82m));
        }

        [Fact]
        public void A_trial_that_is_over_is_paid_from_today_and_a_renewal_from_the_day_after()
        {
            var over = OnlinePayRules.Quote(Facts("Grace", trial: new(2026, 12, 10)), new[] { Pick() }, Today, false).Items.Single();
            Assert.Equal((Today, (DateTime?)null), (over.PaidFrom!.Value, over.FreeUntil));
            var renew = OnlinePayRules.Quote(Facts("Active", period: new(2026, 12, 20)), new[] { Pick() }, Today, false).Items.Single();
            Assert.Equal(new DateTime(2026, 12, 21), renew.PaidFrom);
        }

        [Fact]
        public void The_price_shown_when_the_plan_was_chosen_is_kept()
            => Assert.Equal(450, OnlinePayRules.Quote(Facts(trial: new(2026, 12, 28), asked: 450), new[] { Pick() }, Today, false).Items.Single().Price);

        [Fact]
        public void What_cannot_be_paid_is_refused()
        {
            string? P(PayFacts f, bool platform, params PayPick[] picks) => OnlinePayRules.Quote(f, picks, Today, platform).Problem;
            var trial = Facts(trial: new(2026, 12, 28));
            Assert.Equal("There is nothing to pay.", P(trial, false));
            Assert.Equal("Each application once.", P(trial, false, Pick(), Pick(11)));
            Assert.Contains("no price", P(trial, false, Pick(cycle: "Yearly")));
            Assert.Contains("no price", P(trial, false, Pick(cycle: "Weekly")));
            Assert.NotNull(P(trial, false, Pick(12)));                     // a plan not on sale
            Assert.Null(P(trial, true, Pick(12)));                         // unless the platform asks
            Assert.NotNull(P(trial, true, Pick(99)));
            Assert.Contains("already paid until", P(Facts("Active", period: new(2027, 6, 1)), false, Pick()));
            Assert.Contains("Ask for the change", P(Facts("Active", period: new(2026, 12, 20)), false, Pick(11)));
        }

        [Fact]
        public void The_subscription_tab_says_what_is_due_and_when_the_plan_turns_free()
        {
            var r = OnlinePayRules.TenantRows(Facts(trial: new(2026, 12, 28)), Today).Single();
            Assert.Equal(499, r.Due!.Price);
            Assert.Equal(new DateTime(2027, 1, 5), r.FreePlanOn);
            Assert.Equal(2, r.Plans.Count);
            var paid = OnlinePayRules.TenantRows(Facts("Active", period: new(2027, 6, 1)), Today).Single();
            Assert.Null(paid.Due);
            Assert.Empty(paid.Plans);
        }

        [Fact]
        public void The_bill_needs_a_name_a_state_and_a_matching_GSTIN()
        {
            PayBuyer B(string n = "Meera Cool Care", string s = "32", string? g = null) => new() { Name = n, StateCode = s, Gstin = g };
            Assert.Null(OnlinePayRules.BuyerProblem(B()));
            Assert.NotNull(OnlinePayRules.BuyerProblem(null));
            Assert.NotNull(OnlinePayRules.BuyerProblem(B(n: " ")));
            Assert.NotNull(OnlinePayRules.BuyerProblem(B(s: "")));
            Assert.NotNull(OnlinePayRules.BuyerProblem(B(g: "32ABC")));
            var d = OnlinePayRules.DefaultBuyer(Facts().Company);
            Assert.Equal(("MEERA COOL CARE", "32", "12/4 Market Road, Palakkad"), (d.Name, d.StateCode, d.Address));
        }

        [Fact]
        public void The_record_passes_the_check_of_the_billing()
        {
            var items = OnlinePayRules.Quote(Facts(trial: new(2026, 12, 28)), new[] { Pick() }, Today, false).Items;
            var r = OnlinePayRules.ToRecord(Guid.NewGuid(), 5, OnlinePayRules.Mode("upi"), "pay_Test1234", Today, new PayBuyer { Name = "Meera Cool Care", StateCode = "32" }, OnlinePayRules.Items(OnlinePayRules.Json(items)));
            Assert.Null(BillingRules.PaymentProblem(r, Today));
            Assert.All(new[] { "upi", "card", "netbanking", "wallet", "emi", null }, m => Assert.Contains(OnlinePayRules.Mode(m), BillingRules.PaymentModes));
        }

        // ── signatures ───────────────────────────────────────────────────

        private const string Secret = "local-test-secret";

        [Fact]
        public void Only_what_Razorpay_signed_is_believed()
        {
            var f = new PayFinishRequest { GatewayOrderId = "order_Abc123", GatewayPaymentId = "pay_Abc123" };
            f.Signature = OnlinePayRules.Sign("order_Abc123|pay_Abc123", Secret);
            Assert.True(OnlinePayRules.IsCheckoutSigned(f, Secret));
            Assert.False(OnlinePayRules.IsCheckoutSigned(f, "another"));
            f.GatewayPaymentId = "pay_Other1";
            Assert.False(OnlinePayRules.IsCheckoutSigned(f, Secret));
            Assert.False(OnlinePayRules.IsSigned("x", OnlinePayRules.Sign("x", ""), ""));   // no secret: nothing is accepted
            Assert.False(OnlinePayRules.IsSigned("x", null, Secret));
            Assert.False(OnlinePayRules.IsSigned("x", "é" + new string('0', 63), Secret));
        }

        [Fact]
        public void A_webhook_is_read_and_nonsense_is_ignored()
        {
            var paid = OnlinePayRules.ReadWebhook("""{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_Abc123","order_id":"order_Abc123"}}}}""");
            Assert.Equal(("payment.captured", "order_Abc123", "pay_Abc123"), paid!.Value);
            Assert.Equal("pay_Abc123", OnlinePayRules.ReadWebhook("""{"event":"refund.processed","payload":{"refund":{"entity":{"payment_id":"pay_Abc123"}}}}""")!.Value.PaymentId);
            foreach (var bad in new[] { "", "[]", "{}", """{"event":"x","payload":{}}""", """{"event":"x","payload":{"payment":{"entity":{"id":"../x"}}}}""", """{"event":1,"payload":2}""" })
                Assert.Null(OnlinePayRules.ReadWebhook(bad));
        }

        // ── settings ─────────────────────────────────────────────────────

        [Fact]
        public void Payments_are_switched_on_only_with_the_seller_details_and_the_right_keys()
        {
            var s = new Dictionary<string, string>();
            string? On(string mode, bool seller = true) => OnlinePayRules.SettingProblem(PlatformSettingRules.RazorpayMode, mode, s, seller);
            Assert.Null(On("Off", false));
            Assert.Contains("seller details", On("Test", false));
            Assert.Contains("key ID", On("Test"));
            s["RazorpayKeyId"] = "rzp_test_abcdef123"; s["RazorpayKeySecret"] = "x";
            Assert.Null(On("Test"));
            Assert.Contains("test key", On("Live"));
            s["RazorpayKeyId"] = "rzp_live_abcdef123";
            Assert.Contains("webhook secret", On("Live"));
            s["RazorpayWebhookSecret"] = "x";
            Assert.Null(On("Live"));
            s["RazorpayMode"] = "Live";
            foreach (var key in new[] { "RazorpayKeyId", "RazorpayKeySecret", "RazorpayWebhookSecret" })
                Assert.Contains("off first", OnlinePayRules.SettingProblem(key, "", s, true));
            Assert.Contains("off first", OnlinePayRules.SettingProblem("RazorpayKeyId", "rzp_test_abcdef123", s, true));
        }

        [Fact]
        public void The_settings_are_checked_and_the_secrets_are_never_shown()
        {
            Assert.True(PlatformSettingRules.IsSecret(PlatformSettingRules.RazorpayKeySecret) && PlatformSettingRules.IsSecret(PlatformSettingRules.RazorpayWebhookSecret));
            Assert.False(PlatformSettingRules.IsSecret(PlatformSettingRules.RazorpayKeyId));
            Assert.Equal("Off", PlatformSettingRules.Validate("RazorpayMode", "").Value);
            Assert.NotNull(PlatformSettingRules.Validate("RazorpayMode", "Maybe").Error);
            Assert.NotNull(PlatformSettingRules.Validate("RazorpayKeyId", "abc").Error);
            Assert.NotNull(PlatformSettingRules.Validate("RazorpayKeySecret", "a b").Error);
        }

        [Fact]
        public void A_test_payment_never_gives_a_plan_on_a_live_server()
        {
            Assert.True(OnlinePayRules.OpenToCustomers("Live", false));
            Assert.False(OnlinePayRules.OpenToCustomers("Test", false));
            Assert.True(OnlinePayRules.OpenToCustomers("Test", true));
            Assert.False(OnlinePayRules.OpenToCustomers("Off", true));
            Assert.False(OnlinePayRules.RecordsTests(false));
        }

        // ── Create tenant ────────────────────────────────────────────────

        [Fact]
        public void The_payment_step_of_create_tenant_is_checked()
        {
            CreateTenantRequest R(CreateTenantPayment? p, string mode = "Trial", string? cycle = "Monthly")
                => new() { Payment = p, Products = new() { new() { ModuleId = 3, PlanId = 10, Mode = mode, BillingCycle = cycle } } };
            CreateTenantPayment Got(string mode = "UPI", string? reference = "UTR123", DateTime? on = null)
                => new() { Way = "Received", RequestKey = Guid.NewGuid(), Mode = mode, PaidOn = on ?? Today, Reference = reference, Buyer = new PayBuyer { Name = "Meera Cool Care", StateCode = "32" } };
            string? P(CreateTenantRequest r) => OnlinePayRules.CreateTenantProblem(r, Today);
            Assert.Null(P(R(null)));
            Assert.Null(P(R(new() { Way = "None" })));
            Assert.Null(P(R(Got())));
            Assert.Null(P(R(Got("Cash", null))));
            Assert.Contains("reference", P(R(Got(reference: null))));
            Assert.Contains("future", P(R(Got(on: Today.AddDays(1)))));
            Assert.Contains("paid plan", P(R(Got(), mode: "Free")));
            Assert.Contains("billing", P(R(Got(), cycle: null)));
            Assert.Contains("e-mail", P(R(new() { Way = "Link", Email = "meera" })));
            Assert.Null(P(R(new() { Way = "Link", Email = "meera@example.invalid" })));
            Assert.NotNull(P(R(new() { Way = "Free" })));
        }

        // ── who may call what ────────────────────────────────────────────

        [Fact]
        public void Every_address_is_guarded()
        {
            Assert.NotNull(typeof(OnlinePaymentsController).GetCustomAttribute<AuthorizeAttribute>());
            Assert.NotNull(typeof(PlatformOnlinePaymentsController).GetCustomAttribute<PlatformConsoleAttribute>());
            foreach (var m in typeof(PlatformOnlinePaymentsController).GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly).Where(m => m.Name != "Ready"))
                Assert.NotNull(m.GetCustomAttribute<PlatformPermissionAttribute>());
            // a locked tenant can still pay
            Assert.True(EntitlementGate.IsAlwaysOpen("/api/online-payments/start"));
            Assert.False(EntitlementGate.IsAlwaysOpen("/api/payments/5"));
            Assert.False(EntitlementGate.IsAlwaysOpen("/api/payroll"));
        }

        // ── the client ───────────────────────────────────────────────────

        private sealed class Fake : HttpMessageHandler
        {
            public HttpStatusCode Status = HttpStatusCode.OK;
            public string Answer = "{}", Sent = "", Url = "";
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
            {
                Url = r.RequestUri!.ToString();
                Sent = r.Content == null ? "" : await r.Content.ReadAsStringAsync(ct);
                return new HttpResponseMessage(Status) { Content = new StringContent(Answer) };
            }
        }

        [Fact]
        public async Task The_client_sends_paise_and_explains_a_refusal()
        {
            var fake = new Fake { Answer = """{"id":"order_Abc123"}""" };
            var client = new RazorpayClient(new HttpClient(fake), new ConfigurationBuilder().Build());
            var keys = new RazorpayKeys("rzp_test_abcdef123", Secret);
            Assert.Equal("order_Abc123", await client.CreateOrderAsync(keys, 58882, "r1", new Dictionary<string, string>(), default));
            Assert.Equal("https://api.razorpay.com/v1/orders", fake.Url);
            using var sent = JsonDocument.Parse(fake.Sent);
            Assert.Equal((58882, "INR"), (sent.RootElement.GetProperty("amount").GetInt32(), sent.RootElement.GetProperty("currency").GetString()));
            fake.Answer = """{"id":"pay_Abc123","order_id":"order_Abc123","amount":58882,"currency":"INR","status":"captured","method":"upi"}""";
            Assert.Equal(new RazorpayPayment("pay_Abc123", "order_Abc123", 58882, "INR", "captured", "upi"), await client.PaymentAsync(keys, "pay_Abc123", default));
            fake.Status = HttpStatusCode.Unauthorized;
            var ex = await Assert.ThrowsAsync<RazorpayException>(() => client.CheckAsync(keys, default));
            Assert.True(ex.WrongKeys);
            Assert.DoesNotContain(Secret, ex.Message);
        }

        [Fact]
        public void The_mails_escape_what_a_person_typed()
        {
            var items = OnlinePayRules.Quote(Facts(trial: new(2026, 12, 28)), new[] { Pick() }, Today, false).Items;
            var (_, html) = OnlinePayRules.LinkMail("<b>Meera</b>", items, 588.82m, Today.AddDays(7), "https://serviceapp.encryptz.in/pay/abc");
            Assert.DoesNotContain("<b>Meera</b>", html);
            Assert.Contains("₹588.82", html);
            Assert.Contains("Free until 28 Dec 2026, then paid until 28 Jan 2027", html);
        }

        // ── on the dev database, always rolled back ──────────────────────

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        private sealed class Dev : IAsyncDisposable
        {
            private readonly SqlConnection _c = new(Conn);
            private SqlTransaction _tx = null!;
            public int CompanyId, ModuleId, UserId;
            public async Task<Dev> Open()
            {
                await _c.OpenAsync();
                _tx = (SqlTransaction)await _c.BeginTransactionAsync();
                CompanyId = Convert.ToInt32(await Scalar("SELECT TOP (1) CompanyId FROM dbo.CompanySubscriptions WHERE LocationId IS NULL ORDER BY SubscriptionId DESC"));
                ModuleId = Convert.ToInt32(await Scalar($"SELECT TOP (1) ModuleId FROM dbo.CompanySubscriptions WHERE CompanyId = {CompanyId} AND LocationId IS NULL"));
                UserId = Convert.ToInt32(await Scalar("SELECT TOP (1) PlatformUserId FROM dbo.PlatformUsers ORDER BY PlatformUserId"));
                return this;
            }
            public async Task<object?> Scalar(string sql) { await using var cmd = new SqlCommand(sql, _c, _tx); return await cmd.ExecuteScalarAsync(); }
            public async Task<int> Count(string from) => Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM " + from));
            public string Items => $"[{{\"moduleId\":{ModuleId},\"planId\":1,\"billingCycle\":\"Monthly\",\"price\":499}}]";
            public Task Order(string id, string link = "NULL") => Scalar($@"DECLARE @K UNIQUEIDENTIFIER = NEWID(); EXEC dbo.sp_PaymentOrder_Create @OrderKey = @K, @CompanyId = {CompanyId}, @LinkId = {link}, @Source = N'Tenant',
                @ItemsJson = N'{Items}', @Amount = 588.82, @BuyerName = N'Meera Cool Care', @BuyerStateCode = '32', @IsTest = 1, @GatewayOrderId = '{id}'");
            /// <summary>The state the payment is kept with; null when its order is not ours.</summary>
            public async Task<string?> Save(string pay, string order)
            {
                await using var cmd = new SqlCommand($"EXEC dbo.sp_GatewayPayment_Save '{pay}', '{order}', 588.82, N'UPI'", _c, _tx);
                await using var r = await cmd.ExecuteReaderAsync();
                return await r.ReadAsync() ? r["State"].ToString() : null;
            }
            public async ValueTask DisposeAsync()
            {
                if (_tx.Connection != null) await _tx.RollbackAsync();
                await _c.DisposeAsync();
            }
        }

        [Fact]
        public async Task A_payment_is_kept_once_and_a_second_one_is_marked_twice()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open();
            await d.Order("order_ZZa1");
            await d.Order("order_ZZa2");
            Assert.Null(await d.Save("pay_ZZa0", "order_ZZnone"));
            Assert.Equal("Received", await d.Save("pay_ZZa1", "order_ZZa1"));
            Assert.Equal("Received", await d.Save("pay_ZZa1", "order_ZZa1"));            // the webhook again
            Assert.Equal(1, await d.Count("dbo.GatewayPayments WHERE GatewayPaymentId = 'pay_ZZa1'"));
            Assert.Equal("Twice", await d.Save("pay_ZZa2", "order_ZZa1"));               // the same order
            Assert.Equal("Twice", await d.Save("pay_ZZa3", "order_ZZa2"));               // another window for the same application
            Assert.Equal(1, await d.Count("dbo.PlatformAlerts WHERE AlertKey = N'payment:pay_ZZa3' AND Kind = N'PaymentTwice'"));
            await d.Scalar("EXEC dbo.sp_GatewayPayment_Refunded 'pay_ZZa3'");
            Assert.Equal("Refunded", await d.Scalar("SELECT State FROM dbo.GatewayPayments WHERE GatewayPaymentId = 'pay_ZZa3'"));
        }

        [Fact]
        public async Task A_problem_raises_an_alert_and_the_event_is_seen_once()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open();
            await d.Order("order_ZZb1");
            await d.Save("pay_ZZb1", "order_ZZb1");
            await d.Scalar("DECLARE @R INT = (SELECT GatewayPaymentRowId FROM dbo.GatewayPayments WHERE GatewayPaymentId = 'pay_ZZb1'); EXEC dbo.sp_GatewayPayment_Result @R, N'Received', NULL, N'The amount is not the one asked for.'");
            Assert.Equal(1, await d.Count("dbo.PlatformAlerts WHERE AlertKey = N'payment:pay_ZZb1' AND Kind = N'PaymentProblem'"));
            Assert.Equal("Received", await d.Scalar("SELECT State FROM dbo.GatewayPayments WHERE GatewayPaymentId = 'pay_ZZb1'"));
            Assert.False((bool)(await d.Scalar("EXEC dbo.sp_GatewayEvent_Seen 'evt_ZZ1'"))!);
            await d.Scalar("EXEC dbo.sp_GatewayEvent_Save 'evt_ZZ1', N'payment.captured'");
            await d.Scalar("EXEC dbo.sp_GatewayEvent_Save 'evt_ZZ1', N'payment.captured'");
            Assert.True((bool)(await d.Scalar("EXEC dbo.sp_GatewayEvent_Seen 'evt_ZZ1'"))!);
        }

        [Fact]
        public async Task A_new_link_replaces_the_waiting_one_and_is_paid_by_its_order()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open();
            async Task<int> Link(char c) => Convert.ToInt32(await d.Scalar($"EXEC dbo.sp_PaymentLink_Create @CompanyId = {d.CompanyId}, @ItemsJson = N'{d.Items}', @SentTo = N'meera@example.invalid', @TokenHash = '{new string(c, 64)}', @TokenEnc = N'x', @Days = 7, @SavedBy = {d.UserId}, @Ip = '::1'"));
            Task<object?> State(int id) => d.Scalar($"SELECT LinkState FROM dbo.fn_PaymentLink_State({id})");
            var first = await Link('a');
            var second = await Link('b');
            Assert.Equal("Cancelled", await State(first));
            Assert.Equal("Waiting", await State(second));
            await d.Order("order_ZZc1", second.ToString());
            await d.Save("pay_ZZc1", "order_ZZc1");
            Assert.Equal("Paid", await State(second));
            Assert.Equal(0, Convert.ToInt32(await d.Scalar($"EXEC dbo.sp_PaymentLink_Cancel @LinkId = {second}, @SavedBy = {d.UserId}, @Ip = '::1'")));
        }
    }
}
