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
        /// <summary>Request or Callback (MainDB 78).</summary>
        public string Kind { get; set; } = "Request";
        public string? CallbackPhone { get; set; }
        /// <summary>Asap, Morning, Afternoon or Evening.</summary>
        public string? CallbackWhen { get; set; }
        public DateTime? CalledAt { get; set; }
        /// <summary>The last message the client can see (first 160 characters), its author kind and name (Help page list).</summary>
        public string? LastBody { get; set; }
        public string? LastAuthorKind { get; set; }
        public string? LastAuthorName { get; set; }
        /// <summary>True when the signed-in person wrote the last message.</summary>
        public bool LastIsMine { get; set; }
    }

    public class SupportMessage
    {
        public int MessageId { get; set; }
        public string AuthorKind { get; set; } = "";
        public bool IsInternal { get; set; }
        public DateTime CreatedAt { get; set; }
        public string Body { get; set; } = "";
        public string? AuthorName { get; set; }
        /// <summary>The platform user who wrote down the client's words (MainDB 78), console only.</summary>
        public string? WrittenByName { get; set; }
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
        /// <summary>Request or Callback (MainDB 78).</summary>
        public string Kind { get; set; } = "Request";
        public string? CallbackPhone { get; set; }
        /// <summary>Asap, Morning, Afternoon or Evening.</summary>
        public string? CallbackWhen { get; set; }
        public DateTime? CalledAt { get; set; }
        /// <summary>Phone, Email, WhatsApp or Other when the team wrote it down; empty = the client wrote it.</summary>
        public string? Channel { get; set; }
        public string? CreatedByName { get; set; }
        public string? CalledByName { get; set; }
        public string? RaisedByMobile { get; set; }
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
        public string Kind { get; set; } = "Request";
        public string? Channel { get; set; }
        public string? CallbackWhen { get; set; }
        public DateTime? CalledAt { get; set; }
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

    // ── MainDB 78: call backs and tickets written down for a client ──

    /// <summary>A company to write a ticket down for.</summary>
    public class SupportClient
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public string? City { get; set; }
        public int People { get; set; }
    }

    /// <summary>An active person of a company.</summary>
    public class SupportClientPerson
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = "";
        public string? Email { get; set; }
        public string? MobileNumber { get; set; }
        public bool IsAdmin { get; set; }
    }

    /// <summary>A ticket the team writes down for a client.</summary>
    public class SupportCreateForClientRequest
    {
        public int CompanyId { get; set; }
        public int UserId { get; set; }
        public int? ModuleId { get; set; }
        public string? Subject { get; set; }
        public string? Body { get; set; }
        /// <summary>Phone, Email, WhatsApp or Other.</summary>
        public string? Channel { get; set; }
        public string? Priority { get; set; }
        public int? AssignedTo { get; set; }
    }

    /// <summary>A call back asked for by a client.</summary>
    public class SupportCallbackRequest
    {
        public int? ModuleId { get; set; }
        public string? Subject { get; set; }
        public string? Phone { get; set; }
        /// <summary>Asap, Morning, Afternoon or Evening.</summary>
        public string? When { get; set; }
        public string? Note { get; set; }
    }

    /// <summary>The call is made: what was agreed (sent to the client) and the status after it.</summary>
    public class SupportLogCallRequest
    {
        public string? Body { get; set; }
        /// <summary>Resolved or WaitingOnCustomer.</summary>
        public string? Status { get; set; }
    }
}
