namespace EncryptzBL.DTO_s
{
    // Tenant delete, backups, broadcasts, maintenance and ads (SaaS plan, Phase 6, MainDB 50).
    // Column names follow the procedures; the mapper fills properties by name.

    public class TenantDeleteInfo
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string Status { get; set; } = "";
        public string? ProvisionStatus { get; set; }
        public string? DatabaseName { get; set; }
        public int? DbServerId { get; set; }
        public string? ServerName { get; set; }
        public bool ServerActive { get; set; }
        public string? BackupFolder { get; set; }
        public int ActiveUsers { get; set; }
        public int Invoices { get; set; }
        public DateTime? DeleteRequestedAt { get; set; }
        public string? DeleteRequestedByName { get; set; }
        public string? DeleteReason { get; set; }
        /// <summary>Queued, Backup, Verify, Drop or Done.</summary>
        public string? DeleteStep { get; set; }
        public string? DeleteError { get; set; }
        public DateTime? DeletedAt { get; set; }
        public bool DeleteStarted { get; set; }
        /// <summary>Why the console cannot delete it (filled by the API); null = it can.</summary>
        public string? Blocked { get; set; }
        /// <summary>Whether its database is on its server, as the server answered (null = could not ask). MainDB 58.</summary>
        public bool? DatabaseOnServer { get; set; }
        /// <summary>Its database is surely not on its server: it can be removed (no backup, nothing dropped).</summary>
        public bool CanRemove { get; set; }
        public List<TenantBackupRow> Backups { get; set; } = new();
    }

    public class TenantBackupRow
    {
        public int TenantBackupId { get; set; }
        public int CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string ServerName { get; set; } = "";
        public string DatabaseName { get; set; } = "";
        public string FilePath { get; set; } = "";
        public long? SizeBytes { get; set; }
        public string Reason { get; set; } = "";
        public DateTime StartedAt { get; set; }
        public DateTime FinishedAt { get; set; }
        public bool Verified { get; set; }
        public DateTime? RemovedAt { get; set; }
        public string? RemoveNote { get; set; }
        // the copy on Google Drive (MainDB 82)
        public string? DriveFileId { get; set; }
        public DateTime? DriveCopiedAt { get; set; }
        public string? DriveError { get; set; }
        public DateTime? DriveRemovedAt { get; set; }
    }

    public class TenantDeleteRequest
    {
        /// <summary>The company code, typed by the platform user to confirm.</summary>
        public string ConfirmCode { get; set; } = "";
        public string Reason { get; set; } = "";
    }

    public class ReasonRequest
    {
        public string Reason { get; set; } = "";
    }

    // ── broadcasts ──

    public class BroadcastRow
    {
        public int BroadcastId { get; set; }
        public string Title { get; set; } = "";
        public string Severity { get; set; } = "";
        public string Target { get; set; } = "";
        public int? TargetId { get; set; }
        public bool AdminsOnly { get; set; }
        public bool ShowAsBanner { get; set; }
        public DateTime StartsAt { get; set; }
        public DateTime? ExpiresAt { get; set; }
        /// <summary>Draft, Published or Withdrawn.</summary>
        public string Status { get; set; } = "";
        /// <summary>Draft, Scheduled, Live, Expired or Withdrawn.</summary>
        public string State { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public string? CreatedByName { get; set; }
        public DateTime? PublishedAt { get; set; }
        public int ReadCount { get; set; }
    }

    public class BroadcastDetail
    {
        public int BroadcastId { get; set; }
        public string Title { get; set; } = "";
        public string Body { get; set; } = "";
        public string Link { get; set; } = "";
        public string Severity { get; set; } = "";
        public string Target { get; set; } = "";
        public int? TargetId { get; set; }
        public bool AdminsOnly { get; set; }
        public bool ShowAsBanner { get; set; }
        public DateTime StartsAt { get; set; }
        public DateTime? ExpiresAt { get; set; }
        public string Status { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public string? CreatedByName { get; set; }
        public DateTime? PublishedAt { get; set; }
        public string? PublishedByName { get; set; }
        public DateTime? WithdrawnAt { get; set; }
        public string? WithdrawnByName { get; set; }
        /// <summary>How many users it reaches.</summary>
        public int Audience { get; set; }
        public int ReadCount { get; set; }
        public string RowVer { get; set; } = "";
        public List<BroadcastCompany> Companies { get; set; } = new();
    }

    public class BroadcastCompany
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
    }

    public class SaveBroadcastRequest
    {
        /// <summary>0 for a new draft.</summary>
        public int BroadcastId { get; set; }
        public string Title { get; set; } = "";
        public string? Body { get; set; }
        public string? Link { get; set; }
        public string Severity { get; set; } = "Info";
        public string Target { get; set; } = "All";
        public int? TargetId { get; set; }
        public bool AdminsOnly { get; set; }
        public bool ShowAsBanner { get; set; }
        /// <summary>India time.</summary>
        public DateTime StartsAt { get; set; }
        public DateTime? ExpiresAt { get; set; }
        public List<int>? CompanyIds { get; set; }
        public string? RowVer { get; set; }
    }

    /// <summary>A banner at the top of the company pages.</summary>
    public class BroadcastBanner
    {
        public int BroadcastId { get; set; }
        public string Title { get; set; } = "";
        public string Body { get; set; } = "";
        public string Link { get; set; } = "";
        public string Severity { get; set; } = "";
        public DateTime StartsAt { get; set; }
        public DateTime? ExpiresAt { get; set; }
    }

    // ── maintenance, backups, ads ──

    public class MaintenanceInfo
    {
        /// <summary>Off or ReadOnly.</summary>
        public string Mode { get; set; } = "Off";
        /// <summary>All or Selected.</summary>
        public string Scope { get; set; } = "All";
        public string Message { get; set; } = "";
        public string BackupFolder { get; set; } = "";
        public int RetentionDays { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public List<BroadcastCompany> Companies { get; set; } = new();
    }

    public class SaveMaintenanceRequest
    {
        public string Mode { get; set; } = "Off";
        public string Scope { get; set; } = "All";
        public string? Message { get; set; }
    }

    public class MaintenanceCompanyRequest
    {
        public bool On { get; set; }
    }

    public class SaveBackupSettingsRequest
    {
        public string Folder { get; set; } = "";
        public int RetentionDays { get; set; }
    }

    public class AdsInfo
    {
        public string FrameUrl { get; set; } = "";
        /// <summary>The address the ads page must start with.</summary>
        public string AllowedOrigin { get; set; } = "";
        public List<AdPlanRow> Plans { get; set; } = new();
    }

    public class AdPlanRow
    {
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public int Tenants { get; set; }
    }

    public class SaveAdsRequest
    {
        public string? FrameUrl { get; set; }
    }
}
