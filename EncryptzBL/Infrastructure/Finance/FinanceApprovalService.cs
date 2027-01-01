using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.ApprovalRules;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>The caller: the branches they may open, and whether they are the tenant admin.</summary>
    public sealed record ApprovalCaller(int CompanyId, int LocationId, int MainUserId, bool EveryBranch, int UserId, bool IsOwner, string? Ip);

    public interface IFinanceApprovalService
    {
        Task<ApiResponse<ApprovalPageDto>> List(ApprovalCaller who, ApprovalQueryDto q);
        Task<ApiResponse<int>> Count(ApprovalCaller who);
        /// <summary>kind: R a voucher outside the books, O a purchase order.</summary>
        Task<ApiResponse<ApprovalDetailDto>> Get(ApprovalCaller who, string kind, int id);
        Task<ApiResponse<int>> Approve(ApprovalCaller who, string kind, int id, ApprovalActionDto dto);
        Task<ApiResponse<int>> SendBack(ApprovalCaller who, string kind, int id, ApprovalActionDto dto);
        Task<ApiResponse<int>> Withdraw(ApprovalCaller who, int id, ApprovalActionDto dto);
        /// <summary>What waits for a party at the branch already (the Payment page warns).</summary>
        Task<ApiResponse<List<ApprovalWaitingDto>>> Waiting(ApprovalCaller who, int type, int partyLedgerId, int exceptId);
    }

    /// <summary>Finance › Audit › Approvals (page 59) on the tenant database (ProjectDB/137_Finance_Approvals.sql).</summary>
    public sealed class FinanceApprovalService : BaseRepository, IFinanceApprovalService
    {
        public const string NotFound = "Not found in a branch you may open.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinancePurchaseService _purchases;
        private readonly IFinanceOrderService _orders;
        private readonly ApprovalGate _gate;

        public FinanceApprovalService(DbHelper db, IFinanceVoucherService vouchers, IFinancePurchaseService purchases, IFinanceOrderService orders) : base(db)
        {
            _vouchers = vouchers;
            _purchases = purchases;
            _orders = orders;
            _gate = new ApprovalGate(db);
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static SqlParameter[] Who(ApprovalCaller w, params SqlParameter[] more) => new[]
        {
            In("@CompanyId", w.CompanyId), In("@MainUserId", w.MainUserId), In("@IsAdmin", w.EveryBranch), In("@UserId", w.UserId), In("@IsOwner", w.IsOwner),
        }.Concat(more).ToArray();

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        public Task<ApiResponse<ApprovalPageDto>> List(ApprovalCaller who, ApprovalQueryDto q) => Guard(async () =>
        {
            q ??= new ApprovalQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var search = q.Search?.Trim();
            var ds = await GetDataSetAsync("fin.sp_Approval_List", Who(who, In("@State", q.State is >= 0 and <= 3 ? q.State : R.Waiting), In("@VoucherTypeId", q.Type is > 0 and < short.MaxValue ? q.Type : null),
                In("@LocationId", q.Branch is > 0 ? q.Branch : null), In("@MadeBy", q.MadeBy is > 0 ? q.MadeBy : null), In("@Search", search?.Length > 100 ? search[..100] : search),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", take)));
            static List<VoucherTrailChoiceDto> Choices(DataTable t) => t.Rows.Cast<DataRow>().Select(r => new VoucherTrailChoiceDto { Id = Convert.ToInt32(r[0]), Name = Convert.ToString(r[1]) ?? "" }).ToList();
            var rows = ds.Tables[1].ToList<ApprovalRowDto>();
            return ApiResponse<ApprovalPageDto>.Ok(new ApprovalPageDto
            {
                LocationId = who.LocationId, Counts = ds.Tables[0].ToList<ApprovalCountsDto>().First(), HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
                Branches = Choices(ds.Tables[2]), People = Choices(ds.Tables[3]),
            });
        });

        public Task<ApiResponse<int>> Count(ApprovalCaller who) => Guard(async () =>
            ApiResponse<int>.Ok(Convert.ToInt32(await ExecuteScalarAsync("fin.sp_Approval_Count", Who(who)))));

        private async Task<ApprovalDbRow?> Read(ApprovalCaller who, string kind, int id) =>
            kind is not (R.Request or R.Order) ? null : (await GetListAsync<ApprovalDbRow>("fin.sp_Approval_Get", Who(who, In("@Kind", kind), In("@Id", id)))).FirstOrDefault();

        public Task<ApiResponse<ApprovalDetailDto>> Get(ApprovalCaller who, string kind, int id) => Guard(async () =>
        {
            if (await Read(who, kind, id) is not { } a) return ApiResponse<ApprovalDetailDto>.Fail(NotFound);
            var d = new ApprovalDetailDto();
            var payment = a.VoucherTypeId == VoucherRules.Payment ? JsonSerializer.Deserialize<VoucherDto>(a.ViewJson!, R.Json) : null;
            var paid = payment?.Lines.Skip(1).ToList() ?? new();
            if (payment != null && !a.IsChange)
            {
                // what is pending of each bill today, not when it was entered
                foreach (var l in paid.Where(l => l.Allocations.Count > 0))
                {
                    var open = a.State is (R.Waiting or R.SentBack) ? (await _vouchers.OpenBills(who.CompanyId, a.LocationId, l.LedgerId, "C", null)).Data?.Bills ?? new() : new();
                    foreach (var x in l.Allocations)
                    {
                        var bill = x.AllocType != 1 ? null : open.FirstOrDefault(b => x.OpeningBillId is > 0 ? b.OpeningBillId == x.OpeningBillId : b.AllocationId == x.AgainstAllocationId);
                        d.Bills.Add(new ApprovalBillDto
                        {
                            RefNo = x.AllocType switch { 3 => string.IsNullOrEmpty(x.RefNo) ? "Advance" : x.RefNo, 4 => "On account", _ => x.RefNo }, BillDate = x.BillDate ?? x.RefDate,
                            Pending = x.AllocType == 1 && a.State is (R.Waiting or R.SentBack) ? bill?.Pending ?? 0 : null, Paid = x.Amount,
                        });
                    }
                }
            }
            d.Fields = R.Fields(a.OldSnapshot, a.Snapshot, a.VoucherTypeId, d.Bills.Count > 0);
            if (a.State is (R.Waiting or R.SentBack) && a.PartyLedgerId is > 0 && (paid.Count == 1 || a.VoucherTypeId == PurchaseRules.Purchase))
                d.PartyBalance = (await _vouchers.LedgerBalance(who.CompanyId, a.LocationId, a.PartyLedgerId.Value, null)).Data?.Balance;
            if (kind == R.Request && a.ViewJson != null)
            {
                // a correction is made on the voucher as the books have it now
                if (payment != null) { payment.Version = a.NowVersion ?? payment.Version; d.Voucher = JsonSerializer.SerializeToElement(payment, R.Json); }
                else if (a.VoucherTypeId == PurchaseRules.Purchase)
                {
                    var p = JsonSerializer.Deserialize<PurchaseDto>(a.ViewJson, R.Json)!;
                    p.Version = a.NowVersion ?? p.Version;
                    d.Voucher = JsonSerializer.SerializeToElement(p, R.Json);
                }
                else
                {
                    var v = JsonSerializer.Deserialize<VoucherDto>(a.ViewJson, R.Json)!;
                    v.Version = a.NowVersion ?? v.Version;
                    d.Voucher = JsonSerializer.SerializeToElement(v, R.Json);
                }
            }
            // only the row goes out: not the texts kept with it
            d.Row = JsonSerializer.Deserialize<ApprovalRowDto>(JsonSerializer.Serialize<ApprovalRowDto>(a, R.Json), R.Json)!;
            return ApiResponse<ApprovalDetailDto>.Ok(d);
        });

        private async Task<(bool Ok, string Message)> Decide(ApprovalCaller who, int id, long version, char action, string? reason)
        {
            var r = (await GetDataTableAsync("fin.sp_Approval_Decide", Who(who, In("@RequestId", id), In("@Version", version), In("@Action", action.ToString()), In("@Reason", reason?.Trim())))).Rows[0];
            return (Convert.ToBoolean(r["Success"]), r["Message"]?.ToString() ?? "");
        }

        public Task<ApiResponse<int>> Approve(ApprovalCaller who, string kind, int id, ApprovalActionDto dto) => Guard(async () =>
        {
            if (await Read(who, kind, id) is not { } a) return ApiResponse<int>.Fail(NotFound);
            var version = dto?.Version ?? 0;
            if (kind == R.Order)
                return a.State != R.Waiting ? ApiResponse<int>.Fail($"{a.VoucherNo} is not waiting for approval any more. Reload to see the latest.")
                    : await _orders.Approve(who.CompanyId, a.LocationId, who.UserId, who.IsOwner, who.Ip, id, true, new OrderActionDto { Version = version });

            // decided and posted in one transaction: when the books refuse the voucher, it keeps waiting
            using var scope = ApprovalGate.Scope();
            var (ok, message) = await Decide(who, id, version, 'A', null);
            if (!ok) return ApiResponse<int>.Fail(message);
            int voucherId; string? no; List<string> warnings = new();
            if (a.VoucherTypeId == PurchaseRules.Purchase)
            {
                var p = JsonSerializer.Deserialize<PurchaseDto>(a.Body!, R.Json)!;
                var s = await _purchases.Save(who.CompanyId, a.LocationId, a.MadeBy, a.Ip, p);
                if (!s.Success) return Refused(s.Message);
                (voucherId, no, warnings) = (s.Data!.VoucherId, s.Data.VoucherNo, s.Data.Warnings);
            }
            else
            {
                var v = JsonSerializer.Deserialize<VoucherDto>(a.Body!, R.Json)!;
                var s = a.BatchId is > 0 ? await _vouchers.SaveInBatch(who.CompanyId, a.LocationId, a.MadeBy, a.Ip, v, a.BatchId.Value)
                                         : await _vouchers.Save(who.CompanyId, a.LocationId, a.MadeBy, a.Ip, a.VoucherTypeId, v);
                if (!s.Success) return Refused(s.Message);
                (voucherId, no) = (s.Data!.VoucherId, s.Data.VoucherNo);
            }
            await ExecuteAsync("fin.sp_Approval_Posted", new[]
            {
                In("@CompanyId", who.CompanyId), In("@RequestId", id), In("@VoucherId", voucherId), In("@UserId", who.UserId), In("@Ip", who.Ip),
            });
            scope.Complete();
            return ApiResponse<int>.Ok(voucherId, string.Join(" ", new[] { $"{no} approved and {(a.IsChange ? "changed in" : "entered in")} the books." }.Concat(warnings)));
        });

        private static ApiResponse<int> Refused(string? why) => ApiResponse<int>.Fail($"Not approved: {why} It is still waiting; send it back to have it corrected.");

        public Task<ApiResponse<int>> SendBack(ApprovalCaller who, string kind, int id, ApprovalActionDto dto) => Guard(async () =>
        {
            if (R.Reason(dto?.Reason) is { } bad) return ApiResponse<int>.Fail(bad);
            if (await Read(who, kind, id) is not { } a) return ApiResponse<int>.Fail(NotFound);
            if (kind == R.Order)
                return a.State != R.Waiting ? ApiResponse<int>.Fail($"{a.VoucherNo} is not waiting for approval any more. Reload to see the latest.")
                    : await _orders.Approve(who.CompanyId, a.LocationId, who.UserId, who.IsOwner, who.Ip, id, false, new OrderActionDto { Version = dto!.Version, Reason = dto.Reason });
            var (ok, message) = await Decide(who, id, dto!.Version, 'B', dto.Reason);
            return ok ? ApiResponse<int>.Ok(id, $"Sent back to {a.MadeByName}.") : ApiResponse<int>.Fail(message);
        });

        public Task<ApiResponse<int>> Withdraw(ApprovalCaller who, int id, ApprovalActionDto dto) => Guard(async () =>
        {
            var (ok, message) = await Decide(who, id, dto?.Version ?? 0, 'W', null);
            return ok ? ApiResponse<int>.Ok(id, message) : ApiResponse<int>.Fail(message);
        });

        public Task<ApiResponse<List<ApprovalWaitingDto>>> Waiting(ApprovalCaller who, int type, int partyLedgerId, int exceptId) => Guard(async () =>
            ApiResponse<List<ApprovalWaitingDto>>.Ok(who.LocationId <= 0 || partyLedgerId <= 0 || !R.IsHeld(type) ? new()
                : await _gate.Waiting(who.CompanyId, who.LocationId, type, partyLedgerId, null, exceptId)));
    }
}
