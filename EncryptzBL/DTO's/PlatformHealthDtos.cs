namespace EncryptzBL.DTO_s
{
    // Errors, slow requests and alerts (SaaS plan, Phase 7, MainDB 51). Names follow the procedures.

    public class ApiErrorTotals
    {
        public int Errors { get; set; }
        public int Slow { get; set; }
        public int Tenants { get; set; }
        public DateTime? LastAt { get; set; }
    }

    public class ApiErrorByTenant
    {
        public int? CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public int Errors { get; set; }
        public int Slow { get; set; }
        public DateTime LastAt { get; set; }
    }

    public class ApiErrorByEndpoint
    {
        public string Method { get; set; } = "";
        public string Endpoint { get; set; } = "";
        public int Errors { get; set; }
        public int Slow { get; set; }
        public long AvgMs { get; set; }
        public int MaxMs { get; set; }
        public DateTime LastAt { get; set; }
    }

    public class ApiErrorBucket
    {
        public DateTime Bucket { get; set; }
        public int Errors { get; set; }
        public int Slow { get; set; }
    }

    public class ApiErrorSummary
    {
        public int Days { get; set; }
        public ApiErrorTotals Totals { get; set; } = new();
        public List<ApiErrorByTenant> Tenants { get; set; } = new();
        public List<ApiErrorByEndpoint> Endpoints { get; set; } = new();
        public List<ApiErrorBucket> Buckets { get; set; } = new();
    }

    public class ApiErrorRow
    {
        public long ErrorId { get; set; }
        public DateTime At { get; set; }
        public string Kind { get; set; } = "";
        public int StatusCode { get; set; }
        public string Method { get; set; } = "";
        public string Path { get; set; } = "";
        public string Endpoint { get; set; } = "";
        public int? CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public int? UserId { get; set; }
        public int? PlatformUserId { get; set; }
        public string CorrelationId { get; set; } = "";
        public int DurationMs { get; set; }
        public string? ErrorType { get; set; }
        public string? Message { get; set; }
    }

    public class ApiErrorQuery
    {
        public int Days { get; set; } = 1;
        public string? Kind { get; set; }
        public int? CompanyId { get; set; }
        public string? Endpoint { get; set; }
        public string? Search { get; set; }
        public long? BeforeId { get; set; }
        public int Take { get; set; } = 50;
    }

    public class PlatformAlertRow
    {
        public int AlertId { get; set; }
        public string AlertKey { get; set; } = "";
        /// <summary>ErrorSpike, ProvisionFailed, ScriptRunFailed, DeleteFailed, BackupFailed or ServerDown.</summary>
        public string Kind { get; set; } = "";
        /// <summary>Warning or Critical.</summary>
        public string Severity { get; set; } = "";
        public string Title { get; set; } = "";
        public string Body { get; set; } = "";
        public string Link { get; set; } = "";
        public int? CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public DateTime RaisedAt { get; set; }
        public DateTime LastSeenAt { get; set; }
        public int Occurrences { get; set; }
        public DateTime? ResolvedAt { get; set; }
        public string? ResolveNote { get; set; }
        public string? ResolvedByName { get; set; }
        public bool IsRead { get; set; }
    }

    public class PlatformAlertCount
    {
        public int Unread { get; set; }
        public int Critical { get; set; }
    }

    public class ResolveAlertRequest
    {
        public string? Note { get; set; }
    }
}
