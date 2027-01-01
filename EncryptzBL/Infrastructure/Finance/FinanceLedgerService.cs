using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters: account groups and ledgers (page 2).</summary>
    public interface IFinanceLedgerService
    {
        Task<ApiResponse<List<AccountGroupDto>>> GetGroups(int companyId, int userId);
        Task<ApiResponse<int>> SaveGroup(int companyId, int userId, string? ip, AccountGroupDto dto);
        Task<ApiResponse<LedgerPageDto>> ListLedgers(int companyId, int userId, LedgerQueryDto query);
        Task<ApiResponse<LedgerDto>> GetLedger(int companyId, int ledgerId);
        /// <summary>The balance left, in words, asked before it is deactivated; empty when none.</summary>
        Task<ApiResponse<string>> InUse(int companyId, int id);
        Task<ApiResponse<int>> SaveLedger(int companyId, int userId, string? ip, LedgerDto dto);

        // customer ledgers (F1.7, script 66)
        Task<ApiResponse<CustomerLedgerSummaryDto>> GetCustomerLedgerSummary(int companyId);
        Task<ApiResponse<int>> SyncCustomerLedgers(int companyId, int userId);
        Task<ApiResponse<CustomerLedgerResultDto>> CreateCustomerLedger(int companyId, int userId, int customerId, string? name);
        Task<ApiResponse<CustomerFinanceDto>> GetCustomerFinance(int companyId, int customerId);
    }

    /// <summary>On the company database (ProjectDB/63_Finance_Ledgers.sql). Every save writes fin.MasterAudit.</summary>
    public sealed class FinanceLedgerService : BaseRepository, IFinanceLedgerService
    {
        private readonly IFinanceCustomFieldService _custom;

        public FinanceLedgerService(DbHelper db, IFinanceCustomFieldService custom) : base(db) { _custom = custom; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91)
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That name is already used. Choose another."); }
        }

        private static (bool Ok, string Message, int Id) Answer(DataTable dt)
        {
            if (dt.Rows.Count == 0) return (false, "Could not save. Please try again", 0);
            var r = dt.Rows[0];
            return (Convert.ToInt32(r["Success"]) == 1, r["Message"]?.ToString() ?? "", r["Id"] == DBNull.Value ? 0 : Convert.ToInt32(r["Id"]));
        }

        private Task Audit(int companyId, string entity, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", entity), In("@EntityId", id), In("@Action", action.ToString()),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });

        /// <summary>The 28 groups and the system ledgers; one cheap read when they are there.</summary>
        private Task EnsureDefaults(int companyId, int userId)
            => ExecuteAsync("fin.sp_EnsureLedgerDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });

        // ── groups ───────────────────────────────────────────────────────────

        public Task<ApiResponse<List<AccountGroupDto>>> GetGroups(int companyId, int userId) => Guard(async () =>
        {
            await EnsureDefaults(companyId, userId);
            return ApiResponse<List<AccountGroupDto>>.Ok(await GetListAsync<AccountGroupDto>("fin.sp_Group_List", new[] { In("@CompanyId", companyId) }));
        });

        public Task<ApiResponse<int>> SaveGroup(int companyId, int userId, string? ip, AccountGroupDto dto) => Guard(async () =>
        {
            var name = (dto?.Name ?? "").Trim();
            if (name.Length == 0) return ApiResponse<int>.Fail("Enter the group name.");
            if (name.Length > 100) return ApiResponse<int>.Fail("The name is at most 100 characters.");
            if (dto!.ParentGroupId is not > 0) return ApiResponse<int>.Fail("Choose the group it comes under.");

            var groups = await GetListAsync<AccountGroupDto>("fin.sp_Group_List", new[] { In("@CompanyId", companyId) });
            var old = groups.FirstOrDefault(g => g.GroupId == dto.GroupId);
            if (dto.GroupId > 0 && old == null) return ApiResponse<int>.Fail("Group not found.");

            var a = Answer(await GetDataTableAsync("fin.sp_Group_Save", new[]
            {
                In("@CompanyId", companyId), In("@GroupId", dto.GroupId), In("@ParentGroupId", dto.ParentGroupId),
                In("@Name", name), In("@IsActive", dto.IsActive), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            await Audit(companyId, "Group", a.Id, old == null ? 'C' : dto.IsActive ? 'U' : 'D', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Name", old?.Name, name), ("Under", old?.ParentGroupId, dto.ParentGroupId), ("Active", old?.IsActive, dto.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        // ── ledgers ──────────────────────────────────────────────────────────

        private static readonly HashSet<string> Filters = new(StringComparer.Ordinal) { "party", "bank", "tax", "income", "expense" };

        public Task<ApiResponse<LedgerPageDto>> ListLedgers(int companyId, int userId, LedgerQueryDto q) => Guard(async () =>
        {
            q ??= new LedgerQueryDto();
            if (q.Filter != null && !Filters.Contains(q.Filter)) q.Filter = null;
            var take = Math.Clamp(q.Take, 1, 1000);
            if (q.AfterName == null) await EnsureDefaults(companyId, userId);
            // one more than asked: says whether there is a next page
            var rows = await GetListAsync<LedgerRowDto>("fin.sp_Ledger_List", new[]
            {
                In("@CompanyId", companyId), In("@Search", q.Search?.Trim()), In("@GroupId", q.GroupId), In("@Filter", q.Filter),
                In("@Inactive", q.Inactive), In("@AfterName", q.AfterName), In("@Take", take + 1),
            });
            var page = new LedgerPageDto { HasMore = rows.Count > take, Rows = rows.Take(take).ToList() };
            return ApiResponse<LedgerPageDto>.Ok(page);
        });

        public Task<ApiResponse<string>> InUse(int companyId, int id) => Guard(async () => ApiResponse<string>.Ok(InUseRules.Text(InUseRules.Ledger,
            await GetListAsync<InUseRow>("fin.sp_Master_InUse", new[] { In("@CompanyId", companyId), In("@Kind", InUseRules.Ledger), In("@Id", id) }))));

        public Task<ApiResponse<LedgerDto>> GetLedger(int companyId, int ledgerId) => Guard(async () =>
        {
            var l = await Read(companyId, ledgerId);
            return l == null ? ApiResponse<LedgerDto>.Fail("Ledger not found.") : ApiResponse<LedgerDto>.Ok(l);
        });

        private async Task<LedgerDto?> Read(int companyId, int ledgerId)
        {
            var ds = await GetDataSetAsync("fin.sp_Ledger_Get", new[] { In("@CompanyId", companyId), In("@LedgerId", ledgerId) });
            var l = ds.Tables[0].ToList<LedgerDto>().FirstOrDefault();
            if (l == null) return null;
            l.GSTIN = l.GSTIN?.Trim(); l.PAN = l.PAN?.Trim(); l.Ifsc = l.Ifsc?.Trim(); l.StateCode = l.StateCode?.Trim();
            l.Openings = ds.Tables[1].ToList<LedgerOpeningDto>();
            l.Addresses = ds.Tables[2].ToList<PartyAddressDto>();
            // a bill-wise party or a split ledger: its openings are the sum of its bills / split rows (Opening Balances)
            foreach (var o in l.Openings) o.IsComputed = LedgerRules.OpeningIsComputed(l);
            foreach (var a in l.Addresses) { a.GSTIN = a.GSTIN?.Trim(); a.StateCode = a.StateCode?.Trim(); }
            l.CustomValues = await _custom.Values(companyId, ledgerId);
            await ReadPriceList(companyId, l);
            await ReadGst(companyId, l);
            await ReadActivity(companyId, l);
            return l;
        }

        /// <summary>The balance per branch with the vouchers, and the last vouchers (script 72); left empty while 72 has not run.</summary>
        private async Task ReadActivity(int companyId, LedgerDto l)
        {
            try
            {
                var ds = await GetDataSetAsync("fin.sp_Ledger_Activity", new[] { In("@CompanyId", companyId), In("@LedgerId", l.LedgerId) });
                l.Balances = ds.Tables[0].ToList<LedgerBranchBalanceDto>();
                l.LastVouchers = ds.Tables[1].ToList<LedgerVoucherRowDto>();
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }
        }

        /// <summary>The price list of a party (script 87); left empty while 87 has not run.</summary>
        private async Task ReadPriceList(int companyId, LedgerDto l)
        {
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Ledger_PriceListGet", new[] { In("@CompanyId", companyId), In("@LedgerId", l.LedgerId) });
                if (dt.Rows.Count == 0) return;
                l.PriceListId = dt.Rows[0]["PriceListId"] is DBNull ? null : Convert.ToInt32(dt.Rows[0]["PriceListId"]);
                l.PriceListName = dt.Rows[0]["PriceListName"] as string;
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }
        }

        /// <summary>The GST overrides of a party (script 92): supply type, GST TDS, country; left empty while 92 has not run.</summary>
        private async Task ReadGst(int companyId, LedgerDto l)
        {
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Ledger_GstGet", new[] { In("@CompanyId", companyId), In("@LedgerId", l.LedgerId) });
                if (dt.Rows.Count == 0) return;
                l.GstSupplyType = dt.Rows[0]["GstSupplyType"] is DBNull ? null : Convert.ToInt32(dt.Rows[0]["GstSupplyType"]);
                l.GstTds = dt.Rows[0]["GstTds"] is not DBNull && Convert.ToBoolean(dt.Rows[0]["GstTds"]);
                l.Country = dt.Rows[0]["Country"] as string;
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208 || ex.Number == 207) { }
        }

        /// <summary>The active price lists of the tenant (script 87); none while 87 has not run.</summary>
        private async Task<List<PriceListDto>> PriceLists(int companyId)
        {
            try { return await GetListAsync<PriceListDto>("fin.sp_PriceList_List", new[] { In("@CompanyId", companyId) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return new(); }
        }

        /// <summary>Bills and split rows of the ledger (script 64); none while 64 has not run.</summary>
        private async Task<(int Bills, int Splits)> DetailCount(int companyId, int ledgerId)
        {
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Opening_DetailCount", new[] { In("@CompanyId", companyId), In("@LedgerId", ledgerId) });
                return dt.Rows.Count == 0 ? (0, 0) : (Convert.ToInt32(dt.Rows[0]["Bills"]), Convert.ToInt32(dt.Rows[0]["Splits"]));
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return (0, 0); }
        }

        public Task<ApiResponse<int>> SaveLedger(int companyId, int userId, string? ip, LedgerDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            var groups = await GetListAsync<AccountGroupDto>("fin.sp_Group_List", new[] { In("@CompanyId", companyId) });
            var group = groups.FirstOrDefault(g => g.GroupId == dto.GroupId && g.IsActive);
            if (group == null) return ApiResponse<int>.Fail("Choose the group.");

            LedgerDto? old = null;
            if (dto.LedgerId > 0)
            {
                old = await Read(companyId, dto.LedgerId);
                if (old == null) return ApiResponse<int>.Fail("Ledger not found.");
                if (LedgerRules.SystemProblem(old, dto) is { } locked) return ApiResponse<int>.Fail(locked);
            }
            if (old == null) dto.IsActive = true;
            if (LedgerRules.CustomerLinkProblem(old, dto, group.LedgerKind) is { } link) return ApiResponse<int>.Fail(link);
            if (LedgerRules.Prepare(dto, group.LedgerKind) is { } problem) return ApiResponse<int>.Fail(problem);
            if (dto.PriceListId is > 0)
            {
                var list = (await PriceLists(companyId)).FirstOrDefault(p => p.PriceListId == dto.PriceListId);
                if (list == null || (!list.IsActive && list.PriceListId != old?.PriceListId)) return ApiResponse<int>.Fail("Choose an active price list.");
                dto.PriceListName = list.Name;
            }
            else { dto.PriceListId = null; dto.PriceListName = null; }

            // custom fields (script 71): the group's active fields, checked before anything is saved; null = left as they are
            var customFields = dto.CustomValues == null ? new List<CustomFieldDto>() : CustomFieldRules.FieldsFor(dto.GroupId, await _custom.Fields(companyId), groups);
            var customValues = new List<CustomValueDto>();
            if (dto.CustomValues != null && CustomFieldRules.PrepareValues(dto.CustomValues, customFields, out customValues) is { } customProblem)
                return ApiResponse<int>.Fail(customProblem);

            // openings of a bill-wise party or a split ledger are kept as they are: Opening Balances writes them
            if (old != null)
            {
                var (bills, splits) = await DetailCount(companyId, old.LedgerId);
                if (LedgerRules.DetailProblem(old, dto, bills, splits) is { } detail) return ApiResponse<int>.Fail(detail);
                if (LedgerRules.OpeningIsComputed(old) || LedgerRules.OpeningIsComputed(dto)) dto.Openings = old.Openings;
            }
            else if (LedgerRules.OpeningIsComputed(dto)) dto.Openings = new();
            // the books lock (ProjectDB 91): the opening balances stay as they are while the books start in the locked period
            if (BooksLockRules.OpeningsChanged(old?.Openings, dto.Openings)
                && await FinanceBooksLockService.OpeningsProblem(() => GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })) is { } booksLocked)
                return ApiResponse<int>.Fail(booksLocked);

            var openings = JsonSerializer.Serialize(dto.Openings.Where(o => o.Amount > 0)
                .Select(o => new { o.LocationId, o.Amount, o.DrCr }));
            var addresses = JsonSerializer.Serialize(dto.Addresses
                .Select(a => new { a.Label, a.Address, a.Pin, a.StateCode, a.GSTIN, a.IsDefault }));

            var a = Answer(await GetDataTableAsync("fin.sp_Ledger_Save", new[]
            {
                In("@CompanyId", companyId), In("@LedgerId", dto.LedgerId), In("@Version", dto.Version), In("@GroupId", dto.GroupId),
                In("@Name", dto.Name), In("@Alias", dto.Alias), In("@PartyRole", dto.PartyRole), In("@GSTIN", dto.GSTIN),
                In("@GstRegType", dto.GstRegType), In("@StateCode", dto.StateCode), In("@PAN", dto.PAN), In("@ContactPerson", dto.ContactPerson),
                In("@Mobile", dto.Mobile), In("@Email", dto.Email), In("@Address", dto.Address), In("@Pin", dto.Pin),
                In("@IsBillWise", dto.IsBillWise), In("@CreditDays", dto.CreditDays), In("@CreditLimit", dto.CreditLimit),
                In("@CreditLimitMode", dto.CreditLimitMode), In("@BankName", dto.BankName), In("@AccountNo", dto.AccountNo),
                In("@Ifsc", dto.Ifsc), In("@BankBranch", dto.BankBranch), In("@TaxType", dto.TaxType), In("@TaxSide", dto.TaxSide),
                In("@TaxRate", dto.TaxRate), In("@TrackBy", dto.TrackBy), In("@Notes", dto.Notes), In("@IsActive", dto.IsActive),
                In("@Openings", openings), In("@Addresses", addresses), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            if (dto.PriceListId != null || old?.PriceListId != null)
                await ExecuteAsync("fin.sp_Ledger_PriceListSet", new[] { In("@CompanyId", companyId), In("@LedgerId", a.Id), In("@PriceListId", dto.PriceListId) });
            if (dto.GstSupplyType != null || dto.GstTds || dto.Country != null || old?.GstSupplyType != null || old?.GstTds == true || old?.Country != null)
            {
                try
                {
                    await ExecuteAsync("fin.sp_Ledger_GstSet", new[]
                    {
                        In("@CompanyId", companyId), In("@LedgerId", a.Id), In("@GstSupplyType", dto.GstSupplyType), In("@GstTds", dto.GstTds), In("@Country", dto.Country),
                    });
                }
                catch (SqlException ex) when (ex.Number == 2812) { }   // script 92 not run in this tenant yet
            }
            var changes = LedgerRules.Changes(old, dto);
            if (customValues.Count > 0)
            {
                var saved = await _custom.SaveValues(companyId, userId, a.Id, customValues);
                if (!saved.Ok) return ApiResponse<int>.Fail("The ledger is saved, but not its More details: " + saved.Message);
                changes = CustomFieldRules.Merge(changes, FinanceRules.Changes(CustomFieldRules.ValueChanges(customFields, old?.CustomValues ?? new(), customValues)));
            }
            await Audit(companyId, "Ledger", a.Id, old == null ? 'C' : old.IsActive && !dto.IsActive ? 'D' : 'U', changes, userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        // ── customer ledgers (F1.7) ──────────────────────────────────────────
        // The procedures write their own audit rows; the contact fields follow the customer (trigger, script 66).

        public Task<ApiResponse<CustomerLedgerSummaryDto>> GetCustomerLedgerSummary(int companyId) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_CustomerLedger_Summary", new[] { In("@CompanyId", companyId) });
            var s = ds.Tables[0].ToList<CustomerLedgerSummaryDto>().FirstOrDefault() ?? new CustomerLedgerSummaryDto();
            s.Clashes = ds.Tables[1].ToList<CustomerLedgerClashDto>();
            return ApiResponse<CustomerLedgerSummaryDto>.Ok(s);
        });

        public Task<ApiResponse<int>> SyncCustomerLedgers(int companyId, int userId) => Guard(async () =>
        {
            var a = Answer(await GetDataTableAsync("fin.sp_CustomerLedger_Sync", new[] { In("@CompanyId", companyId), In("@UserId", userId) }));
            return a.Ok ? ApiResponse<int>.Ok(a.Id, a.Message) : ApiResponse<int>.Fail(a.Message);
        });

        public Task<ApiResponse<CustomerLedgerResultDto>> CreateCustomerLedger(int companyId, int userId, int customerId, string? name) => Guard(async () =>
        {
            name = string.IsNullOrWhiteSpace(name) ? null : name.Trim();
            if (name?.Length > 150) return ApiResponse<CustomerLedgerResultDto>.Fail("The name is at most 150 characters.");
            if (customerId <= 0) return ApiResponse<CustomerLedgerResultDto>.Fail("Customer not found.");
            var dt = await GetDataTableAsync("fin.sp_CustomerLedger_Create", new[]
            {
                In("@CompanyId", companyId), In("@CustomerId", customerId), In("@Name", name), In("@UserId", userId),
            });
            var a = Answer(dt);
            var r = dt.Rows.Count == 0 ? null : dt.Rows[0];
            var result = new CustomerLedgerResultDto
            {
                LedgerId = a.Id,
                NameTaken = r != null && Convert.ToBoolean(r["NameTaken"]),
                TakenBy = r?["TakenBy"] as string,
            };
            return a.Ok ? ApiResponse<CustomerLedgerResultDto>.Ok(result, a.Message)
                        : new ApiResponse<CustomerLedgerResultDto> { Success = false, Message = a.Message, Data = result };
        });

        public Task<ApiResponse<CustomerFinanceDto>> GetCustomerFinance(int companyId, int customerId) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_CustomerLedger_Get", new[] { In("@CompanyId", companyId), In("@CustomerId", customerId) });
            return ApiResponse<CustomerFinanceDto>.Ok(new CustomerFinanceDto
            {
                Ledger = ds.Tables[0].ToList<CustomerLedgerInfoDto>().FirstOrDefault(),
                Branches = ds.Tables[1].ToList<CustomerBranchBalanceDto>(),
            });
        });
    }
}
