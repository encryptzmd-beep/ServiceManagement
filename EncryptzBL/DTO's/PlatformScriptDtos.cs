namespace EncryptzBL.DTO_s
{
    // Company database scripts (SaaS plan, Phase 5, MainDB 49): the registry, its runs and the
    // shipped files. Column names follow the procedures; the mapper fills properties by name.

    public class DbScriptRow
    {
        public int ScriptId { get; set; }
        public string ScriptKey { get; set; } = "";
        public string Title { get; set; } = "";
        /// <summary>Draft, Published or Retired.</summary>
        public string Status { get; set; } = "";
        /// <summary>File (shipped with the API) or Console (written in the console).</summary>
        public string Source { get; set; } = "";
        /// <summary>The number (the order scripts run in). Below zero: a console draft, numbered when it is published.</summary>
        public int RunOrder { get; set; }
        public string Checksum { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public DateTime? PublishedAt { get; set; }
        public DateTime? RetiredAt { get; set; }
        public int AppliedCount { get; set; }
        public int PendingCount { get; set; }
        /// <summary>This version succeeded on a test database (publish may go ahead).</summary>
        public bool Tested { get; set; }
        public DateTime? LastRunAt { get; set; }
        public string? LastRunStatus { get; set; }
        /// <summary>A run of it is queued or running.</summary>
        public bool Running { get; set; }
    }

    public class DbScriptDetail
    {
        public int ScriptId { get; set; }
        public string ScriptKey { get; set; } = "";
        public string Title { get; set; } = "";
        public string? Description { get; set; }
        public string Body { get; set; } = "";
        public string Checksum { get; set; } = "";
        public string Status { get; set; } = "";
        public string Source { get; set; } = "";
        public int RunOrder { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? CreatedByName { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public string? UpdatedByName { get; set; }
        public DateTime? PublishedAt { get; set; }
        public string? PublishedByName { get; set; }
        public DateTime? RetiredAt { get; set; }
        public string? RetiredByName { get; set; }
        public string? RetireReason { get; set; }
        public bool HasRun { get; set; }
        public bool Tested { get; set; }
        public string RowVer { get; set; } = "";
        /// <summary>When the script came from a file: the file shipped with this API has another text (it was changed after the import).</summary>
        public bool FileChanged { get; set; }
        public List<DbScriptRunRow> Runs { get; set; } = new();
    }

    public class DbScriptRunRow
    {
        public int RunId { get; set; }
        /// <summary>Test, Selected or AllPending.</summary>
        public string Mode { get; set; } = "";
        /// <summary>Queued, Running, Done or Stopped.</summary>
        public string Status { get; set; } = "";
        public string Checksum { get; set; } = "";
        public bool StopOnFailure { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        public DateTime? StartedAt { get; set; }
        public DateTime? FinishedAt { get; set; }
        public int Succeeded { get; set; }
        public int Failed { get; set; }
        public int Skipped { get; set; }
        public int Total { get; set; }
    }

    public class SaveDbScriptRequest
    {
        /// <summary>0 for a new draft.</summary>
        public int ScriptId { get; set; }
        /// <summary>Not read since MainDB 80: a draft's key and number are given when it is published.</summary>
        public string ScriptKey { get; set; } = "";
        public string Title { get; set; } = "";
        public string? Description { get; set; }
        public string Body { get; set; } = "";
        /// <summary>Not read since MainDB 80.</summary>
        public int RunOrder { get; set; }
        public string? RowVer { get; set; }
    }

    public class RetireDbScriptRequest
    {
        public string Reason { get; set; } = "";
    }

    public class RowVerRequest
    {
        public string? RowVer { get; set; }
    }

    /// <summary>A company script file shipped with this API, and whether the registry has it.</summary>
    public class ShippedDbScript
    {
        public string ScriptKey { get; set; } = "";
        public int Number { get; set; }
        public string Title { get; set; } = "";
        public string Checksum { get; set; } = "";
        /// <summary>New (not in the registry), Imported (the same text), Changed (the registry has another text).</summary>
        public string State { get; set; } = "";
        /// <summary>Comes in published: it ran on every company database before the history (up to 53).</summary>
        public bool Baseline { get; set; }
        /// <summary>The check of its text, when it fails (it is then not imported).</summary>
        public string? Problem { get; set; }
    }

    public class ImportDbScriptsResult
    {
        public int Imported { get; set; }
        public List<string> Messages { get; set; } = new();
    }

    public class DbScriptTargetQuery
    {
        public int? PartnerId { get; set; }
        public int? ModuleId { get; set; }
        public int? PlanId { get; set; }
        public string? Search { get; set; }
        public bool OnlyPending { get; set; }
        public bool OnlyTest { get; set; }
    }

    public class DbScriptTarget
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string? PartnerName { get; set; }
        public bool IsTestDatabase { get; set; }
        public string? Status { get; set; }
        public bool Applied { get; set; }
        public DateTime? AppliedAt { get; set; }
        public string? Via { get; set; }
        public bool OtherVersion { get; set; }
        public string? LastStatus { get; set; }
        public string? LastMessage { get; set; }
        public DateTime? LastAt { get; set; }
    }

    public class CreateDbScriptRunRequest
    {
        /// <summary>Selected or AllPending (a test run has its own address).</summary>
        public string Mode { get; set; } = "";
        public List<int>? CompanyIds { get; set; }
        public bool StopOnFailure { get; set; } = true;
    }

    public class DbScriptRunStarted
    {
        public int RunId { get; set; }
        public int Targets { get; set; }
    }

    public class DbScriptRunDetail
    {
        public int RunId { get; set; }
        public int ScriptId { get; set; }
        public string ScriptKey { get; set; } = "";
        public string Title { get; set; } = "";
        public string ScriptStatus { get; set; } = "";
        public string Checksum { get; set; } = "";
        public bool CurrentVersion { get; set; }
        public string Mode { get; set; } = "";
        public string Status { get; set; } = "";
        public bool StopOnFailure { get; set; }
        public bool StopRequested { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        public DateTime? StartedAt { get; set; }
        public DateTime? FinishedAt { get; set; }
        public int Total { get; set; }
        public int Succeeded { get; set; }
        public int Failed { get; set; }
        public int Skipped { get; set; }
        public int Waiting { get; set; }
        public List<DbScriptRunTargetRow> Targets { get; set; } = new();
    }

    public class DbScriptRunTargetRow
    {
        public int RunTargetId { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public bool IsTestDatabase { get; set; }
        /// <summary>Queued, Running, Succeeded, Failed or Skipped.</summary>
        public string Status { get; set; } = "";
        public DateTime? StartedAt { get; set; }
        public DateTime? FinishedAt { get; set; }
        public int? DurationMs { get; set; }
        public string? Message { get; set; }
    }

    public class SetTestDatabaseRequest
    {
        public bool IsTest { get; set; }
    }
}
