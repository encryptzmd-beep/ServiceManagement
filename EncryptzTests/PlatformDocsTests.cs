using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Platform console > Documentation, and the project rule that the system workflow and the
    /// database schema are kept up to date (CLAUDE.md).
    /// </summary>
    public class PlatformDocsTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static PlatformDocsController Controller(string folder)
            => new(folder) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };

        // ── the endpoints ────────────────────────────────────────────────

        [Fact]
        public void Only_signed_in_platform_users_read_the_documents()
        {
            var type = typeof(PlatformDocsController);
            var auth = Assert.Single(type.GetCustomAttributes<AuthorizeAttribute>());
            Assert.Equal(PlatformAuthDefaults.Scheme, auth.AuthenticationSchemes);
            Assert.NotNull(type.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal("api/sa/docs", type.GetCustomAttribute<RouteAttribute>()!.Template);
        }

        [Fact]
        public void No_endpoint_takes_a_file_name_from_the_request()
        {
            var actions = typeof(PlatformDocsController).GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any()).ToList();

            Assert.Equal(3, actions.Count);
            Assert.All(actions, m =>
            {
                Assert.Empty(m.GetParameters());
                Assert.DoesNotContain("{", m.GetCustomAttribute<HttpMethodAttribute>()!.Template);
                Assert.Empty(m.GetCustomAttributes<AllowAnonymousAttribute>());
            });
        }

        [Fact]
        public void Serves_the_files_of_the_build_and_says_when_one_is_missing()
        {
            var folder = Directory.CreateTempSubdirectory("ezdocs").FullName;
            try
            {
                File.WriteAllText(Path.Combine(folder, PlatformDocsController.Workflow), "<html></html>");

                var html = Assert.IsType<PhysicalFileResult>(Controller(folder).GetWorkflow());
                Assert.StartsWith("text/html", html.ContentType);
                Assert.Equal(Path.Combine(folder, PlatformDocsController.Workflow), html.FileName);

                Assert.IsType<NotFoundObjectResult>(Controller(folder).GetSchema());
                Assert.IsType<NotFoundObjectResult>(Controller(folder).GetSchemaWorkbook());
            }
            finally { Directory.Delete(folder, true); }
        }

        [Fact]
        public void The_workbook_is_downloaded_under_its_own_name()
        {
            var folder = Directory.CreateTempSubdirectory("ezdocs").FullName;
            try
            {
                File.WriteAllBytes(Path.Combine(folder, PlatformDocsController.SchemaWorkbook), new byte[] { 1 });
                var file = Assert.IsType<PhysicalFileResult>(Controller(folder).GetSchemaWorkbook());
                Assert.Equal(PlatformDocsController.SchemaWorkbook, file.FileDownloadName);
            }
            finally { Directory.Delete(folder, true); }
        }

        [Fact]
        public void The_api_ships_the_three_documents()
        {
            var project = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var name in new[] { PlatformDocsController.Workflow, PlatformDocsController.Schema, PlatformDocsController.SchemaWorkbook })
                Assert.Contains($@"Include=""..\docs\{name}"" Link=""Docs\{name}""", project);
        }

        // ── the documents themselves ─────────────────────────────────────

        [Fact]
        public void The_documents_are_in_git_and_the_schema_lists_the_three_databases()
        {
            var docs = Path.Combine(Root(), "docs");
            Assert.True(File.Exists(Path.Combine(docs, PlatformDocsController.Workflow)));
            Assert.True(File.Exists(Path.Combine(docs, PlatformDocsController.SchemaWorkbook)));

            using var schema = JsonDocument.Parse(File.ReadAllText(Path.Combine(docs, PlatformDocsController.Schema)));
            var names = schema.RootElement.GetProperty("databases").EnumerateArray().Select(d => d.GetProperty("name").GetString()).ToList();
            Assert.Equal(new[] { "MainDB", "ProjectDB", "PersonalDB" }, names);
            Assert.All(schema.RootElement.GetProperty("databases").EnumerateArray(),
                d => Assert.True(d.GetProperty("tables").GetArrayLength() > 10));
        }

        [Fact]
        public void The_workflow_has_a_change_log()
        {
            var html = File.ReadAllText(Path.Combine(Root(), "docs", PlatformDocsController.Workflow));
            Assert.Contains("id=\"changelog\"", html);
            Assert.DoesNotContain("<script", html, StringComparison.OrdinalIgnoreCase);   // shown in a sandboxed frame
        }

        /// The console lists the topics under application tabs: every section names its application.
        [Fact]
        public void Every_workflow_section_names_its_application()
        {
            var html = File.ReadAllText(Path.Combine(Root(), "docs", PlatformDocsController.Workflow));
            html = System.Text.RegularExpressions.Regex.Replace(html, @"<!--.*?-->", "", System.Text.RegularExpressions.RegexOptions.Singleline);
            var sections = System.Text.RegularExpressions.Regex.Matches(html, @"<section\b[^>]*>");
            Assert.True(sections.Count > 10);
            Assert.All(sections, s => Assert.Matches(@"\bid=""[^""]+""[^>]*\bdata-app=""[^""]+""", s.Value));
        }

        /// <summary>
        /// A change to any database script (or to the generator or its notes) without running
        /// node tools/schema-doc/build-schema-doc.js fails here. Skipped where node is not installed.
        /// </summary>
        [Fact]
        public void The_schema_document_matches_the_database_scripts()
        {
            var psi = new ProcessStartInfo("node", "tools/schema-doc/build-schema-doc.js --check")
            {
                WorkingDirectory = Root(),
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
            };
            Process? p;
            try { p = Process.Start(psi); }
            catch (System.ComponentModel.Win32Exception) { return; }   // no node on this machine
            Assert.NotNull(p);
            var output = p!.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
            p.WaitForExit(60_000);
            Assert.True(p.ExitCode == 0, output.Trim());
        }
    }
}
