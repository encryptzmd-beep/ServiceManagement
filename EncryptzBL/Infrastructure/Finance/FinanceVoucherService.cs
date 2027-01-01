using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Vouchers (page 9): the shell's data, first used by Journal. Every voucher is of the caller's branch.</summary>
    public interface IFinanceVoucherService
    {
        /// <summary>Which of the numbers are used in their series.</summary>
        Task<HashSet<(int SeriesId, string No)>> Taken(int companyId, IEnumerable<(int SeriesId, string No)> numbers);
        Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, int voucherTypeId, DateTime? date);
        Task<ApiResponse<VoucherPageDto>> List(int companyId, int locationId, VoucherListQueryDto q);
        // type: the voucher type of the page (its menu right was checked); a voucher of another type is refused
        Task<ApiResponse<VoucherDto>> Get(int companyId, int locationId, int type, int voucherId);
        /// <summary>Several vouchers for one print (the Voucher Register), in the order asked; any of another branch or of a type not allowed refuses all.</summary>
        Task<ApiResponse<List<VoucherDto>>> GetMany(int companyId, int locationId, IReadOnlyCollection<int> types, IReadOnlyList<int> voucherIds);
        Task<ApiResponse<VoucherSavedDto>> Save(int companyId, int locationId, int userId, string? ip, int type, VoucherDto dto);
        /// <summary>A new voucher made by a duplicate or recurring run (page 21): saved as Save does, in the batch.</summary>
        Task<ApiResponse<VoucherSavedDto>> SaveInBatch(int companyId, int locationId, int userId, string? ip, VoucherDto dto, int batchId);
        /// <summary>The voucher that takes a bounced cheque back (page 57): saved as Save does; bounceOf is kept with it in the same transaction.</summary>
        Task<ApiResponse<VoucherSavedDto>> SaveBounce(int companyId, int locationId, int userId, string? ip, VoucherDto dto, string bounceOf);
        /// <summary>A voucher of the branch, of any type (the caller checks the right of its type).</summary>
        Task<ApiResponse<VoucherDto>> GetAny(int companyId, int locationId, int voucherId);
        Task<ApiResponse<int>> Cancel(int companyId, int locationId, int userId, string? ip, int type, int voucherId, VoucherCancelDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int type, int voucherId);
        Task<ApiResponse<LedgerBalanceDto>> LedgerBalance(int companyId, int locationId, int ledgerId, int? excludeVoucherId);
        /// <summary>A party's open references at the branch; side D = bills the party owes (settled by a Receipt), C = what the tenant owes the party (settled by a Payment).</summary>
        Task<ApiResponse<PartyOpenBillsDto>> OpenBills(int companyId, int locationId, int ledgerId, string side, int? excludeVoucherId);
    }

    /// <summary>On the company database (ProjectDB/72_Finance_Vouchers.sql, 73_Finance_Contra.sql, 74_Finance_Receipt.sql, 75_Finance_Payment.sql, 84_Finance_Notes_Batches_Recurring.sql). The save writes fin.VoucherAudit itself.</summary>
    public sealed class FinanceVoucherService : BaseRepository, IFinanceVoucherService
    {
        public const string NotOn = "Finance is not switched on. The owner switches it on in Finance Settings › General.";
        public const string NoBranch = "Choose a branch at the top of the screen first.";

        private readonly IFinanceService _finance;
        private readonly ApprovalGate _gate;

        public FinanceVoucherService(DbHelper db, IFinanceService finance) : base(db) { _finance = finance; _gate = new ApprovalGate(db); }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91)
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Save again for the next one."); }
        }

        private async Task<bool> FinanceOn(int companyId)
        {
            var s = await _finance.GetSettings(companyId);
            return s.Success && s.Data!.Values.GetValueOrDefault("Finance.Enabled") == "1";
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Which of the numbers are used in their series (ProjectDB 135).</summary>
        public async Task<HashSet<(int SeriesId, string No)>> Taken(int companyId, IEnumerable<(int SeriesId, string No)> numbers)
        {
            var json = System.Text.Json.JsonSerializer.Serialize(numbers.Select(n => new { seriesId = n.SeriesId, no = n.No }));
            try
            {
                var t = await GetDataTableAsync("fin.sp_Voucher_NumbersTaken", new[] { In("@CompanyId", companyId), In("@Numbers", json) });
                return t.AsEnumerable().Select(r => (Convert.ToInt32(r["SeriesId"]), r["VoucherNo"].ToString()!)).ToHashSet();
            }
            catch (SqlException ex) when (ex.Number == 2812) { return new(); }      // a database without the script: the number is only shown, the save decides
        }

        public Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, int voucherTypeId, DateTime? date) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<VoucherNewDto>.Fail(NoBranch);
            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", voucherTypeId), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>();
            var counters = ds.Tables[1].ToList<SeriesCounterRow>();
            var info = ds.Tables[2].Rows[0];
            DateTime? books = info["BooksStart"] == DBNull.Value ? null : Convert.ToDateTime(info["BooksStart"]);
            DateTime? last = info["LastDate"] == DBNull.Value ? null : Convert.ToDateTime(info["LastDate"]);
            var day = date?.Date ?? VoucherRules.DefaultDate(info["DateDefault"]?.ToString(), last, Today(), books);

            var narrations = (await GetDataTableAsync("fin.sp_Voucher_Narrations", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", voucherTypeId),
            })).AsEnumerable().Select(r => r["Narration"]?.ToString() ?? "").Where(n => n.Length > 0).ToList();

            var next = await VoucherRules.NextNos(series, counters, day, n => Taken(companyId, n));
            return ApiResponse<VoucherNewDto>.Ok(new VoucherNewDto
            {
                VoucherTypeId = voucherTypeId,
                LocationId = locationId,
                VoucherDate = day,
                BooksStart = books,
                Series = series.Select(s => new VoucherSeriesPickDto
                {
                    SeriesId = s.SeriesId, Name = s.Name, Method = s.Method, NextNo = next.GetValueOrDefault(s.SeriesId),
                }).ToList(),
                SeriesId = (series.FirstOrDefault(s => s.IsUserDefault) ?? series.FirstOrDefault(s => s.IsDefault) ?? series.FirstOrDefault())?.SeriesId,
                Narrations = narrations,
            });
        });

        public Task<ApiResponse<VoucherPageDto>> List(int companyId, int locationId, VoucherListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<VoucherPageDto>.Fail(NoBranch);
            var take = Math.Clamp(q.Take, 1, 1000);
            var rows = await GetListAsync<VoucherRowDto>("fin.sp_Voucher_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", q.Type), In("@From", q.From?.Date),
                In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Cancelled", q.Cancelled), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            return ApiResponse<VoucherPageDto>.Ok(new VoucherPageDto { HasMore = rows.Count > take, Rows = rows.Take(take).ToList() });
        });

        private async Task<VoucherDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_Voucher_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var v = ds.Tables[0].ToList<VoucherDto>().FirstOrDefault();
            if (v == null) return null;
            v.Lines = ds.Tables[1].ToList<VoucherLineDto>();
            var allocations = ds.Tables.Count > 2 ? ds.Tables[2].ToList<BillAllocationDto>() : new();
            foreach (var l in v.Lines) l.Allocations = allocations.Where(a => a.LineNum == l.LineNum).ToList();
            return v;
        }

        public const string NotFound = "Voucher not found in this branch.";

        /// <summary>A Debit Note with items is a purchase return (ProjectDB 97), a Credit Note with items a sales return (ProjectDB 100):
        /// each is opened, changed and cancelled on its own page. null = not one.</summary>
        private async Task<string?> ItemNote(int companyId, VoucherDto v)
        {
            if (v.VoucherTypeId != PurchaseReturnTypes.DebitNote && v.VoucherTypeId != SalesReturnTypes.CreditNote) return null;
            var dt = await GetDataTableByQueryAsync("SELECT TOP 1 1 AS X FROM fin.VoucherItem WHERE CompanyId = @CompanyId AND VoucherId = @VoucherId",
                new[] { In("@CompanyId", companyId), In("@VoucherId", v.VoucherId) });
            if (dt.Rows.Count == 0) return null;
            return v.VoucherTypeId == SalesReturnTypes.CreditNote ? SalesReturnElsewhere(v.VoucherNo) : PurchaseReturnElsewhere(v.VoucherNo);
        }

        public static string PurchaseReturnElsewhere(string? no) => $"{no} is a purchase return: open it on Finance › Vouchers › Purchase Return.";
        public static string SalesReturnElsewhere(string? no) => $"{no} is a sales return: open it on Finance › Vouchers › Sales Return.";

        /// <summary>A receipt saved with a sales invoice (ProjectDB 98) is changed and cancelled with the invoice only. null = not one.</summary>
        private async Task<string?> LinkedReceipt(int companyId, VoucherDto v)
        {
            if (v.VoucherTypeId != SalesInvoiceRules.Receipt) return null;
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Voucher_LinkedTo", new[] { In("@CompanyId", companyId), In("@VoucherId", v.VoucherId) });
                return dt.Rows.Count == 0 ? null : SalesInvoiceRules.ReceiptElsewhere(v.VoucherNo, dt.Rows[0]["VoucherNo"]?.ToString());
            }
            catch (SqlException ex) when (ex.Number == 2812) { return null; }   // ProjectDB 98 not run yet: no linked receipts
        }

        public Task<ApiResponse<VoucherDto>> Get(int companyId, int locationId, int type, int voucherId) => Guard(async () =>
        {
            var v = await Read(companyId, voucherId);
            // a voucher of another branch is not shown here: the branch at the top decides; nor one of another type
            if (v == null || v.LocationId != locationId || v.VoucherTypeId != type) return ApiResponse<VoucherDto>.Fail(NotFound);
            if (await ItemNote(companyId, v) is { } elsewhere) return ApiResponse<VoucherDto>.Fail(elsewhere);
            return ApiResponse<VoucherDto>.Ok(v);
        });

        public const int MaxPrint = 200;
        public const string BadPrint = "Choose the vouchers to print again.";
        public const string TooManyPrint = "Print at most 200 vouchers at a time.";

        /// <summary>"12,15,9" → [12, 15, 9] (order kept, no repeats); empty, not numbers or more than 200 → a problem.</summary>
        public static (List<int> ids, string? problem) PrintIds(string? ids)
        {
            var list = new List<int>();
            if (string.IsNullOrWhiteSpace(ids)) return (list, BadPrint);
            foreach (var part in ids.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!int.TryParse(part, out var id) || id <= 0) return (new(), BadPrint);
                if (!list.Contains(id)) list.Add(id);
            }
            if (list.Count == 0) return (list, BadPrint);
            if (list.Count > MaxPrint) return (new(), TooManyPrint);
            return (list, null);
        }

        public Task<ApiResponse<List<VoucherDto>>> GetMany(int companyId, int locationId, IReadOnlyCollection<int> types, IReadOnlyList<int> voucherIds) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<VoucherDto>>.Fail(NoBranch);
            if (voucherIds == null || voucherIds.Count == 0) return ApiResponse<List<VoucherDto>>.Fail(BadPrint);
            if (voucherIds.Count > MaxPrint) return ApiResponse<List<VoucherDto>>.Fail(TooManyPrint);
            var list = new List<VoucherDto>();
            foreach (var id in voucherIds)
            {
                var v = await Read(companyId, id);
                if (v == null || v.LocationId != locationId || !types.Contains(v.VoucherTypeId)) return ApiResponse<List<VoucherDto>>.Fail(NotFound);
                list.Add(v);
            }
            return ApiResponse<List<VoucherDto>>.Ok(list);
        });

        public Task<ApiResponse<VoucherDto>> GetAny(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var v = await Read(companyId, voucherId);
            if (v == null || v.LocationId != locationId) return ApiResponse<VoucherDto>.Fail(NotFound);
            return ApiResponse<VoucherDto>.Ok(v);
        });

        public Task<ApiResponse<VoucherSavedDto>> Save(int companyId, int locationId, int userId, string? ip, int type, VoucherDto dto)
            => SaveGated(companyId, locationId, userId, ip, type, dto, null);

        /// <summary>A Payment or Journal above the amount of a rule waits for approval instead (ProjectDB 137).</summary>
        private Task<ApiResponse<VoucherSavedDto>> SaveGated(int companyId, int locationId, int userId, string? ip, int type, VoucherDto dto, int? batchId) => Guard(() =>
        {
            if (dto == null || ApprovalGate.InScope) return SaveCore(companyId, locationId, userId, ip, type, dto!, batchId);
            int request = dto.ApprovalId ?? 0;
            var call = new GateCall(companyId, locationId, userId, ip, type, dto.VoucherId, request, dto.ApprovalVersion, batchId, JsonSerializer.Serialize(dto, ApprovalRules.Json));
            return _gate.Run(call, () => SaveCore(companyId, locationId, userId, ip, type, dto, batchId), s => s.VoucherId, async id =>
            {
                if (await Read(companyId, id) is not { } v) return null;
                // a payment: whom it is paid to; a journal: its first line
                var of = type == VoucherRules.Payment ? v.Lines.Skip(1).ToList() : v.Lines;
                var first = of.FirstOrDefault();
                return new GateVoucher(v.Amount, v.VoucherDate!.Value.Date, first?.LedgerId, first?.LedgerName + (of.Count > 1 ? $" + {of.Count - 1} more" : ""), null, v.Narration, ApprovalRules.View(v, dto));
            }, id => new VoucherSavedDto { VoucherId = dto.VoucherId, ApprovalId = id });
        });

        public Task<ApiResponse<VoucherSavedDto>> SaveInBatch(int companyId, int locationId, int userId, string? ip, VoucherDto dto, int batchId)
        {
            if (dto != null) dto.VoucherId = 0;
            return SaveGated(companyId, locationId, userId, ip, dto?.VoucherTypeId ?? 0, dto!, batchId);
        }

        public Task<ApiResponse<VoucherSavedDto>> SaveBounce(int companyId, int locationId, int userId, string? ip, VoucherDto dto, string bounceOf)
            => SaveCore(companyId, locationId, userId, ip, dto.VoucherTypeId, dto, null, bounceOf);

        private Task<ApiResponse<VoucherSavedDto>> SaveCore(int companyId, int locationId, int userId, string? ip, int type, VoucherDto dto, int? batchId, string? bounceOf = null) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<VoucherSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<VoucherSavedDto>.Fail(NoBranch);
            if (!await FinanceOn(companyId)) return ApiResponse<VoucherSavedDto>.Fail(NotOn);
            if (dto.VoucherTypeId != type || !VoucherRules.IsOpen(type)) return ApiResponse<VoucherSavedDto>.Fail("This voucher type cannot be saved here.");
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId);
                if (old == null || old.VoucherTypeId != type) return ApiResponse<VoucherSavedDto>.Fail(NotFound);
                if (await ItemNote(companyId, old) is { } elsewhere) return ApiResponse<VoucherSavedDto>.Fail(elsewhere);
                if (await LinkedReceipt(companyId, old) is { } linked) return ApiResponse<VoucherSavedDto>.Fail(linked);
            }
            if (VoucherRules.Prepare(dto) is { } problem) return ApiResponse<VoucherSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            // the number's look comes from the series (a change keeps its number; the save ignores these then)
            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", dto.VoucherTypeId), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(s => s.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<VoucherSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var values = new List<SqlParameter>
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@VoucherTypeId", dto.VoucherTypeId), In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period),
                In("@Template", template), In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference),
                In("@Narration", dto.Narration), In("@Lines", VoucherRules.LinesJson(dto.Lines)), In("@UserId", userId), In("@Ip", ip),
                In("@NoteReason", dto.NoteReason), In("@BatchId", batchId),
            };
            if (bounceOf != null) values.Add(In("@BounceOf", bounceOf));      // only then: a database before ProjectDB 132 does not know it
            var dt = ApprovalGate.InScope ? await GetDataTableByQueryAsync(ApprovalGate.Call("fin.sp_Voucher_Save", values), values.ToArray())
                                          : await GetDataTableAsync("fin.sp_Voucher_Save", values.ToArray());
            if (dt.Rows.Count == 0) return ApiResponse<VoucherSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<VoucherSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<VoucherSavedDto>.Ok(new VoucherSavedDto { VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString() },
                r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<int>> Cancel(int companyId, int locationId, int userId, string? ip, int type, int voucherId, VoucherCancelDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(NoBranch);
            var v = await Read(companyId, voucherId);
            if (v == null || v.LocationId != locationId || v.VoucherTypeId != type) return ApiResponse<int>.Fail(NotFound);
            if (await ItemNote(companyId, v) is { } elsewhere) return ApiResponse<int>.Fail(elsewhere);
            if (await LinkedReceipt(companyId, v) is { } linked) return ApiResponse<int>.Fail(linked);
            var reason = dto?.Reason?.Trim();
            if (string.IsNullOrEmpty(reason)) return ApiResponse<int>.Fail("Type why the voucher is cancelled.");
            if (reason.Length > 200) return ApiResponse<int>.Fail("The reason is at most 200 characters.");
            var dt = await GetDataTableAsync("fin.sp_Voucher_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", reason), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not cancel. Please try again");
            var r = dt.Rows[0];
            return Convert.ToInt32(r["Success"]) == 1 ? ApiResponse<int>.Ok(voucherId, r["Message"]?.ToString() ?? "") : ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int type, int voucherId) => Guard(async () =>
        {
            var v = await Read(companyId, voucherId);
            if (v == null || v.LocationId != locationId || v.VoucherTypeId != type) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });

        public Task<ApiResponse<LedgerBalanceDto>> LedgerBalance(int companyId, int locationId, int ledgerId, int? excludeVoucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<LedgerBalanceDto>.Fail(NoBranch);
            var b = (await GetListAsync<LedgerBalanceDto>("fin.sp_Ledger_Balance", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@LedgerId", ledgerId), In("@ExcludeVoucherId", excludeVoucherId),
            })).FirstOrDefault();
            return b == null ? ApiResponse<LedgerBalanceDto>.Fail("Ledger not found.") : ApiResponse<LedgerBalanceDto>.Ok(b);
        });

        public Task<ApiResponse<PartyOpenBillsDto>> OpenBills(int companyId, int locationId, int ledgerId, string side, int? excludeVoucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PartyOpenBillsDto>.Fail(NoBranch);
            side = side == "C" ? "C" : "D";
            var ds = await GetDataSetAsync("fin.sp_Party_OpenBills", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@LedgerId", ledgerId), In("@Side", side),
                In("@ExcludeVoucherId", excludeVoucherId is > 0 ? excludeVoucherId : null),
            });
            var p = ds.Tables[0].ToList<PartyOpenBillsDto>().FirstOrDefault();
            if (p == null) return ApiResponse<PartyOpenBillsDto>.Fail("Ledger not found.");
            p.Bills = ds.Tables[1].ToList<OpenBillDto>();
            var today = Today();
            p.Overdue = p.Bills.Where(b => b.RefKind != VoucherRules.Advance && b.DueDate.HasValue && b.DueDate.Value.Date < today).Sum(b => b.Pending);
            return ApiResponse<PartyOpenBillsDto>.Ok(p);
        });
    }
}
