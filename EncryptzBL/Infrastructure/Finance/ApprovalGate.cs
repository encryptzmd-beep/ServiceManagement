using System.Data;
using System.Text.Json;
using System.Transactions;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using IsolationLevel = System.Transactions.IsolationLevel;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>What a save tells the gate: whose, where, which voucher, and the request it corrects.</summary>
    public sealed record GateCall(int CompanyId, int LocationId, int UserId, string? Ip, int Type, int VoucherId, int RequestId, long? RequestVersion, int? BatchId, string Body);

    /// <summary>The voucher of a trial save, for the list.</summary>
    public sealed record GateVoucher(decimal Amount, DateTime Date, int? PartyLedgerId, string? PartyName, string? PartyRefNo, string? Narration, object View);

    /// <summary>
    /// Between the save of a Payment, Journal or Purchase and the books (ProjectDB 137). When a rule may ask for approval, the voucher is saved
    /// in a transaction as always, so that every check of the save is made while the person is at the screen. If its amount needs approval the
    /// transaction is taken back and the voucher waits in fin.ApprovalRequest; otherwise it is kept. With Approvals off nothing is different.
    /// </summary>
    public sealed class ApprovalGate : BaseRepository
    {
        public ApprovalGate(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        /// <summary>One transaction over the connections of a request, which open one after the other.</summary>
        public static TransactionScope Scope() => new(TransactionScopeOption.Required,
            new TransactionOptions { IsolationLevel = IsolationLevel.ReadCommitted, Timeout = TimeSpan.FromSeconds(60) }, TransactionScopeAsyncFlowOption.Enabled);

        /// <summary>A save procedure that refuses takes its transaction back, and with it the one around it: SQL Server then adds error 266
        /// after the answer. The answer is what counts.</summary>
        public static string Call(string procedure, IEnumerable<SqlParameter> p) =>
            $"BEGIN TRY EXEC {procedure} {string.Join(", ", p.Select(x => $"{x.ParameterName} = {x.ParameterName}"))}; END TRY BEGIN CATCH IF ERROR_NUMBER() <> 266 THROW; END CATCH";

        /// <summary>Is a transaction of the gate or of an approval open?</summary>
        public static bool InScope => Transaction.Current != null;

        /// <param name="save">The save as it is without approvals.</param>
        /// <param name="idOf">The saved voucher in its answer.</param>
        /// <param name="read">The voucher just saved, inside the transaction.</param>
        /// <param name="held">The answer when it waits: request number and text.</param>
        public async Task<ApiResponse<T>> Run<T>(GateCall c, Func<Task<ApiResponse<T>>> save, Func<T, int> idOf, Func<int, Task<GateVoucher?>> read, Func<int, T> held) where T : class
        {
            // an approval posts through here too: it is decided already
            if (InScope || !ApprovalRules.IsHeld(c.Type)) return await save();
            DataSet ds;
            try
            {
                ds = await GetDataSetAsync("fin.sp_Approval_Rule", new[]
                {
                    In("@CompanyId", c.CompanyId), In("@LocationId", c.LocationId), In("@VoucherTypeId", c.Type), In("@VoucherId", c.VoucherId),
                });
            }
            catch (SqlException ex) when (ex.Number == 2812) { return await save(); }      // a database without the script has no approvals of these types
            var open = ds.Tables[2].ToList<ApprovalOpenRow>().FirstOrDefault();
            if (open?.RequestId is > 0 && open.RequestId != c.RequestId)
                return ApiResponse<T>.Fail($"A change of {open.VoucherNo} by {open.MadeByName ?? "someone else"} is {(open.Status == ApprovalRules.SentBack ? "sent back" : "waiting for approval")} already. Finish that one first (Finance › Audit › Approvals).");
            var on = Convert.ToBoolean(ds.Tables[0].Rows[0]["Enabled"]);
            var rules = on ? ds.Tables[1].ToList<ApprovalRuleRow>() : new();
            if (rules.Count == 0 && c.RequestId == 0) return await save();

            GateVoucher v;
            ApprovalRuleRow? rule;
            string? snapshot;
            ApiResponse<T> saved;
            using (var scope = Scope())
            {
                saved = await save();
                if (!saved.Success || saved.Data == null) return saved;
                var id = idOf(saved.Data);
                if (await read(id) is not { } got) return ApiResponse<T>.Fail("Could not save. Please try again");
                v = got;
                // a smaller amount on a big voucher is looked at too
                rule = ApprovalRules.RuleFor(rules, Math.Max(v.Amount, c.VoucherId > 0 ? open?.Amount ?? 0 : 0));
                if (rule == null && c.RequestId == 0) { scope.Complete(); return saved; }
                snapshot = await Snapshot(c.CompanyId, id);
            }   // not completed: the books are as they were

            var old = c.VoucherId > 0 ? await Snapshot(c.CompanyId, c.VoucherId) : null;
            DataTable dt;
            try
            {
                dt = await GetDataTableAsync("fin.sp_Approval_Hold", new[]
                {
                    In("@CompanyId", c.CompanyId), In("@LocationId", c.LocationId), In("@RequestId", c.RequestId), In("@Version", c.RequestVersion), In("@VoucherTypeId", c.Type),
                    In("@VoucherId", c.VoucherId > 0 ? c.VoucherId : null), In("@VoucherDate", v.Date), In("@Amount", v.Amount), In("@OldAmount", c.VoucherId > 0 ? open?.Amount : null),
                    In("@PartyLedgerId", v.PartyLedgerId), In("@PartyName", v.PartyName), In("@PartyRefNo", v.PartyRefNo), In("@Narration", v.Narration), In("@Body", c.Body),
                    In("@ViewJson", JsonSerializer.Serialize(v.View, v.View.GetType(), ApprovalRules.Json)), In("@Snapshot", c.VoucherId > 0 ? snapshot : ApprovalRules.WithoutNumber(snapshot)), In("@OldSnapshot", old),
                    In("@BatchId", c.BatchId), In("@ApproverRoleId", rule?.ApproverRoleId), In("@UserId", c.UserId), In("@Ip", c.Ip),
                });
            }
            catch (SqlException ex) when (ex.Number is 2601 or 2627) { return ApiResponse<T>.Fail("A change of this voucher is waiting for approval already."); }
            var r = dt.Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<T>.Fail(r["Message"]?.ToString() ?? "Could not save. Please try again");
            return ApiResponse<T>.Ok(held(Convert.ToInt32(r["Id"])), ApprovalRules.HeldText(c.Type, rule?.RoleName, c.VoucherId > 0 ? open?.VoucherNo : null));
        }

        /// <summary>The last version of a voucher that has its fields, as the Audit Trail keeps it.</summary>
        private async Task<string?> Snapshot(int companyId, int voucherId)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT TOP (1) Snapshot FROM fin.VoucherAudit WHERE CompanyId = @CompanyId AND VoucherId = @VoucherId AND Action <> 'X' AND Snapshot NOT LIKE N'{\"event\"%' ORDER BY Version DESC, AuditId DESC",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            return dt.Rows.Count == 0 ? null : dt.Rows[0][0]?.ToString();
        }

        /// <summary>What waits for a party already; refNo: only this bill number.</summary>
        public async Task<List<ApprovalWaitingDto>> Waiting(int companyId, int locationId, int type, int partyLedgerId, string? refNo = null, int exceptId = 0)
        {
            try
            {
                return await GetListAsync<ApprovalWaitingDto>("fin.sp_Approval_Waiting", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", type), In("@PartyLedgerId", partyLedgerId), In("@RefNo", refNo), In("@ExceptId", exceptId),
                });
            }
            catch (SqlException ex) when (ex.Number == 2812) { return new(); }
        }

        /// <summary>How many copies of each run wait for approval or were sent back.</summary>
        public async Task<Dictionary<int, int>> WaitingInBatches(int companyId, int locationId)
        {
            try
            {
                var dt = await GetDataTableByQueryAsync(
                    "SELECT BatchId, COUNT(*) AS Waiting FROM fin.ApprovalRequest WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND BatchId IS NOT NULL AND Status IN (1, 2) GROUP BY BatchId",
                    new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
                return dt.Rows.Cast<DataRow>().ToDictionary(r => Convert.ToInt32(r["BatchId"]), r => Convert.ToInt32(r["Waiting"]));
            }
            catch (SqlException ex) when (ex.Number == 208) { return new(); }      // a database without the script
        }

        /// <summary>The waiting copies of a run that is undone.</summary>
        public async Task<int> WithdrawBatch(int companyId, int batchId, string reason, int userId)
        {
            try
            {
                return Convert.ToInt32(await ExecuteScalarAsync("fin.sp_Approval_WithdrawBatch", new[]
                {
                    In("@CompanyId", companyId), In("@BatchId", batchId), In("@Reason", reason.Length > 200 ? reason[..200] : reason), In("@UserId", userId),
                }));
            }
            catch (SqlException ex) when (ex.Number == 2812) { return 0; }
        }
    }
}
