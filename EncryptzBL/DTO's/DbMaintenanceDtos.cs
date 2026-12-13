namespace EncryptzBL.DTO_s
{
    // DB maintenance in the platform console (MainDB 81). Column names follow the procedures; the mapper
    // fills properties by name.

    /// <summary>A company with a database, and where it stands.</summary>
    public class DbMaintenanceCompany
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string? PartnerName { get; set; }
        public bool IsTestDatabase { get; set; }
        public string? DatabaseName { get; set; }
        /// <summary>The highest numbered script it has (null: none recorded).</summary>
        public int? LastNumber { get; set; }
        public string? LastScriptKey { get; set; }
        /// <summary>Published scripts it does not have.</summary>
        public int Behind { get; set; }
        public DateTime? LastRunAt { get; set; }
        /// <summary>Published scripts whose last run on it failed and that it still does not have.</summary>
        public int Errors { get; set; }
    }

    public class StartDbUpdateRequest
    {
        /// <summary>UpTo, Published or WithDrafts.</summary>
        public string Mode { get; set; } = "";
        public int? UpToNumber { get; set; }
        public List<int> CompanyIds { get; set; } = new();
    }

    public class DbUpdateStarted
    {
        /// <summary>0 when nothing was to be run.</summary>
        public int UpdateId { get; set; }
        public int Scripts { get; set; }
        public int Runs { get; set; }
        /// <summary>The drafts published first (their keys).</summary>
        public List<string> Published { get; set; } = new();
    }

    public class DbUpdateRow
    {
        public int UpdateId { get; set; }
        public string Mode { get; set; } = "";
        public int? UpToNumber { get; set; }
        public int Companies { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        /// <summary>"54, 55, 56".</summary>
        public string? Numbers { get; set; }
        public int Active { get; set; }
        public int Succeeded { get; set; }
        public int Failed { get; set; }
        public int Waiting { get; set; }
    }

    public class DbUpdateScript
    {
        public int RunId { get; set; }
        public int ScriptId { get; set; }
        public string ScriptKey { get; set; } = "";
        public int RunOrder { get; set; }
        public string Title { get; set; } = "";
        public string Status { get; set; } = "";
    }

    public class DbUpdateCell
    {
        public int RunId { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public bool IsTestDatabase { get; set; }
        /// <summary>Queued, Running, Succeeded, Failed or Skipped.</summary>
        public string Status { get; set; } = "";
        public string? Message { get; set; }
        public int? DurationMs { get; set; }
        public DateTime? FinishedAt { get; set; }
    }

    public class DbUpdateDetail
    {
        public int UpdateId { get; set; }
        public string Mode { get; set; } = "";
        public int? UpToNumber { get; set; }
        public int Companies { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        public int Active { get; set; }
        public List<DbUpdateScript> Scripts { get; set; } = new();
        public List<DbUpdateCell> Cells { get; set; } = new();
    }

    public class DbMaintenanceLogQuery
    {
        public int? CompanyId { get; set; }
        /// <summary>Succeeded, Failed or Skipped; empty = all.</summary>
        public string? Status { get; set; }
        public string? Search { get; set; }
        public int Page { get; set; } = 1;
    }

    public class DbMaintenanceLogRow
    {
        public int RunTargetId { get; set; }
        public int RunId { get; set; }
        public int? UpdateId { get; set; }
        public string Mode { get; set; } = "";
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public int ScriptId { get; set; }
        public string ScriptKey { get; set; } = "";
        public int RunOrder { get; set; }
        public string Status { get; set; } = "";
        public string? Message { get; set; }
        public int? DurationMs { get; set; }
        public DateTime? At { get; set; }
        public string? ByName { get; set; }
        public int Total { get; set; }
    }

    public class DbFileSize
    {
        public string LogicalName { get; set; } = "";
        public string TypeDesc { get; set; } = "";
        public string PhysicalName { get; set; } = "";
        public decimal SizeMb { get; set; }
        public decimal UsedMb { get; set; }
    }

    public class DbToolResult
    {
        public string Tool { get; set; } = "";
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string DatabaseName { get; set; } = "";
        public int DurationMs { get; set; }
        /// <summary>File sizes: the files, before or after the tool.</summary>
        public List<DbFileSize> Files { get; set; } = new();
    }
}
