namespace EncryptzBL.DTO_s
{
    // Support tickets (SaaS plan, Phase 7, MainDB 54). Names follow the procedures.

    public class SupportProduct
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
    }

    public class SupportTicketRow
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string? ModuleName { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public bool CustomerUnread { get; set; }
        public string? RaisedByName { get; set; }
        public bool IsMine { get; set; }
    }

    public class SupportMessage
    {
        public int MessageId { get; set; }
        public string AuthorKind { get; set; } = "";
        public bool IsInternal { get; set; }
        public DateTime CreatedAt { get; set; }
        public string Body { get; set; } = "";
        public string? AuthorName { get; set; }
    }

    public class SupportFileInfo
    {
        public int FileId { get; set; }
        public int MessageId { get; set; }
        public string FileName { get; set; } = "";
        public string ContentType { get; set; } = "";
        public int SizeBytes { get; set; }
    }

    public class SupportFileContent
    {
        public string FileName { get; set; } = "";
        public string ContentType { get; set; } = "";
        public byte[] Content { get; set; } = Array.Empty<byte>();
    }

    public class SupportTicketDetail
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string? Priority { get; set; }
        public int? ModuleId { get; set; }
        public string? ModuleName { get; set; }
        public int CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string? RaisedByName { get; set; }
        public string? RaisedByEmail { get; set; }
        public int? AssignedTo { get; set; }
        public string? AssignedToName { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public DateTime? ResolvedAt { get; set; }
        public DateTime? ClosedAt { get; set; }
        public List<SupportMessage> Messages { get; set; } = new();
        public List<SupportFileInfo> Files { get; set; } = new();
    }

    public class SupportQueueRow
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string Priority { get; set; } = "";
        public string? ModuleName { get; set; }
        public int CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string? RaisedByName { get; set; }
        public int? AssignedTo { get; set; }
        public string? AssignedToName { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public bool PlatformUnread { get; set; }
        public DateTime? LastCustomerAt { get; set; }
    }

    public class SupportQueueCounts
    {
        public int Open { get; set; }
        public int WaitingOnCustomer { get; set; }
        public int Resolved { get; set; }
        public int Unassigned { get; set; }
        public int Mine { get; set; }
    }

    public class SupportQueue
    {
        public List<SupportQueueRow> Rows { get; set; } = new();
        public SupportQueueCounts Counts { get; set; } = new();
    }

    public class SupportQueueQuery
    {
        public string? Status { get; set; }
        public string? Assigned { get; set; }
        public string? Search { get; set; }
        public int? CompanyId { get; set; }
    }

    public class SupportAssignee
    {
        public int PlatformUserId { get; set; }
        public string FullName { get; set; } = "";
        /// <summary>For the search of the hand-over panel (MainDB 76).</summary>
        public string? Email { get; set; }
        /// <summary>Administrator or Support (MainDB 76).</summary>
        public string Role { get; set; } = "";
        /// <summary>Their tickets that are Open or Waiting on customer.</summary>
        public int OpenTickets { get; set; }
    }

    /// <summary>One line of a ticket's history (MainDB 76), newest first.</summary>
    public class SupportHistoryItem
    {
        /// <summary>Raised, Reply, Note, CustomerReply, Status, Priority, Assigned, Reopened, CustomerClosed, AutoClosed.</summary>
        public string Kind { get; set; } = "";
        public DateTime At { get; set; }
        public string? ActorName { get; set; }
        public string? FromValue { get; set; }
        public string? ToValue { get; set; }
        public string? FromName { get; set; }
        public string? ToName { get; set; }
        public string? Note { get; set; }
        public int Files { get; set; }
    }

    /// <summary>Hand a ticket to a person (null = Nobody), with an optional note for them.</summary>
    public class SupportAssignRequest
    {
        public int? AssignedTo { get; set; }
        public string? Note { get; set; }
    }

    public class SupportUnread
    {
        public int Unread { get; set; }
    }

    public class SupportReplyRequest
    {
        public string Body { get; set; } = "";
        public bool IsInternal { get; set; }
        /// <summary>WaitingOnCustomer (default), Resolved or Open.</summary>
        public string? Status { get; set; }
    }

    public class SupportUpdateRequest
    {
        public string Status { get; set; } = "";
        public string Priority { get; set; } = "";
        public int? AssignedTo { get; set; }
    }

    /// <summary>The caller of the company side.</summary>
    public sealed record SupportCaller(int CompanyId, int UserId, bool IsAdmin);
}
