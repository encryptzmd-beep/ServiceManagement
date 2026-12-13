using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>Support tickets (MainDB 54): the company side (Help) and the platform queue (support.tickets).</summary>
    public interface ISupportTicketService
    {
        /// <summary>The products a ticket of the company may be about (MainDB 78).</summary>
        Task<ApiResponse<List<SupportProduct>>> Products(int companyId);
        Task<ApiResponse<int>> RequestCallback(SupportCaller caller, SupportCallbackRequest req);
        /// <summary>The number the call back form starts with.</summary>
        Task<ApiResponse<string?>> CallerPhone(SupportCaller caller);
        Task<ApiResponse<int>> Create(SupportCaller caller, int? moduleId, string? subject, string? body, IReadOnlyList<SupportUpload> files);
        Task<ApiResponse<List<SupportTicketRow>>> Mine(SupportCaller caller);
        Task<ApiResponse<SupportTicketDetail>> GetForCompany(SupportCaller caller, int ticketId);
        Task<ApiResponse<int>> CustomerReply(SupportCaller caller, int ticketId, string? body, IReadOnlyList<SupportUpload> files);
        Task<ApiResponse<int>> CustomerClose(SupportCaller caller, int ticketId);
        Task<SupportFileContent?> FileForCompany(SupportCaller caller, int fileId);

        Task<ApiResponse<SupportQueue>> Queue(int platformUserId, SupportQueueQuery query);
        Task<ApiResponse<SupportTicketDetail>> GetForPlatform(int platformUserId, int ticketId);
        Task<ApiResponse<int>> PlatformReply(int ticketId, SupportReplyRequest req, IReadOnlyList<SupportUpload> files, PlatformCaller caller);
        Task<ApiResponse<int>> Update(int ticketId, SupportUpdateRequest req, PlatformCaller caller);
        Task<SupportFileContent?> FileForPlatform(int fileId);
        Task<ApiResponse<SupportUnread>> Unread(int platformUserId);
        Task<ApiResponse<List<SupportAssignee>>> Assignees();
        Task<ApiResponse<List<SupportHistoryItem>>> History(int ticketId);
        Task<ApiResponse<int>> Assign(int ticketId, SupportAssignRequest req, PlatformCaller caller);
        Task<ApiResponse<List<SupportClient>>> Clients(string? search);
        Task<ApiResponse<List<SupportClientPerson>>> ClientPeople(int companyId);
        Task<ApiResponse<int>> CreateForClient(SupportCreateForClientRequest req, IReadOnlyList<SupportUpload> files, PlatformCaller caller);
        Task<ApiResponse<int>> LogCall(int ticketId, SupportLogCallRequest req, PlatformCaller caller);
    }

    public sealed class SupportTicketService : BaseRepository, ISupportTicketService
    {
        private readonly ISupportNotifier _notify;
        private readonly ISupportMailStore _facts;

        public SupportTicketService(MainDbHelper db, ISupportNotifier notify, ISupportMailStore facts) : base(db)
        {
            _notify = notify;
            _facts = facts;
        }

        private static SqlParameter[] Who(SupportCaller c) => new[]
        {
            SqlParameterHelper.Input("@CompanyId", c.CompanyId),
            SqlParameterHelper.Input("@UserId", c.UserId),
            SqlParameterHelper.Input("@IsAdmin", c.IsAdmin)
        };

        public async Task<ApiResponse<List<SupportProduct>>> Products(int companyId)
            => ApiResponse<List<SupportProduct>>.Ok(await GetListAsync<SupportProduct>("sp_SupportTicket_ProductsFor",
                new[] { SqlParameterHelper.Input("@CompanyId", companyId) }));

        public async Task<ApiResponse<int>> Create(SupportCaller caller, int? moduleId, string? subject, string? body, IReadOnlyList<SupportUpload> files)
        {
            if (moduleId is not > 0) return ApiResponse<int>.Fail("Pick the product.");   // MainDB 78: a product is required
            if ((SupportRules.MessageProblem(subject, body, true) ?? SupportRules.FilesProblem(files)) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_SupportTicket_Create", new[]
            {
                SqlParameterHelper.Input("@CompanyId", caller.CompanyId),
                SqlParameterHelper.Input("@UserId", caller.UserId),
                SqlParameterHelper.Input("@ModuleId", moduleId),
                SqlParameterHelper.Input("@Subject", subject!.Trim()),
                SqlParameterHelper.Input("@Body", body!.Trim())
            });
            var result = TenantDeleteService.Result(dt, "TicketId");
            if (result.Success)
            {
                var messageId = Convert.ToInt32(dt.Rows[0]["MessageId"]);
                await AddFiles(result.Data, messageId, files);
                // MainDB 77: the team's headset, the support mailbox and the client
                await _notify.Notify(result.Data, "NewTicket", SupportMailKind.Raised, messageId: messageId);
            }
            return result;
        }

        public async Task<ApiResponse<string?>> CallerPhone(SupportCaller caller)
        {
            var dt = await GetDataTableAsync("sp_SupportTicket_CallerPhone", new[] { SqlParameterHelper.Input("@UserId", caller.UserId) });
            var phone = dt.Rows.Count > 0 && dt.Rows[0]["Phone"] is string s ? s : null;
            return ApiResponse<string?>.Ok(SupportRules.Phone(phone) ?? phone);
        }

        /// <summary>A call back asked for by a client (MainDB 78): the team and the support mailbox hear of it at once.</summary>
        public async Task<ApiResponse<int>> RequestCallback(SupportCaller caller, SupportCallbackRequest req)
        {
            req ??= new();
            if (req.ModuleId is not > 0) return ApiResponse<int>.Fail("Pick the product.");
            var subject = (req.Subject ?? "").Trim();
            if (subject.Length < 3) return ApiResponse<int>.Fail("Write what the call is about.");
            if (subject.Length > SupportRules.MaxSubject) return ApiResponse<int>.Fail($"The subject is up to {SupportRules.MaxSubject} characters.");
            if (SupportRules.Phone(req.Phone) is not { } phone) return ApiResponse<int>.Fail("Enter the phone number to call, for example +91 98470 12345.");
            var note = (req.Note ?? "").Trim();
            if (note.Length > SupportRules.MaxCallbackNote) return ApiResponse<int>.Fail($"Keep the note to {SupportRules.MaxCallbackNote} characters.");
            var dt = await GetDataTableAsync("sp_SupportTicket_RequestCallback", new[]
            {
                SqlParameterHelper.Input("@CompanyId", caller.CompanyId),
                SqlParameterHelper.Input("@UserId", caller.UserId),
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@Subject", subject),
                SqlParameterHelper.Input("@Phone", phone),
                SqlParameterHelper.Input("@When", SupportRules.CallbackTimes.Contains(req.When) ? req.When : "Asap"),
                SqlParameterHelper.Input("@Note", note.Length == 0 ? null : note)
            });
            var result = TenantDeleteService.Result(dt, "TicketId");
            if (result.Success)
                await _notify.Notify(result.Data, "NewTicket", SupportMailKind.Raised, messageId: Convert.ToInt32(dt.Rows[0]["MessageId"]));
            return result;
        }

        private async Task AddFiles(int ticketId, int messageId, IReadOnlyList<SupportUpload> files)
        {
            foreach (var f in files)
            {
                var type = SupportRules.ImageType(f.Content)!;
                await ExecuteAsync("sp_SupportTicket_AddFile", new[]
                {
                    SqlParameterHelper.Input("@TicketId", ticketId),
                    SqlParameterHelper.Input("@MessageId", messageId),
                    SqlParameterHelper.Input("@FileName", SupportRules.FileName(f.FileName, type)),
                    SqlParameterHelper.Input("@ContentType", type),
                    new SqlParameter("@Content", SqlDbType.VarBinary, -1) { Value = f.Content }
                });
            }
        }

        public async Task<ApiResponse<List<SupportTicketRow>>> Mine(SupportCaller caller)
            => ApiResponse<List<SupportTicketRow>>.Ok(await GetListAsync<SupportTicketRow>("sp_SupportTickets_Mine", Who(caller)));

        public async Task<ApiResponse<SupportTicketDetail>> GetForCompany(SupportCaller caller, int ticketId)
            => Detail(await GetDataSetAsync("sp_SupportTicket_GetForCompany", Who(caller).Prepend(SqlParameterHelper.Input("@TicketId", ticketId)).ToArray()), "Request not found.");

        private static ApiResponse<SupportTicketDetail> Detail(DataSet ds, string notFound)
        {
            var head = ds.Tables.Count > 0 ? ds.Tables[0].ToList<SupportTicketDetail>().FirstOrDefault() : null;
            if (head == null) return ApiResponse<SupportTicketDetail>.Fail(notFound);
            if (ds.Tables.Count > 1) head.Messages = ds.Tables[1].ToList<SupportMessage>();
            if (ds.Tables.Count > 2) head.Files = ds.Tables[2].ToList<SupportFileInfo>();
            return ApiResponse<SupportTicketDetail>.Ok(head);
        }

        public async Task<ApiResponse<int>> CustomerReply(SupportCaller caller, int ticketId, string? body, IReadOnlyList<SupportUpload> files)
        {
            if ((SupportRules.MessageProblem(null, body, false) ?? SupportRules.FilesProblem(files)) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_SupportTicket_CustomerReply",
                Who(caller).Prepend(SqlParameterHelper.Input("@TicketId", ticketId)).Append(SqlParameterHelper.Input("@Body", body!.Trim())).ToArray());
            var result = TenantDeleteService.Result(dt, "MessageId");
            if (result.Success)
            {
                await AddFiles(ticketId, result.Data, files);
                await _notify.Notify(ticketId, "CustomerReply", SupportMailKind.CustomerReply, messageId: result.Data);
            }
            return result;
        }

        public async Task<ApiResponse<int>> CustomerClose(SupportCaller caller, int ticketId)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_SupportTicket_CustomerClose",
                Who(caller).Prepend(SqlParameterHelper.Input("@TicketId", ticketId)).ToArray()));

        public async Task<SupportFileContent?> FileForCompany(SupportCaller caller, int fileId)
            => File(await GetDataTableAsync("sp_SupportFile_GetForCompany", Who(caller).Prepend(SqlParameterHelper.Input("@FileId", fileId)).ToArray()));

        private static SupportFileContent? File(DataTable dt)
        {
            if (dt.Rows.Count == 0 || dt.Rows[0]["Content"] is not byte[] content) return null;
            return new SupportFileContent { FileName = dt.Rows[0]["FileName"].ToString() ?? "screenshot", ContentType = dt.Rows[0]["ContentType"].ToString() ?? "image/png", Content = content };
        }

        // ── platform ─────────────────────────────────────────────────────

        public async Task<ApiResponse<SupportQueue>> Queue(int platformUserId, SupportQueueQuery q)
        {
            q ??= new();
            var status = q.Status is "Active" or "All" || SupportRules.Statuses.Contains(q.Status) ? q.Status : "Active";
            var assigned = q.Assigned is "Me" or "None" ? q.Assigned : "All";
            var search = (q.Search ?? "").Trim();
            if (search.Length > 100) search = search[..100];
            var ds = await GetDataSetAsync("sp_SupportTickets_Queue", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", platformUserId),
                SqlParameterHelper.Input("@Status", status),
                SqlParameterHelper.Input("@Assigned", assigned),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search),
                SqlParameterHelper.Input("@CompanyId", q.CompanyId is > 0 ? q.CompanyId : null)
            });
            return ApiResponse<SupportQueue>.Ok(new SupportQueue
            {
                Rows = ds.Tables.Count > 0 ? ds.Tables[0].ToList<SupportQueueRow>() : new(),
                Counts = ds.Tables.Count > 1 ? ds.Tables[1].ToList<SupportQueueCounts>().FirstOrDefault() ?? new() : new()
            });
        }

        public async Task<ApiResponse<SupportTicketDetail>> GetForPlatform(int platformUserId, int ticketId)
            => Detail(await GetDataSetAsync("sp_SupportTicket_GetForPlatform", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@PlatformUserId", platformUserId)
            }), "Ticket not found.");

        public async Task<ApiResponse<int>> PlatformReply(int ticketId, SupportReplyRequest req, IReadOnlyList<SupportUpload> files, PlatformCaller caller)
        {
            req ??= new();
            if ((SupportRules.MessageProblem(null, req.Body, false) ?? SupportRules.FilesProblem(files)) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_SupportTicket_PlatformReply", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@Body", req.Body.Trim()),
                SqlParameterHelper.Input("@IsInternal", req.IsInternal),
                SqlParameterHelper.Input("@Status", req.Status is "Resolved" or "Open" ? req.Status : "WaitingOnCustomer"),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            var result = TenantDeleteService.Result(dt, "MessageId");
            if (result.Success)
            {
                await AddFiles(ticketId, result.Data, files);
                // a note tells nobody; a reply e-mails the client (and, when it resolves, the one who has it and the mailbox)
                if (!req.IsInternal)
                    await _notify.Notify(ticketId, req.Status == "Resolved" ? "Resolved" : null, SupportMailKind.TeamReply, caller.PlatformUserId, result.Data);
            }
            return result;
        }

        public async Task<ApiResponse<int>> Update(int ticketId, SupportUpdateRequest req, PlatformCaller caller)
        {
            if (req == null || !SupportRules.Statuses.Contains(req.Status) || !SupportRules.Priorities.Contains(req.Priority))
                return ApiResponse<int>.Fail("Choose a status and a priority.");
            var before = await BeforeChange(ticketId);
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_SupportTicket_Update", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@Status", req.Status),
                SqlParameterHelper.Input("@Priority", req.Priority),
                SqlParameterHelper.Input("@AssignedTo", req.AssignedTo is > 0 ? req.AssignedTo : null),
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success && before != null)
            {
                if (req.Status == "Resolved" && before.Status != "Resolved")
                    await _notify.Notify(ticketId, "Resolved", SupportMailKind.Resolved, caller.PlatformUserId);
                if (req.AssignedTo is > 0 && req.AssignedTo != before.AssignedTo)
                    await _notify.Notify(ticketId, "HandedOver", null, caller.PlatformUserId);
            }
            return result;
        }

        /// <summary>The status and the one who has the ticket before a change; null when they cannot be read.</summary>
        private async Task<SupportMailFacts?> BeforeChange(int ticketId)
        {
            try { return await _facts.Facts(ticketId, null, null); }
            catch (SqlException) { return null; }   // MainDB 77 not run yet: the change is saved without notifications
        }

        public async Task<SupportFileContent?> FileForPlatform(int fileId)
            => File(await GetDataTableAsync("sp_SupportFile_GetForPlatform", new[] { SqlParameterHelper.Input("@FileId", fileId) }));

        public async Task<ApiResponse<SupportUnread>> Unread(int platformUserId)
        {
            var dt = await GetDataTableAsync("sp_SupportTickets_Unread", new[] { SqlParameterHelper.Input("@PlatformUserId", platformUserId) });
            return ApiResponse<SupportUnread>.Ok(dt.ToList<SupportUnread>().FirstOrDefault() ?? new());
        }

        public async Task<ApiResponse<List<SupportAssignee>>> Assignees()
            => ApiResponse<List<SupportAssignee>>.Ok(await GetListAsync<SupportAssignee>("sp_SupportTicket_Assignees"));

        /// <summary>The ticket's timeline: raised, messages and events (MainDB 76), newest first.</summary>
        public async Task<ApiResponse<List<SupportHistoryItem>>> History(int ticketId)
            => ApiResponse<List<SupportHistoryItem>>.Ok(await GetListAsync<SupportHistoryItem>("sp_SupportTicket_History",
                new[] { SqlParameterHelper.Input("@TicketId", ticketId) }));

        /// <summary>Hand the ticket to a person or back to the queue; the note becomes an internal note.</summary>
        public async Task<ApiResponse<int>> Assign(int ticketId, SupportAssignRequest req, PlatformCaller caller)
        {
            req ??= new();
            var note = req.Note?.Trim();
            if (note is { Length: > SupportRules.MaxAssignNote }) return ApiResponse<int>.Fail($"Keep the note to {SupportRules.MaxAssignNote} characters.");
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_SupportTicket_Assign", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@AssignedTo", req.AssignedTo is > 0 ? req.AssignedTo : null),
                SqlParameterHelper.Input("@Note", string.IsNullOrEmpty(note) ? null : note),
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success && req.AssignedTo is > 0)
                await _notify.Notify(ticketId, "HandedOver", null, caller.PlatformUserId, note: note);
            return result;
        }

        // ── MainDB 78: tickets written down for a client, call backs ──

        public async Task<ApiResponse<List<SupportClient>>> Clients(string? search)
        {
            var s = (search ?? "").Trim();
            if (s.Length > 100) s = s[..100];
            return ApiResponse<List<SupportClient>>.Ok(await GetListAsync<SupportClient>("sp_SupportTicket_ClientSearch",
                new[] { SqlParameterHelper.Input("@Search", s.Length == 0 ? null : s) }));
        }

        public async Task<ApiResponse<List<SupportClientPerson>>> ClientPeople(int companyId)
            => ApiResponse<List<SupportClientPerson>>.Ok(await GetListAsync<SupportClientPerson>("sp_SupportTicket_ClientPeople",
                new[] { SqlParameterHelper.Input("@CompanyId", companyId) }));

        /// <summary>A ticket the team writes down for a client who phoned, e-mailed or messaged them.</summary>
        public async Task<ApiResponse<int>> CreateForClient(SupportCreateForClientRequest req, IReadOnlyList<SupportUpload> files, PlatformCaller caller)
        {
            req ??= new();
            if (req.CompanyId <= 0) return ApiResponse<int>.Fail("Pick the client.");
            if (req.UserId <= 0) return ApiResponse<int>.Fail("Pick the person the ticket is for.");
            if (req.ModuleId is not > 0) return ApiResponse<int>.Fail("Pick the product the problem is in.");
            if ((SupportRules.MessageProblem(req.Subject, req.Body, true) ?? SupportRules.FilesProblem(files)) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_SupportTicket_CreateForClient", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@UserId", req.UserId),
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@Subject", req.Subject!.Trim()),
                SqlParameterHelper.Input("@Body", req.Body!.Trim()),
                SqlParameterHelper.Input("@Channel", SupportRules.Channels.Contains(req.Channel) ? req.Channel : "Phone"),
                SqlParameterHelper.Input("@Priority", SupportRules.Priorities.Contains(req.Priority) ? req.Priority : "Normal"),
                SqlParameterHelper.Input("@AssignedTo", req.AssignedTo is > 0 ? req.AssignedTo : null),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            var result = TenantDeleteService.Result(dt, "TicketId");
            if (result.Success)
            {
                var messageId = Convert.ToInt32(dt.Rows[0]["MessageId"]);
                await AddFiles(result.Data, messageId, files);
                // the rest of the team, the support mailbox and the client; not the one who wrote it down
                await _notify.Notify(result.Data, "NewTicket", SupportMailKind.Raised, caller.PlatformUserId, messageId);
                if (req.AssignedTo is > 0 && req.AssignedTo != caller.PlatformUserId)
                    await _notify.Notify(result.Data, "HandedOver", null, caller.PlatformUserId);
            }
            return result;
        }

        /// <summary>The call back is made: the reply says what was agreed (to the client), then the call is logged.</summary>
        public async Task<ApiResponse<int>> LogCall(int ticketId, SupportLogCallRequest req, PlatformCaller caller)
        {
            req ??= new();
            var reply = await PlatformReply(ticketId, new SupportReplyRequest
            {
                Body = req.Body ?? "",
                IsInternal = false,
                Status = req.Status == "Resolved" ? "Resolved" : "WaitingOnCustomer"
            }, Array.Empty<SupportUpload>(), caller);
            if (!reply.Success) return reply;
            await ExecuteAsync("sp_SupportTicket_MarkCalled", new[]
            {
                SqlParameterHelper.Input("@TicketId", ticketId),
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId)
            });
            return ApiResponse<int>.Ok(reply.Data, "Call logged.");
        }
    }
}
