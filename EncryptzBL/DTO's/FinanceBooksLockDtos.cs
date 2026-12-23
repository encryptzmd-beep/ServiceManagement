namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Settings › Books Lock (page 26, ProjectDB 91): the tenant's lock date and who set it.</summary>
    public class BooksLockDto
    {
        /// <summary>No voucher dated on or before this day is added, changed or cancelled. Null = no lock.</summary>
        public DateTime? LockedUpTo { get; set; }
        public int? LockedBy { get; set; }
        public string? LockedByName { get; set; }
        public DateTime? LockedAt { get; set; }
        public DateTime? BooksStart { get; set; }
    }

    /// <summary>A new lock date. Earlier than the current one, or null, reopens the books and needs a reason.</summary>
    public class BooksLockSaveDto
    {
        public DateTime? LockedUpTo { get; set; }
        public string? Reason { get; set; }
    }
}
