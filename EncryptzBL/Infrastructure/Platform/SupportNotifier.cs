using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Tells the team and the client about a support ticket event (MainDB 77): writes the platform users'
    /// notifications (the headset list) at once and queues the e-mails, which the API sends in the
    /// background. A failure here is logged and never fails the ticket.
    /// </summary>
    public interface ISupportNotifier
    {
        /// <param name="platformKind">NewTicket, CustomerReply, HandedOver or Resolved; null = no notification.</param>
        /// <param name="mail">The e-mails to send; null = none.</param>
        Task Notify(int ticketId, string? platformKind, SupportMailKind? mail, int? actorPlatformUserId = null, int? messageId = null, string? note = null);
    }

    public sealed class SupportNotifier : BaseRepository, ISupportNotifier
    {
        private readonly SupportMailQueue _mails;
        private readonly ILogger<SupportNotifier> _logger;

        public SupportNotifier(MainDbHelper db, SupportMailQueue mails, ILogger<SupportNotifier> logger) : base(db)
        {
            _mails = mails;
            _logger = logger;
        }

        public async Task Notify(int ticketId, string? platformKind, SupportMailKind? mail, int? actorPlatformUserId = null, int? messageId = null, string? note = null)
        {
            if (ticketId <= 0) return;
            if (platformKind != null)
            {
                try
                {
                    await ExecuteAsync("sp_PlatformNotify_Support", new[]
                    {
                        SqlParameterHelper.Input("@TicketId", ticketId),
                        SqlParameterHelper.Input("@Kind", platformKind),
                        SqlParameterHelper.Input("@ActorPlatformUserId", actorPlatformUserId),
                        SqlParameterHelper.Input("@Note", note)
                    });
                }
                catch (Exception ex)
                {
                    // e.g. MainDB script 77 not run yet: the ticket is saved, only the notification is missing
                    _logger.LogWarning("Support notification {Kind} of ticket {TicketId} not written: {Error}", platformKind, ticketId, ex.Message);
                }
            }
            if (mail != null) _mails.Enqueue(new SupportMailJob(ticketId, mail.Value, messageId, actorPlatformUserId));
        }
    }

    /// <summary>Reads what the e-mails of a ticket need.</summary>
    public interface ISupportMailStore
    {
        Task<SupportMailFacts?> Facts(int ticketId, int? messageId, int? actorPlatformUserId);
    }

    public sealed class SupportMailStore : BaseRepository, ISupportMailStore
    {
        public SupportMailStore(MainDbHelper db) : base(db) { }

        public async Task<SupportMailFacts?> Facts(int ticketId, int? messageId, int? actorPlatformUserId)
            => (await GetListAsync<SupportMailFacts>("sp_SupportTicket_MailFacts", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@MessageId", messageId),
                SqlParameterHelper.Input("@ActorPlatformUserId", actorPlatformUserId)
            })).FirstOrDefault();
    }

    /// <summary>The headset list of a platform user (MainDB 77).</summary>
    public interface IPlatformNotificationService
    {
        Task<ApiResponse<PlatformNotificationList>> List(int platformUserId);
        Task<ApiResponse<int>> MarkRead(int platformUserId, int? notificationId);
    }

    public sealed class PlatformNotificationService : BaseRepository, IPlatformNotificationService
    {
        public PlatformNotificationService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<PlatformNotificationList>> List(int platformUserId)
        {
            var items = await GetListAsync<PlatformNotificationItem>("sp_PlatformNotifications_List", new[] { SqlParameterHelper.Input("@PlatformUserId", platformUserId) });
            var dt = await GetDataTableAsync("sp_PlatformNotifications_Unread", new[] { SqlParameterHelper.Input("@PlatformUserId", platformUserId) });
            return ApiResponse<PlatformNotificationList>.Ok(new PlatformNotificationList
            {
                Items = items,
                Unread = dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Unread"]) : 0
            });
        }

        public async Task<ApiResponse<int>> MarkRead(int platformUserId, int? notificationId)
        {
            var dt = await GetDataTableAsync("sp_PlatformNotifications_MarkRead", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", platformUserId),
                SqlParameterHelper.Input("@NotificationId", notificationId is > 0 ? notificationId : null)
            });
            return ApiResponse<int>.Ok(dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Unread"]) : 0);
        }
    }

    public sealed class PlatformNotificationItem
    {
        public int NotificationId { get; set; }
        public string Kind { get; set; } = "";
        public int? TicketId { get; set; }
        public string Title { get; set; } = "";
        public string Body { get; set; } = "";
        public string Link { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public bool IsRead { get; set; }
    }

    public sealed class PlatformNotificationList
    {
        public List<PlatformNotificationItem> Items { get; set; } = new();
        public int Unread { get; set; }
    }
}
