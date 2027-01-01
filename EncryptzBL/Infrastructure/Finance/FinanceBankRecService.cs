using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.BankRecRules;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceBankRecService
    {
        /// <summary>The account on a day; ledgerId 0 = the first account this person may open.</summary>
        Task<ApiResponse<BankRecDto>> Day(Gstr1Caller who, int ledgerId, DateTime? to);
        Task<ApiResponse<BankClearedDto>> Cleared(Gstr1Caller who, int ledgerId, DateTime? to, string? find, int skip);
        Task<ApiResponse<List<BankEntryDto>>> Choices(Gstr1Caller who, int ledgerId, int lineId);
        Task<ApiResponse<int>> Clear(Gstr1Caller who, int userId, string? ip, BankClearDto dto);
        Task<ApiResponse<int>> ClearOlder(Gstr1Caller who, int userId, string? ip, BankOlderDto dto);
        Task<ApiResponse<int>> Same(Gstr1Caller who, int userId, string? ip, BankSameDto dto);
        /// <summary>Puts together every line and entry with the same number and amount.</summary>
        Task<ApiResponse<int>> Match(Gstr1Caller who, int userId, string? ip, BankLedgerDto dto);
        Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, BankUndoDto dto);
        Task<ApiResponse<int>> OldSave(Gstr1Caller who, int userId, string? ip, BankOldEntryDto dto);
        Task<ApiResponse<int>> OldRemove(Gstr1Caller who, int userId, string? ip, BankUndoDto dto);

        Task<ApiResponse<List<BankStatementDto>>> Statements(Gstr1Caller who, int ledgerId);
        Task<ApiResponse<BankPreviewDto>> Preview(Gstr1Caller who, BankImportDto dto);
        Task<ApiResponse<BankImportedDto>> Import(Gstr1Caller who, int userId, string? ip, BankImportDto dto);
        Task<ApiResponse<int>> TakeBack(Gstr1Caller who, int userId, string? ip, BankUndoDto dto);

        Task<ApiResponse<BankTemplatesDto>> Templates(Gstr1Caller who);
        Task<ApiResponse<int>> TemplateSave(Gstr1Caller who, int userId, string? ip, BankTemplateDto dto);
        Task<ApiResponse<int>> TemplateRemove(Gstr1Caller who, int userId, string? ip, int templateId);
    }

    /// <summary>
    /// Bank Reconciliation (page 56) on the tenant database (ProjectDB/131_Finance_Bank_Reconciliation.sql). Changes no voucher.
    /// An account is of the whole tenant: only for who may open every branch that uses it.
    /// </summary>
    public sealed class FinanceBankRecService : BaseRepository, IFinanceBankRecService
    {
        public const int PageRows = 200;
        public FinanceBankRecService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;
        private static ApiResponse<T> No<T>(string? why) => ApiResponse<T>.Fail(why ?? "Could not do it.");

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        // ── the account ──

        private static BankDto Bank(BankRow b) => new() { LedgerId = b.LedgerId, Name = b.Name, AccountNo = b.AccountNo, TemplateId = b.TemplateId };

        private async Task<(List<BankRow> Mine, BankRow? Bank, string? Problem)> Scope(Gstr1Caller who, int ledgerId)
        {
            if (who.LocationId <= 0) return (new(), null, FinanceVoucherService.NoBranch);
            var all = (await GetDataTableAsync("fin.sp_BankRec_Banks", new[] { In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin) })).ToList<BankRow>();
            if (all.Count == 0) return (all, null, "There is no bank ledger yet. Add one in Masters › Ledgers, in the group Bank Accounts.");
            var mine = all.Where(b => string.IsNullOrEmpty(b.Closed)).ToList();
            var bank = ledgerId == 0 ? mine.FirstOrDefault() : all.FirstOrDefault(b => b.LedgerId == ledgerId);
            if (bank == null && ledgerId != 0) return (mine, null, "That bank account is not in the ledgers.");
            bank ??= all[0];
            return string.IsNullOrEmpty(bank.Closed) ? (mine, bank, null)
                : (mine, null, $"{bank.Name} is also used in {bank.Closed}, a branch you cannot open. Ask the owner for access to every branch that uses the account.");
        }

        private sealed record Data(BankHeadRow Head, List<BankEntryRow> Entries, List<BankLineRow> Lines, List<BankApartRow> Apart, List<int> Void)
        {
            public R.Found Found() => R.Match(Lines, Entries, Apart);
        }
        private async Task<Data> Read(int companyId, int ledgerId, DateTime to)
        {
            var ds = await GetDataSetAsync("fin.sp_BankRec_Read", new[] { In("@CompanyId", companyId), In("@LedgerId", ledgerId), In("@To", to) });
            return new Data(ds.Tables[0].ToList<BankHeadRow>()[0], ds.Tables[1].ToList<BankEntryRow>(), ds.Tables[2].ToList<BankLineRow>(), ds.Tables[3].ToList<BankApartRow>(), ds.Tables[4].ToList<BankMatchIdRow>().Select(x => x.MatchId).ToList());
        }

        public Task<ApiResponse<BankRecDto>> Day(Gstr1Caller who, int ledgerId, DateTime? to) => Guard(async () =>
        {
            var (mine, bank, problem) = await Scope(who, ledgerId);
            if (bank == null) return No<BankRecDto>(problem);
            var r = new BankRecDto { Banks = mine.Select(Bank).ToList(), LedgerId = bank.LedgerId, LocationId = who.LocationId, To = (to ?? Today()).Date };
            var d = await Read(who.CompanyId, bank.LedgerId, r.To);
            R.Show(r, d.Head, d.Entries, d.Lines, d.Found());
            return ApiResponse<BankRecDto>.Ok(r);
        });

        public Task<ApiResponse<BankClearedDto>> Cleared(Gstr1Caller who, int ledgerId, DateTime? to, string? find, int skip) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, ledgerId);
            if (bank == null) return No<BankClearedDto>(problem);
            var rows = (await GetDataTableAsync("fin.sp_BankRec_Cleared", new[] { In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@To", (to ?? Today()).Date),
                In("@Find", string.IsNullOrWhiteSpace(find) ? null : find.Trim() is { Length: > 100 } f ? f[..100] : find.Trim()), In("@Skip", Math.Max(0, skip)), In("@Take", PageRows) })).ToList<BankClearedRow>();
            return ApiResponse<BankClearedDto>.Ok(new BankClearedDto { Total = rows.FirstOrDefault()?.Total ?? 0, Rows = rows.Select(R.Cleared).ToList() });
        });

        public Task<ApiResponse<List<BankEntryDto>>> Choices(Gstr1Caller who, int ledgerId, int lineId) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, ledgerId);
            if (bank == null) return No<List<BankEntryDto>>(problem);
            var d = await Read(who.CompanyId, bank.LedgerId, Today());
            var line = d.Lines.FirstOrDefault(l => l.LineId == lineId);
            return line == null ? No<List<BankEntryDto>>(Gone) : ApiResponse<List<BankEntryDto>>.Ok(R.Choices(line, d.Entries));
        });
        private const string Gone = "This line is cleared already. Load the page again.";

        // ── write ──

        private async Task<(bool Ok, string Message, int Id)> Run(string proc, params SqlParameter[] p)
        {
            var r = (await GetDataTableAsync(proc, p)).Rows[0];
            return (Convert.ToBoolean(r["Success"]), r["Message"]?.ToString() ?? "", Convert.ToInt32(r["Id"]));
        }
        private Task Audit(int companyId, string entity, int id, string action, int userId, string? ip, params (string, object?, object?)[] changes) => ExecuteAsync("fin.sp_MasterAudit_Write", new[]
        {
            In("@CompanyId", companyId), In("@EntityName", entity), In("@EntityId", id), In("@Action", action), In("@Changes", FinanceRules.Changes(changes)), In("@UserId", userId), In("@Ip", ip),
        });
        private static string Named(BankEntryRow e) => string.Join(" · ", new[] { e.VoucherNo ?? "Before the books", e.Party, e.Amount.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture) }.Where(x => !string.IsNullOrEmpty(x)));

        private sealed record New(DateTime ClearDate, int How, int? LineId, IReadOnlyCollection<BankEntryRow> Entries);

        /// <summary>Saves matches. What no longer holds goes, and the typed date of an entry that gets a line or another date.</summary>
        private async Task<(bool Ok, string Message, int Count)> Save(int companyId, int ledgerId, int userId, Data d, IReadOnlyCollection<New> matches)
        {
            var body = JsonSerializer.Serialize(matches.Select((m, i) => new
            {
                n = i + 1, clearDate = m.ClearDate.ToString("yyyy-MM-dd"), how = m.How, lineId = m.LineId,
                entries = m.Entries.Select(e => new { voucherId = e.VoucherId, oldEntryId = e.OldEntryId, drCr = e.DrCr, amount = e.Amount, refNo = e.RefNo, nth = e.Nth }),
            }));
            var replace = d.Void.Concat(matches.SelectMany(m => m.Entries).Where(e => e.MatchId != null).Select(e => e.MatchId!.Value)).Distinct();
            return await Run("fin.sp_BankRec_Save", In("@CompanyId", companyId), In("@LedgerId", ledgerId), In("@Matches", body), In("@Replace", JsonSerializer.Serialize(replace)), In("@UserId", userId));
        }

        public Task<ApiResponse<int>> Clear(Gstr1Caller who, int userId, string? ip, BankClearDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var d = await Read(who.CompanyId, bank.LedgerId, Today());
            var e = d.Entries.FirstOrDefault(x => x.LineId == null && R.Key(x) == dto.Key);
            if (e == null) return No<int>("This entry was changed or is cleared already. Load the page again.");
            if (R.DateProblem(e.EntryDate, dto.Date, Today()) is { } wrong) return No<int>(wrong);
            var (ok, said, _) = await Save(who.CompanyId, bank.LedgerId, userId, d, new[] { new New(dto.Date!.Value.Date, R.Typed, null, new[] { e }) });
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Cleared", null, Named(e)), ("Clear date", null, dto.Date.Value.ToString("dd-MM-yyyy")));
            return ApiResponse<int>.Ok(1);
        });

        public Task<ApiResponse<int>> ClearOlder(Gstr1Caller who, int userId, string? ip, BankOlderDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            if (dto.UpTo == null || dto.UpTo.Value.Date > Today()) return No<int>("Choose a day up to today.");
            var d = await Read(who.CompanyId, bank.LedgerId, Today());
            // an entry from before the books was typed in because it is not cleared
            var them = d.Entries.Where(e => e.MatchId == null && e.VoucherId > 0 && e.EntryDate <= dto.UpTo.Value.Date).ToList();
            if (dto.Count == null) return ApiResponse<int>.Ok(them.Count);
            if (them.Count == 0) return No<int>("Nothing is open up to that day.");
            if (them.Count != dto.Count) return No<int>("The entries changed meanwhile. Look at the number again.");
            var (ok, said, n) = await Save(who.CompanyId, bank.LedgerId, userId, d, them.Select(e => new New(e.EntryDate, R.Older, null, new[] { e })).ToList());
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Older entries cleared", null, n), ("Up to", null, dto.UpTo.Value.ToString("dd-MM-yyyy")));
            return ApiResponse<int>.Ok(n);
        });

        public Task<ApiResponse<int>> Same(Gstr1Caller who, int userId, string? ip, BankSameDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var d = await Read(who.CompanyId, bank.LedgerId, Today());
            var line = d.Lines.FirstOrDefault(l => l.LineId == dto.LineId);
            if (line == null) return No<int>(Gone);
            var keys = (dto.Keys ?? new()).ToHashSet();
            var chosen = d.Entries.Where(e => e.LineId == null && keys.Contains(R.Key(e))).ToList();
            if (chosen.Count != keys.Count) return No<int>("An entry was changed or is cleared already. Load the page again.");
            if (R.SameProblem(line, chosen) is { } wrong) return No<int>(wrong);
            var offered = chosen.Count == 1 && d.Found().Perhaps.TryGetValue(line.LineId, out var p) && R.Key(p.Entry) == R.Key(chosen[0]);
            var (ok, said, _) = await Save(who.CompanyId, bank.LedgerId, userId, d, new[] { new New(line.LineDate, offered ? R.SaidSame : R.Chosen, line.LineId, chosen) });
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Matched", null, string.Join(", ", chosen.Take(5).Select(Named)) + (chosen.Count > 5 ? $" and {chosen.Count - 5} more" : "")), ("Statement", null, $"{line.LineDate:dd-MM-yyyy} {line.Text}"));
            return ApiResponse<int>.Ok(1);
        });

        private async Task<(bool Ok, string Message, int Count)> MatchSure(int companyId, int ledgerId, int userId)
        {
            var d = await Read(companyId, ledgerId, Today());
            var sure = d.Found().Sure;
            return sure.Count == 0 ? (true, "", 0) : await Save(companyId, ledgerId, userId, d, sure.Select(p => new New(p.Line.LineDate, R.ByNumber, p.Line.LineId, new[] { p.Entry })).ToList());
        }

        public Task<ApiResponse<int>> Match(Gstr1Caller who, int userId, string? ip, BankLedgerDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var (ok, said, n) = await MatchSure(who.CompanyId, bank.LedgerId, userId);
            if (!ok) return No<int>(said);
            if (n > 0) await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Matched by number", null, n));
            return ApiResponse<int>.Ok(n);
        });

        public Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, BankUndoDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var (ok, said, id) = await Run("fin.sp_BankRec_Undo", In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@MatchId", dto.Id), In("@UserId", userId));
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Undone", null, said));
            return ApiResponse<int>.Ok(id);
        });

        public Task<ApiResponse<int>> OldSave(Gstr1Caller who, int userId, string? ip, BankOldEntryDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var party = (dto.Party ?? "").Trim(); var no = (dto.RefNo ?? "").Trim(); var amount = Math.Round(dto.Amount, 2);
            if (dto.Date == null || dto.Date.Value.Year < 2000) return No<int>("Enter the date.");
            if (party.Length is 0 or > 150) return No<int>("Enter the party (at most 150 characters).");
            if (no.Length > 30) return No<int>("The cheque number has at most 30 characters.");
            if (amount <= 0 || amount >= 1e13m) return No<int>("Enter the amount.");
            var (ok, said, id) = await Run("fin.sp_BankRec_OldSave", In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@EntryDate", dto.Date.Value.Date), In("@DrCr", dto.Received ? "D" : "C"), In("@Party", party),
                In("@RefNo", no.Length == 0 ? null : no), In("@Amount", amount), In("@UserId", userId));
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Entry from before the books", null, $"{dto.Date.Value:dd-MM-yyyy} · {party} · {no} · {(dto.Received ? "received" : "paid")}"), ("Amount", null, amount));
            return ApiResponse<int>.Ok(id);
        });

        public Task<ApiResponse<int>> OldRemove(Gstr1Caller who, int userId, string? ip, BankUndoDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var (ok, said, id) = await Run("fin.sp_BankRec_OldRemove", In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@OldEntryId", dto.Id), In("@UserId", userId));
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Entry from before the books removed", null, said));
            return ApiResponse<int>.Ok(id);
        });

        // ── import ──

        private async Task<(List<BankLineRow> Before, List<BankStatementDto> Files)> Known(int companyId, int ledgerId, DateTime from, DateTime to)
        {
            var ds = await GetDataSetAsync("fin.sp_BankRec_Lines", new[] { In("@CompanyId", companyId), In("@LedgerId", ledgerId), In("@From", from), In("@To", to) });
            return (ds.Tables[0].ToList<BankLineRow>(), ds.Tables[1].ToList<BankStatementDto>());
        }

        public Task<ApiResponse<List<BankStatementDto>>> Statements(Gstr1Caller who, int ledgerId) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, ledgerId);
            return bank == null ? No<List<BankStatementDto>>(problem) : ApiResponse<List<BankStatementDto>>.Ok((await Known(who.CompanyId, bank.LedgerId, Today().AddDays(1), Today())).Files);
        });

        private async Task<(BankRow? Bank, List<BankLineRow> All, List<BankLineRow> New, int Before, string? Problem)> Open(Gstr1Caller who, BankImportDto dto)
        {
            var none = new List<BankLineRow>();
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return (null, none, none, 0, problem);
            var (lines, wrong) = R.Read(dto.Lines, Today());
            if (wrong != null) return (null, none, none, 0, wrong);
            var before = (await Known(who.CompanyId, bank.LedgerId, lines[0].LineDate, lines[^1].LineDate)).Before;
            return (bank, lines, R.New(lines, before), before.Count, null);
        }

        public Task<ApiResponse<BankPreviewDto>> Preview(Gstr1Caller who, BankImportDto dto) => Guard(async () =>
        {
            var (bank, all, fresh, _, problem) = await Open(who, dto);
            return bank == null ? No<BankPreviewDto>(problem) : ApiResponse<BankPreviewDto>.Ok(new BankPreviewDto { From = all[0].LineDate, To = all[^1].LineDate, Lines = fresh.Count, Before = all.Count - fresh.Count });
        });

        public Task<ApiResponse<BankImportedDto>> Import(Gstr1Caller who, int userId, string? ip, BankImportDto dto) => Guard(async () =>
        {
            var (bank, all, fresh, before, problem) = await Open(who, dto);
            if (bank == null) return No<BankImportedDto>(problem);
            if (fresh.Count == 0) return No<BankImportedDto>("Every line of this file was imported before.");
            var name = Path.GetFileName((dto.FileName ?? "").Trim()) is { Length: > 0 } f ? f : "statement";
            if (name.Length > 200) name = name[..199] + "…";
            var body = JsonSerializer.Serialize(fresh.Select((l, i) => new { LineNum = i + 1, LineDate = l.LineDate.ToString("yyyy-MM-dd"), l.Text, l.RefNo, l.Withdrawn, l.Deposited, l.Balance }));
            var (ok, said, _) = await Run("fin.sp_BankRec_Import", In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@TemplateId", dto.TemplateId), In("@FileName", name), In("@From", all[0].LineDate), In("@To", all[^1].LineDate),
                In("@Skipped", all.Count - fresh.Count), In("@Known", before), In("@Lines", body), In("@UserId", userId));
            if (!ok) return No<BankImportedDto>(said);
            var (_, _, matched) = await MatchSure(who.CompanyId, bank.LedgerId, userId);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Statement imported", null, name), ("Days", null, $"{all[0].LineDate:dd-MM-yyyy} to {all[^1].LineDate:dd-MM-yyyy}"), ("Lines", null, fresh.Count), ("Matched by number", null, matched));
            return ApiResponse<BankImportedDto>.Ok(new BankImportedDto { Lines = fresh.Count, Matched = matched, To = all[^1].LineDate });
        });

        public Task<ApiResponse<int>> TakeBack(Gstr1Caller who, int userId, string? ip, BankUndoDto dto) => Guard(async () =>
        {
            var (_, bank, problem) = await Scope(who, dto.LedgerId);
            if (bank == null) return No<int>(problem);
            var (ok, said, id) = await Run("fin.sp_BankRec_TakeBack", In("@CompanyId", who.CompanyId), In("@LedgerId", bank.LedgerId), In("@StatementId", dto.Id), In("@UserId", userId));
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.AuditEntity, bank.LedgerId, "U", userId, ip, ("Statement taken back", null, said));
            return ApiResponse<int>.Ok(id);
        });

        // ── templates ──

        private async Task<(List<BankTemplateDto> Templates, List<BankAccountTemplateRow> Uses)> AllTemplates(int companyId)
        {
            var ds = await GetDataSetAsync("fin.sp_BankTemplate_List", new[] { In("@CompanyId", companyId) });
            return (ds.Tables[0].ToList<BankTemplateDto>(), ds.Tables[1].ToList<BankAccountTemplateRow>());
        }

        public Task<ApiResponse<BankTemplatesDto>> Templates(Gstr1Caller who) => Guard(async () =>
        {
            var (mine, _, problem) = await Scope(who, 0);
            if (mine.Count == 0) return No<BankTemplatesDto>(problem);
            var (all, uses) = await AllTemplates(who.CompanyId);
            foreach (var t in all) t.Accounts = uses.Where(u => u.TemplateId == t.TemplateId && mine.Any(b => b.LedgerId == u.LedgerId)).Select(u => u.LedgerId).ToList();
            return ApiResponse<BankTemplatesDto>.Ok(new BankTemplatesDto { Banks = mine.Select(Bank).ToList(), Templates = all });
        });

        private static readonly string[] Orders = { "", "Day-month-year", "Month-day-year", "Year-month-day" }, Kinds = { "", "Withdrawn and Deposited apart", "One amount with Dr / Cr", "One amount, minus is withdrawn" };

        public Task<ApiResponse<int>> TemplateSave(Gstr1Caller who, int userId, string? ip, BankTemplateDto dto) => Guard(async () =>
        {
            var (mine, _, problem) = await Scope(who, 0);
            if (mine.Count == 0) return No<int>(problem);
            if (R.Template(dto) is { } wrong) return No<int>(wrong);
            var (all, uses) = await AllTemplates(who.CompanyId);
            var old = all.FirstOrDefault(t => t.TemplateId == dto.TemplateId);
            var accounts = (dto.Accounts ?? new()).Where(a => mine.Any(b => b.LedgerId == a)).Distinct().ToList();
            var (ok, said, id) = await Run("fin.sp_BankTemplate_Save", In("@CompanyId", who.CompanyId), In("@TemplateId", dto.TemplateId), In("@Name", dto.Name), In("@DateOrder", dto.DateOrder), In("@AmountKind", dto.AmountKind),
                In("@ColDate", dto.ColDate), In("@ColText", dto.ColText), In("@ColRef", dto.ColRef), In("@ColOut", dto.ColOut), In("@ColIn", dto.ColIn), In("@ColAmount", dto.ColAmount), In("@ColSide", dto.ColSide), In("@ColBalance", dto.ColBalance),
                In("@Accounts", JsonSerializer.Serialize(accounts)), In("@Mine", JsonSerializer.Serialize(mine.Select(b => b.LedgerId))), In("@UserId", userId));
            if (!ok) return No<int>(said);
            string Names(IEnumerable<int> ids) => string.Join(", ", mine.Where(b => ids.Contains(b.LedgerId)).Select(b => b.Name));
            await Audit(who.CompanyId, R.TemplateEntity, id, old == null ? "C" : "U", userId, ip, ("Name", old?.Name, dto.Name), ("Dates", old == null ? null : Orders[old.DateOrder], Orders[dto.DateOrder]), ("Amounts", old == null ? null : Kinds[old.AmountKind], Kinds[dto.AmountKind]),
                ("Date", old?.ColDate, dto.ColDate), ("Description", old?.ColText, dto.ColText), ("Cheque no", old?.ColRef, dto.ColRef), ("Withdrawn", old?.ColOut, dto.ColOut), ("Deposited", old?.ColIn, dto.ColIn), ("Amount", old?.ColAmount, dto.ColAmount),
                ("Dr / Cr", old?.ColSide, dto.ColSide), ("Balance", old?.ColBalance, dto.ColBalance), ("Accounts", old == null ? null : Names(uses.Where(u => u.TemplateId == id).Select(u => u.LedgerId)), Names(accounts)));
            return ApiResponse<int>.Ok(id, "The template is saved.");
        });

        public Task<ApiResponse<int>> TemplateRemove(Gstr1Caller who, int userId, string? ip, int templateId) => Guard(async () =>
        {
            var (mine, _, problem) = await Scope(who, 0);
            if (mine.Count == 0) return No<int>(problem);
            var other = (await AllTemplates(who.CompanyId)).Uses.FirstOrDefault(u => u.TemplateId == templateId && mine.All(b => b.LedgerId != u.LedgerId));
            if (other != null) return No<int>("This template is used by an account of a branch you cannot open.");
            var (ok, said, id) = await Run("fin.sp_BankTemplate_Remove", In("@CompanyId", who.CompanyId), In("@TemplateId", templateId), In("@UserId", userId));
            if (!ok) return No<int>(said);
            await Audit(who.CompanyId, R.TemplateEntity, id, "D", userId, ip);
            return ApiResponse<int>.Ok(id);
        });
    }
}
