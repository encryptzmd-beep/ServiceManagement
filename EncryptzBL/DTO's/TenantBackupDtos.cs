namespace EncryptzBL.DTO_s
{
    // Scheduled backups and restore (SaaS plan, Phase 7, MainDB 53). Names follow the procedures.

    public class BackupSchedule
    {
        public bool IsOn { get; set; }
        public int Hour { get; set; }
        public string CopyFolder { get; set; } = "";
        public int KeepDaily { get; set; }
        public int KeepWeekly { get; set; }
        public int KeepMonthly { get; set; }
        public int Databases { get; set; }
        public int BackedUp26h { get; set; }
        public DateTime? LastRunAt { get; set; }
        public List<BackupMissingRow> Missing { get; set; } = new();
    }

    public class BackupMissingRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public string? DatabaseName { get; set; }
        public DateTime? LastGoodAt { get; set; }
        public string? LastError { get; set; }
    }

    public class SaveBackupScheduleRequest
    {
        public bool IsOn { get; set; }
        public int Hour { get; set; } = 2;
        public string? CopyFolder { get; set; }
        public int KeepDaily { get; set; } = 7;
        public int KeepWeekly { get; set; } = 4;
        public int KeepMonthly { get; set; } = 3;
    }

    public class CompanyBackupHead
    {
        public int CompanyId { get; set; }
        public string? CompanyCode { get; set; }
        public string? DatabaseName { get; set; }
        public DateTime? BackupRequestedAt { get; set; }
        public bool BackingUp { get; set; }
        public bool HasDatabase { get; set; }
        public string BackupFolder { get; set; } = "";
    }

    public class CompanyBackupRow
    {
        public int TenantBackupId { get; set; }
        public string Reason { get; set; } = "";
        public string? Tier { get; set; }
        public string DatabaseName { get; set; } = "";
        public string FilePath { get; set; } = "";
        public long? SizeBytes { get; set; }
        public DateTime StartedAt { get; set; }
        public DateTime FinishedAt { get; set; }
        public bool Verified { get; set; }
        public string? Error { get; set; }
        public string? CopyPath { get; set; }
        public string? CopyError { get; set; }
        public DateTime? RemovedAt { get; set; }
        public bool CanRestore { get; set; }
    }

    public class TenantRestoreRow
    {
        public int RestoreId { get; set; }
        public int TenantBackupId { get; set; }
        public DateTime BackupAt { get; set; }
        public string NewDatabaseName { get; set; } = "";
        public string Status { get; set; } = "";
        public string? Error { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        public DateTime? FinishedAt { get; set; }
        public DateTime? SwappedAt { get; set; }
        public string? OldDatabaseName { get; set; }
        public DateTime? ClosedAt { get; set; }
    }

    public class CompanyBackups
    {
        public CompanyBackupHead Company { get; set; } = new();
        public List<CompanyBackupRow> Backups { get; set; } = new();
        public List<TenantRestoreRow> Restores { get; set; } = new();
    }

    public class RestoreRequest
    {
        public int TenantBackupId { get; set; }
    }

    public class SwapRestoreRequest
    {
        public string ConfirmCode { get; set; } = "";
    }
}
