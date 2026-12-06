using System.Data;
using EncryptzBL.Common;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Jobs.Indexing
{
    /// <summary>The open jobs and what Google was told about them (Personal DB, script 29).</summary>
    public interface IJobIndexStore
    {
        Task<List<PublicPostingLinkDto>> GetOpenJobsAsync();
        Task<(List<IndexNotice> Told, int SentLastDay)> GetToldAsync();
        Task RecordAsync(IndexNotice notice);
    }

    public sealed class JobIndexStore : BaseRepository, IJobIndexStore
    {
        public JobIndexStore(PersonalDbHelper db) : base(db) { }

        public async Task<List<PublicPostingLinkDto>> GetOpenJobsAsync()
        {
            var dt = await GetDataTableAsync("jobs.sp_Public_Posting_Sitemap", Array.Empty<SqlParameter>());
            return dt == null
                ? new List<PublicPostingLinkDto>()
                : dt.Rows.Cast<DataRow>().Select(r => new PublicPostingLinkDto
                {
                    PostingId = Convert.ToInt32(r["PostingId"]),
                    Title = r["Title"]?.ToString() ?? "",
                    City = r["City"]?.ToString() ?? "",
                    UpdatedAt = Convert.ToDateTime(r["UpdatedAt"]),
                }).ToList();
        }

        public async Task<(List<IndexNotice> Told, int SentLastDay)> GetToldAsync()
        {
            var ds = await GetDataSetAsync("jobs.sp_SearchIndex_List", Array.Empty<SqlParameter>());
            var told = ds == null || ds.Tables.Count == 0
                ? new List<IndexNotice>()
                : ds.Tables[0].Rows.Cast<DataRow>().Select(r => new IndexNotice(
                    Convert.ToInt32(r["PostingId"]),
                    r["Url"]?.ToString() ?? "",
                    r["NoticeType"]?.ToString() ?? "",
                    r["PostingUpdatedAt"] == DBNull.Value ? null : Convert.ToDateTime(r["PostingUpdatedAt"]))).ToList();
            var sent = ds != null && ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0 ? Convert.ToInt32(ds.Tables[1].Rows[0]["SentLastDay"]) : 0;
            return (told, sent);
        }

        public Task RecordAsync(IndexNotice notice)
            => GetDataTableAsync("jobs.sp_SearchIndex_Record", new[]
            {
                SqlParameterHelper.Input("@PostingId", notice.PostingId),
                SqlParameterHelper.Input("@Url", notice.Url),
                SqlParameterHelper.Input("@NoticeType", notice.NoticeType),
                SqlParameterHelper.Input("@PostingUpdatedAt", (object?)notice.PostingUpdatedAt ?? DBNull.Value),
            });
    }

    /// <summary>What one round did.</summary>
    public sealed record IndexingRound(int Sent, int Waiting, PublishOutcome? StoppedBy);

    /// <summary>
    /// One round: compares the open jobs with what Google was told, sends what changed (within the
    /// daily allowance) and remembers each notice Google accepted. A refusal ends the round; what
    /// was not sent is sent at the next one.
    /// </summary>
    public sealed class JobIndexingRunner
    {
        private readonly IJobIndexStore _store;
        private readonly IGoogleIndexingPublisher _google;
        private readonly ILogger _logger;

        public JobIndexingRunner(IJobIndexStore store, IGoogleIndexingPublisher google, ILogger logger)
        {
            _store = store;
            _google = google;
            _logger = logger;
        }

        public async Task<IndexingRound> RunAsync(string site, int dailyLimit, CancellationToken ct)
        {
            var open = await _store.GetOpenJobsAsync();
            var (told, sentLastDay) = await _store.GetToldAsync();
            var plan = JobIndexingRules.Plan(open, told, site, Math.Max(0, dailyLimit - sentLastDay));

            var sent = 0;
            foreach (var notice in plan)
            {
                ct.ThrowIfCancellationRequested();
                var outcome = await _google.PublishAsync(notice.Url, notice.NoticeType, ct);
                if (outcome != PublishOutcome.Accepted)
                {
                    _logger.LogWarning("Google indexing stopped after {Sent} notices: {Outcome}", sent, outcome);
                    return new IndexingRound(sent, plan.Count - sent, outcome);
                }
                await _store.RecordAsync(notice);
                sent++;
            }

            if (sent > 0)
                _logger.LogInformation("Google indexing: {Sent} job pages told", sent);
            return new IndexingRound(sent, 0, null);
        }
    }
}
