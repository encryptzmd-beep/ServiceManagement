using EncryptzAPI.Middleware;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console > Documentation: the system workflow and the database schema, for every
    /// signed-in platform user. The files are built into the API from docs/ (see EncryptzAPI.csproj),
    /// so the console always shows the documents of the version that is running. Nothing is read
    /// from the request: the three file names are fixed here.
    /// </summary>
    [ApiController]
    [Route("api/sa/docs")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformDocsController : ControllerBase
    {
        public const string Workflow = "System-Workflow.html";
        public const string Schema = "Database-Schema.json";
        public const string SchemaWorkbook = "Database-Schema.xlsx";

        private readonly string _folder;

        [ActivatorUtilitiesConstructor]
        public PlatformDocsController() : this(Path.Combine(AppContext.BaseDirectory, "Docs")) { }

        /// <summary>For tests: the folder that holds the three files.</summary>
        public PlatformDocsController(string folder) => _folder = folder;

        [HttpGet("workflow")]
        public IActionResult GetWorkflow() => Send(Workflow, "text/html; charset=utf-8");

        [HttpGet("schema")]
        public IActionResult GetSchema() => Send(Schema, "application/json; charset=utf-8");

        [HttpGet("schema.xlsx")]
        public IActionResult GetSchemaWorkbook()
            => Send(SchemaWorkbook, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", SchemaWorkbook);

        private IActionResult Send(string name, string contentType, string? downloadName = null)
        {
            var file = Path.Combine(_folder, name);
            if (!System.IO.File.Exists(file))
                return NotFound(new { success = false, message = "This document is not part of this build." });

            Response.Headers.CacheControl = "no-store";
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            return downloadName == null
                ? PhysicalFile(file, contentType)
                : PhysicalFile(file, contentType, downloadName);
        }
    }
}
