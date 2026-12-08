using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: API errors, slow requests and platform alerts (MainDB 51).</summary>
    public class HealthMonitorTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "51_Errors_And_Alerts.sql"));

        // ── the rules ────────────────────────────────────────────────────

        [Theory]
        [InlineData("/api/Tickets/123", "/api/tickets/{id}")]
        [InlineData("/api/tickets/TKT-00012/photos", "/api/tickets/{id}/photos")]
        [InlineData("/api/files/3f2504e0-4f89-11d3-9a0c-0305e82c3301", "/api/files/{id}")]
        [InlineData("/api/sa/upgrade-requests", "/api/sa/upgrade-requests")]
        [InlineData("/api/consultancy-placements/v2", "/api/consultancy-placements/v2")]
        [InlineData("", "/")]
        public void One_endpoint_is_counted_once_whatever_its_ids(string path, string endpoint)
            => Assert.Equal(endpoint, ApiErrorRules.Endpoint(path));

        [Fact]
        public void The_log_keeps_no_query_no_secrets_and_no_personal_data()
        {
            Assert.Equal("/api/auth/reset", ApiErrorRules.CleanPath("/api/auth/reset?token=abc"));
            var text = ApiErrorRules.CleanMessage("Login failed. Server=sql;User Id=sa;Password=Secret#1; duplicate key (anitha.menon@example.invalid, 9876543210)")!;
            Assert.DoesNotContain("Secret#1", text);
            Assert.DoesNotContain("anitha.menon", text);
            Assert.DoesNotContain("9876543210", text);
            Assert.Contains("Password=***", text);
            Assert.Null(ApiErrorRules.CleanMessage("  "));
            Assert.Equal(1000, ApiErrorRules.CleanMessage(new string('x', 1500))!.Length);
        }

        [Fact]
        public void A_correlation_id_of_the_caller_is_kept_only_when_safe()
        {
            Assert.Equal("abc-123", ApiErrorRules.CorrelationId("abc-123"));
            Assert.Matches("^[0-9a-f]{32}$", ApiErrorRules.CorrelationId("<script>"));
            Assert.Matches("^[0-9a-f]{32}$", ApiErrorRules.CorrelationId(new string('a', 65)));
            Assert.Matches("^[0-9a-f]{32}$", ApiErrorRules.CorrelationId(null));
        }

        [Theory]
        [InlineData(200, 120, "/api/tickets", false, null)]
        [InlineData(404, 120, "/api/tickets", false, null)]
        [InlineData(423, 120, "/api/tickets", false, null)]
        [InlineData(500, 120, "/api/tickets", false, "Error")]
        [InlineData(200, 120, "/api/tickets", true, "Error")]
        [InlineData(200, 3000, "/api/tickets", false, "Slow")]
        [InlineData(200, 60000, "/hubs/notifications", false, null)]
        public void Only_server_errors_and_slow_requests_are_logged(int status, int ms, string path, bool threw, string? kind)
            => Assert.Equal(kind, ApiErrorRules.KindOf(status, ms, path, threw));

        [Fact]
        public void A_full_queue_drops_rows_instead_of_holding_up_requests()
        {
            var q = new ApiErrorQueue();
            var row = new ApiErrorEntry(DateTime.Now, "Error", 500, "GET", "/x", "/x", 0, 0, 0, "c", 1, null, null);
            for (var i = 0; i < ApiErrorQueue.Capacity; i++) Assert.True(q.Add(row));
            q.Add(row);                                             // dropped, never blocks or throws
            Assert.Equal(200, q.Take(200).Count);
        }

        [Fact]
        public void The_rows_go_to_the_database_with_the_names_its_procedure_reads()
        {
            var json = JsonSerializer.Serialize(new[] { new ApiErrorEntry(new DateTime(2026, 12, 8, 22, 15, 30), "Slow", 200, "GET", "/a", "/a", 3, 9, 0, "c1", 3500, null, null) },
                                                new JsonSerializerOptions(JsonSerializerDefaults.Web));
            foreach (var name in Regex.Matches(Proc("sp_ApiErrorLog_Write"), @"'\$\.(\w+)'").Select(m => m.Groups[1].Value))
                Assert.Contains($"\"{name}\":", json);
        }

        // ── the middleware ───────────────────────────────────────────────

        private sealed class Env : IWebHostEnvironment
        {
            public string WebRootPath { get; set; } = "";
            public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
            public string ApplicationName { get; set; } = "test";
            public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
            public string ContentRootPath { get; set; } = "";
            public string EnvironmentName { get; set; } = "Production";
        }

        private static (ApiErrorMiddleware, ApiErrorQueue, DefaultHttpContext) Pipeline(RequestDelegate next, string path = "/api/tickets/42")
        {
            var queue = new ApiErrorQueue();
            var services = new ServiceCollection().AddScoped(_ => new TenantContext { CompanyId = 3 }).BuildServiceProvider();
            var ctx = new DefaultHttpContext { RequestServices = services.CreateScope().ServiceProvider };
            ctx.Request.Method = "POST";
            ctx.Request.Path = path;
            ctx.Request.Headers[ApiErrorRules.CorrelationHeader] = "ref-77";
            ctx.Response.Body = new MemoryStream();
            return (new ApiErrorMiddleware(next, queue, NullLogger<ApiErrorMiddleware>.Instance, new Env()), queue, ctx);
        }

        [Fact]
        public async Task An_unhandled_error_is_logged_and_the_caller_gets_a_reference_without_the_details()
        {
            var (mw, queue, ctx) = Pipeline(_ => throw new InvalidOperationException("Password=Secret#1 broke"));
            await mw.InvokeAsync(ctx);

            Assert.Equal(500, ctx.Response.StatusCode);
            ctx.Response.Body.Position = 0;
            var body = await new StreamReader(ctx.Response.Body).ReadToEndAsync();
            Assert.Contains("ref-77", body);
            Assert.DoesNotContain("Secret#1", body);

            var row = Assert.Single(queue.Take(10));
            Assert.Equal("Error", row.Kind);
            Assert.Equal("/api/tickets/{id}", row.Endpoint);
            Assert.Equal(3, row.CompanyId);
            Assert.Equal("ref-77", row.CorrelationId);
            Assert.Equal("InvalidOperationException", row.ErrorType);
            Assert.DoesNotContain("Secret#1", row.Message);
        }

        [Fact]
        public async Task A_normal_request_leaves_no_row()
        {
            var (mw, queue, ctx) = Pipeline(c => { c.Response.StatusCode = 200; return Task.CompletedTask; });
            await mw.InvokeAsync(ctx);
            Assert.Empty(queue.Take(10));
        }

        // ── the monitor ──────────────────────────────────────────────────

        private sealed class FakeStore : IPlatformMonitorStore
        {
            public List<HealthServer> Servers = new();
            public readonly List<string> Raised = new(), Cleared = new();
            public Task WriteErrorsAsync(IReadOnlyList<ApiErrorEntry> rows) => Task.CompletedTask;
            public Task<int> PurgeErrorsAsync() => Task.FromResult(0);
            public Task<int> ScanAsync() => Task.FromResult(2);
            public Task<IReadOnlyList<HealthServer>> ServersAsync() => Task.FromResult<IReadOnlyList<HealthServer>>(Servers);
            public Task RaiseAsync(string key, string kind, string severity, string title, string body, string link, int? companyId, bool once)
            { Raised.Add($"{key}|{kind}|{severity}|{once}|{body}"); return Task.CompletedTask; }
            public Task ClearAsync(string key, string? note) { Cleared.Add(key); return Task.CompletedTask; }
        }

        private sealed class FakeProbe : IServerProbe
        {
            public HashSet<int> Down = new();
            public Task<string?> ProblemAsync(HealthServer s, CancellationToken ct) => Task.FromResult(Down.Contains(s.DbServerId) ? "SQL error 53: not found" : null);
        }

        [Fact]
        public async Task A_server_that_does_not_answer_raises_one_lasting_alert_and_clears_it_when_back()
        {
            var store = new FakeStore { Servers = { new(1, "sql-01", "sa", "pw", ""), new(2, "sql-02", "sa", "pw", "") } };
            var probe = new FakeProbe { Down = { 2 } };
            var (raised, down) = await new PlatformMonitor(store, probe).RunOnceAsync(CancellationToken.None);

            Assert.Equal((2, 1), (raised, down));
            Assert.Equal(new[] { "server:1" }, store.Cleared);
            var alert = Assert.Single(store.Raised);
            Assert.StartsWith("server:2|ServerDown|Critical|False|SQL error 53", alert);
        }

        // ── the controller and the script ────────────────────────────────

        [Fact]
        public void The_errors_and_alerts_need_a_platform_user_with_health_view()
        {
            var t = typeof(PlatformHealthController);
            Assert.Equal(PlatformAuthDefaults.Scheme, t.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal("api/sa/health", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(t.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "health.view");
        }

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_script_only_adds_and_gives_health_view_to_whoever_manages_settings()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            foreach (var table in new[] { "ApiErrorLog", "PlatformAlerts", "PlatformAlertReads" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            Assert.Contains("WHERE p.PermissionKey = N'settings.manage'", sql);
            Assert.Contains("'alert.resolve'", Proc("sp_PlatformAlert_Resolve"));
            Assert.Contains("WHERE ResolvedAt IS NULL", sql);                // one open alert per key
        }

        [Fact]
        public void An_event_alert_is_raised_once_and_a_retried_failure_clears_its_alert()
        {
            var scan = Proc("sp_PlatformAlerts_Scan");
            Assert.Contains("@Once = 1", scan);
            Assert.Contains("NOT EXISTS (SELECT 1 FROM dbo.PlatformAlerts a WHERE a.AlertKey = e.AlertKey)", scan);
            Assert.Contains("c.ProvisionStatus <> 'Failed'", scan);
        }
    }
}
