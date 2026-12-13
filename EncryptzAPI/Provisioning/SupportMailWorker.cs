using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Sends the e-mails of support ticket events (MainDB 77) in the background, one job at a time, so a
    /// slow or failing mail server never slows or fails a ticket. Nothing is sent unless the platform
    /// setting SupportEmails is true. A failed e-mail is logged and not tried again.
    /// </summary>
    public sealed class SupportMailWorker : BackgroundService
    {
        private readonly SupportMailQueue _queue;
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<SupportMailWorker> _logger;

        public SupportMailWorker(SupportMailQueue queue, IServiceScopeFactory scopes, ILogger<SupportMailWorker> logger)
        {
            _queue = queue;
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await foreach (var job in _queue.Reader.ReadAllAsync(stoppingToken))
                {
                    try { await Send(job); }
                    catch (Exception ex) { _logger.LogWarning("Support e-mails of ticket {TicketId} ({Kind}) not sent: {Error}", job.TicketId, job.Kind, ex.Message); }
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }

        private async Task Send(SupportMailJob job)
        {
            using var scope = _scopes.CreateScope();
            var facts = await scope.ServiceProvider.GetRequiredService<ISupportMailStore>().Facts(job.TicketId, job.MessageId, job.ActorPlatformUserId);
            if (facts == null) return;
            var mails = SupportMails.For(job.Kind, facts);
            if (mails.Count == 0) return;
            var email = scope.ServiceProvider.GetRequiredService<IEmailService>();
            foreach (var m in mails)
            {
                try
                {
                    await email.SendEmailAsync(m.To, m.Subject, m.Html);
                    _logger.LogInformation("Support e-mail sent: ticket {TicketId}, {Kind}", job.TicketId, job.Kind);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Support e-mail of ticket {TicketId} ({Kind}) not sent: {Error}", job.TicketId, job.Kind, ex.Message);
                }
            }
        }
    }
}
