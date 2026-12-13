using System.Net;
using System.Threading.Channels;

namespace EncryptzBL.Common.Platform
{
    /// <summary>A support ticket event that may send e-mails (MainDB 77).</summary>
    public enum SupportMailKind { Raised, TeamReply, CustomerReply, Resolved }

    /// <summary>Sent after the ticket is saved: which ticket, what happened, the message and who did it.</summary>
    public sealed record SupportMailJob(int TicketId, SupportMailKind Kind, int? MessageId = null, int? ActorPlatformUserId = null);

    /// <summary>What the e-mails of a ticket need (sp_SupportTicket_MailFacts).</summary>
    public sealed class SupportMailFacts
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string Priority { get; set; } = "";
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string? ModuleName { get; set; }
        public string? RaisedByName { get; set; }
        public string? RaisedByEmail { get; set; }
        public int? AssignedTo { get; set; }
        public string? AssignedToName { get; set; }
        public string? ActorName { get; set; }
        public string? MessageBody { get; set; }
        public bool? MessageInternal { get; set; }
        public string? MessageAuthor { get; set; }
        public int MessageFiles { get; set; }
        public string? SupportMailbox { get; set; }
        public string? SupportEmails { get; set; }
        public string? PublicUrl { get; set; }
        /// <summary>Request or Callback (MainDB 78).</summary>
        public string? Kind { get; set; }
        /// <summary>How the client reached the team, when the team wrote the ticket down.</summary>
        public string? Channel { get; set; }
        /// <summary>The platform user who wrote the ticket down for the client.</summary>
        public string? CreatedByName { get; set; }
        public string? CallbackPhone { get; set; }
        public string? CallbackWhen { get; set; }
    }

    /// <summary>One e-mail to send.</summary>
    public sealed record SupportMail(string To, string Subject, string Html);

    /// <summary>The jobs waiting to be e-mailed, inside this process (a job lost at a restart only loses its e-mail).</summary>
    public sealed class SupportMailQueue
    {
        private readonly Channel<SupportMailJob> _channel = Channel.CreateBounded<SupportMailJob>(
            new BoundedChannelOptions(1000) { SingleReader = true, FullMode = BoundedChannelFullMode.DropOldest });

        public ChannelReader<SupportMailJob> Reader => _channel.Reader;

        public void Enqueue(SupportMailJob job)
        {
            if (job.TicketId > 0) _channel.Writer.TryWrite(job);
        }
    }

    /// <summary>
    /// The e-mails of a support ticket event (MainDB 77), as agreed: the support mailbox hears of a new
    /// ticket, a client reply and a resolved ticket; the client hears that the ticket was received,
    /// every reply of the team and that it is resolved. Nothing is sent unless SupportEmails is true.
    /// Internal notes are never e-mailed.
    /// </summary>
    public static class SupportMails
    {
        public const string DefaultUrl = "https://serviceapp.encryptz.in";

        public static bool On(SupportMailFacts f) => bool.TryParse((f.SupportEmails ?? "").Trim(), out var on) && on;

        public static IReadOnlyList<SupportMail> For(SupportMailKind kind, SupportMailFacts f)
        {
            var list = new List<SupportMail>();
            if (!On(f)) return list;
            var mailbox = (f.SupportMailbox ?? "").Trim();
            var client = (f.RaisedByEmail ?? "").Trim();
            var hasMailbox = RegistrationRules.IsEmail(mailbox);
            var hasClient = RegistrationRules.IsEmail(client);
            var url = BaseUrl(f.PublicUrl);
            var consoleLink = $"{url}/platform/support/{f.TicketId}";
            var clientLink = $"{url}/company/support?ticket={f.TicketId}";
            var no = f.TicketNo;
            var subject = OneLine(f.Subject);

            switch (kind)
            {
                case SupportMailKind.Raised when f.Kind == "Callback":
                    if (hasMailbox)
                        list.Add(new(mailbox, $"[{no}] Call back requested: {subject}", Team(
                            $"<p><strong>{H(f.RaisedByName ?? "A client")}</strong> asked to be called back on <strong>{H(f.CallbackPhone ?? "")}</strong>, {H(When(f.CallbackWhen))}.</p>"
                            + Facts(f) + Quote(f.MessageBody), consoleLink)));
                    if (hasClient)
                        list.Add(new(client, $"We will call you back ({no})", Client(f.RaisedByName,
                            $"<p>We received your call back request <strong>{H(no)}</strong>: <em>{H(subject)}</em>. We will call you on <strong>{H(f.CallbackPhone ?? "")}</strong>, "
                            + $"{H(When(f.CallbackWhen))} (working hours {CallbackHours}).</p>", clientLink, "See your request")));
                    break;
                case SupportMailKind.Raised:
                    var noted = !string.IsNullOrWhiteSpace(f.CreatedByName);
                    if (hasMailbox)
                        list.Add(new(mailbox, $"[{no}] New ticket: {subject}", Team(
                            (noted ? $"<p>{H(f.CreatedByName!)} wrote down a ticket for the client ({H(Channel(f.Channel))}).</p>" : "<p>A new support ticket was raised.</p>")
                            + Facts(f) + Quote(f.MessageBody), consoleLink)));
                    if (hasClient)
                        list.Add(new(client, $"We received your request {no}", Client(f.RaisedByName,
                            (noted
                                ? $"<p>Thank you for contacting us. {H(f.CreatedByName!)} from Encryptz support noted your request <strong>{H(no)}</strong>: <em>{H(subject)}</em>. "
                                : $"<p>Thank you. We received your request <strong>{H(no)}</strong>: <em>{H(subject)}</em>. ")
                            + "Our team will reply in the app; you will see it under Help and in your bell, and we will e-mail you too.</p>", clientLink, "See your request")));
                    break;

                case SupportMailKind.TeamReply:
                    if (f.MessageInternal == true) break;
                    if (hasClient)
                    {
                        var resolved = f.Status == "Resolved";
                        list.Add(new(client, (resolved ? "Your request is resolved: " : "Support replied: ") + $"{subject} ({no})", Client(f.RaisedByName,
                            $"<p>{H(f.MessageAuthor ?? "Encryptz support")} from Encryptz support replied to your request <strong>{H(no)}</strong>"
                            + (resolved ? " and marked it resolved" : "") + ":</p>" + Quote(f.MessageBody)
                            + (resolved ? ResolvedNote : ""), clientLink, resolved ? "See your request" : "Reply in the app")));
                    }
                    if (f.Status == "Resolved" && hasMailbox)
                        list.Add(MailboxResolved(mailbox, f, consoleLink));
                    break;

                case SupportMailKind.CustomerReply:
                    if (hasMailbox)
                        list.Add(new(mailbox, $"[{no}] Client replied: {subject}", Team(
                            $"<p><strong>{H(f.RaisedByName ?? "The client")}</strong> ({H(f.CompanyName ?? "")}) replied. The ticket is <strong>Open</strong> again. "
                            + (string.IsNullOrWhiteSpace(f.AssignedToName) ? "Nobody has it yet." : $"It is with <strong>{H(f.AssignedToName!)}</strong>.") + "</p>"
                            + Quote(f.MessageBody), consoleLink)));
                    break;

                case SupportMailKind.Resolved:
                    if (hasClient)
                        list.Add(new(client, $"Your request is resolved: {subject} ({no})", Client(f.RaisedByName,
                            $"<p>Your request <strong>{H(no)}</strong> is resolved.</p>" + ResolvedNote, clientLink, "See your request")));
                    if (hasMailbox) list.Add(MailboxResolved(mailbox, f, consoleLink));
                    break;
            }
            return list;
        }

        /// <summary>The working hours a call back is made in.</summary>
        public const string CallbackHours = "9:30 AM to 6 PM";

        /// <summary>When the client wants the call, in words.</summary>
        public static string When(string? when) => when switch
        {
            "Morning" => "in the morning",
            "Afternoon" => "in the afternoon",
            "Evening" => "in the evening",
            _ => "as soon as possible"
        };

        private static string Channel(string? channel) => channel switch
        {
            "Email" => "by e-mail",
            "WhatsApp" => "on WhatsApp",
            "Other" => "another way",
            _ => "by phone"
        };

        private const string ResolvedNote = "<p>If it is not solved, reply from Help within 7 days and it opens again. After 7 days it closes.</p>";

        private static SupportMail MailboxResolved(string mailbox, SupportMailFacts f, string link)
            => new(mailbox, $"[{f.TicketNo}] Resolved: {OneLine(f.Subject)}", Team(
                $"<p><strong>{H(f.ActorName ?? f.AssignedToName ?? "The team")}</strong> marked {H(f.TicketNo)} ({H(f.CompanyName ?? "")}) as resolved.</p>", link));

        private static string Facts(SupportMailFacts f)
        {
            var rows = new List<(string, string?)>
            {
                ("Ticket", f.TicketNo),
                ("Company", f.CompanyName + (string.IsNullOrWhiteSpace(f.CompanyCode) ? "" : $" ({f.CompanyCode})")),
                ("Raised by", f.RaisedByName + (string.IsNullOrWhiteSpace(f.RaisedByEmail) ? "" : $", {f.RaisedByEmail}")),
                ("Written down by", string.IsNullOrWhiteSpace(f.CreatedByName) ? null : $"{f.CreatedByName} ({Channel(f.Channel)})"),
                ("Call on", f.Kind == "Callback" ? $"{f.CallbackPhone}, {When(f.CallbackWhen)}" : null),
                ("Application", f.ModuleName),
                ("Priority", f.Priority),
                ("Screenshots", f.MessageFiles > 0 ? f.MessageFiles.ToString() : null),
            };
            return "<table style='border-collapse:collapse;margin:12px 0;font-size:13px'>"
                + string.Concat(rows.Where(r => !string.IsNullOrWhiteSpace(r.Item2)).Select(r =>
                    $"<tr><td style='padding:3px 14px 3px 0;color:#5a6a7e'>{H(r.Item1)}</td><td style='padding:3px 0'>{H(r.Item2!)}</td></tr>"))
                + "</table>";
        }

        private static string Quote(string? body)
            => string.IsNullOrWhiteSpace(body) ? ""
             : $"<div style='border-left:3px solid #cfdcec;padding:4px 12px;margin:12px 0;color:#33415c;white-space:pre-line'>{H(Cut(body!.Trim(), 2000))}</div>";

        private static string Button(string link, string text)
            => $"<p><a href='{H(link)}' style='display:inline-block;padding:10px 18px;background:#1b4a7a;color:#ffffff;border-radius:6px;text-decoration:none;'>{H(text)}</a></p>";

        private static string Team(string inner, string link)
            => "<p style='font-weight:700;color:#1b4a7a'>Encryptz <span style='color:#d42b2b'>Support</span></p>" + inner + Button(link, "Open the ticket")
             + "<p style='font-size:12px;color:#8a9ab0'>Sent by the Encryptz platform console. Answer in the console, not by replying to this e-mail.</p>";

        private static string Client(string? name, string inner, string link, string button)
            => (string.IsNullOrWhiteSpace(name) ? "<p>Hello,</p>" : $"<p>Hello {H(name!.Trim())},</p>") + inner + Button(link, button)
             + "<p>Regards,<br/>Encryptz</p><p style='font-size:12px;color:#8a9ab0'>Please do not reply to this e-mail; answer from Help in the app so your message stays with the request.</p>";

        /// <summary>The platform address from the PublicUrl setting (the same fallback as the other e-mails).</summary>
        public static string BaseUrl(string? stored)
            => Uri.TryCreate((stored ?? "").Trim(), UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp)
                ? u.ToString().TrimEnd('/') : DefaultUrl;

        /// <summary>A subject line: no line breaks (they would break the mail header), at most 150 characters.</summary>
        public static string OneLine(string? text) => Cut(string.Join(' ', (text ?? "").Split(new[] { '\r', '\n', '\t' }, StringSplitOptions.RemoveEmptyEntries)).Trim(), 150);

        private static string Cut(string text, int max) => text.Length <= max ? text : text[..(max - 1)] + "…";
        private static string H(string text) => WebUtility.HtmlEncode(text);
    }
}
