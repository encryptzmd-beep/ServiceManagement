using EncryptzBL.Common;
using EncryptzBL.Infrastructure.Jobs.Indexing;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Tells Google about the public job pages (Indexing API), every few minutes, outside any
    /// request. Does nothing until the settings name a key file and the site address
    /// (GoogleIndexing:KeyFile, GoogleIndexing:SiteUrl); they are read again every round, so a
    /// change needs no restart.
    /// </summary>
    public sealed class JobIndexingWorker : BackgroundService
    {
        public const string HttpClientName = "GoogleIndexing";

        /// <summary>The first round waits for the API to finish starting.</summary>
        public static readonly TimeSpan FirstRoundAfter = TimeSpan.FromMinutes(1);

        private readonly IConfiguration _configuration;
        private readonly IServiceScopeFactory _scopes;
        private readonly IHttpClientFactory _http;
        private readonly ILogger<JobIndexingWorker> _logger;

        /// <summary>The client of the key read last: it keeps its token between rounds.</summary>
        private (string KeyText, GoogleIndexingClient Client)? _client;
        private string? _warned;

        public JobIndexingWorker(IConfiguration configuration, IServiceScopeFactory scopes, IHttpClientFactory http, ILogger<JobIndexingWorker> logger)
        {
            _configuration = configuration;
            _scopes = scopes;
            _http = http;
            _logger = logger;
        }

        /// <summary>The settings as they are now (defaults where nothing is set).</summary>
        public static GoogleIndexingOptions Read(IConfiguration configuration)
            => configuration.GetSection(GoogleIndexingOptions.Section).Get<GoogleIndexingOptions>() ?? new GoogleIndexingOptions();

        /// <summary>Minutes between rounds, kept between 5 minutes and a day.</summary>
        public static TimeSpan Interval(GoogleIndexingOptions options) => TimeSpan.FromMinutes(Math.Clamp(options.IntervalMinutes, 5, 1440));

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(FirstRoundAfter, stoppingToken);
                while (!stoppingToken.IsCancellationRequested)
                {
                    var options = Read(_configuration);
                    if (options.Configured)
                        await RoundAsync(options, stoppingToken);
                    await Task.Delay(Interval(options), stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }

        private async Task RoundAsync(GoogleIndexingOptions options, CancellationToken ct)
        {
            try
            {
                var client = await ClientAsync(options.KeyFile!, ct);
                if (client == null)
                    return;

                using var scope = _scopes.CreateScope();
                var store = new JobIndexStore(scope.ServiceProvider.GetRequiredService<PersonalDbHelper>());
                await new JobIndexingRunner(store, client, _logger)
                    .RunAsync(JobIndexingRules.SiteUrl(options.SiteUrl)!, Math.Clamp(options.DailyLimit, 0, 100_000), ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                // the next round tries again; the reason is the kind of failure, never the key
                _logger.LogWarning("Google indexing round failed ({ExceptionType})", ex.GetType().Name);
            }
        }

        private async Task<GoogleIndexingClient?> ClientAsync(string keyFile, CancellationToken ct)
        {
            string text;
            try
            {
                text = await File.ReadAllTextAsync(keyFile, ct);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Warn("the key file could not be read");
                return null;
            }

            if (_client is { } known && known.KeyText == text)
                return known.Client;

            var key = ServiceAccountKey.Parse(text);
            if (key == null)
            {
                Warn("the key file is not a Google service account key");
                return null;
            }

            var client = new GoogleIndexingClient(_http.CreateClient(HttpClientName), key);
            _client = (text, client);
            _warned = null;
            return client;
        }

        /// <summary>A problem with the settings is told once, not every round.</summary>
        private void Warn(string problem)
        {
            if (_warned == problem) return;
            _warned = problem;
            _logger.LogWarning("Google indexing is set up but {Problem}", problem);
        }
    }
}
