using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance Settings › Custom fields (page 8) and the custom values of a record.</summary>
    public interface IFinanceCustomFieldService
    {
        Task<ApiResponse<List<CustomFieldDto>>> GetFields(int companyId);
        Task<ApiResponse<int>> SaveField(int companyId, int userId, string? ip, CustomFieldDto dto);
        Task<ApiResponse<int>> MoveField(int companyId, int userId, CustomFieldMoveDto dto);
        Task<ApiResponse<List<CustomValueDto>>> GetValues(int companyId, int? recordId);

        // used by the ledger save (FinanceLedgerService)
        Task<List<CustomFieldDto>> Fields(int companyId);
        Task<List<CustomValueDto>> Values(int companyId, int recordId);
        Task<(bool Ok, string Message)> SaveValues(int companyId, int userId, int recordId, List<CustomValueDto> values);
    }

    /// <summary>On the company database (ProjectDB/71_Finance_Custom_Fields.sql). A field's save writes fin.MasterAudit (entity CustomField).</summary>
    public sealed class FinanceCustomFieldService : BaseRepository, IFinanceCustomFieldService
    {
        public const string Entity = "Ledger";

        public FinanceCustomFieldService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static bool NotThere(SqlException ex) => ex.Number == 2812 || ex.Number == 208;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (NotThere(ex)) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That label is already a custom field."); }
        }

        private static (bool Ok, string Message, int Id) Answer(DataTable dt)
        {
            if (dt.Rows.Count == 0) return (false, "Could not save. Please try again", 0);
            var r = dt.Rows[0];
            return (Convert.ToInt32(r["Success"]) == 1, r["Message"]?.ToString() ?? "", r["Id"] == DBNull.Value ? 0 : Convert.ToInt32(r["Id"]));
        }

        /// <summary>The fields; none while script 71 has not run (the ledger form then has no More details).</summary>
        public async Task<List<CustomFieldDto>> Fields(int companyId)
        {
            try { return await GetListAsync<CustomFieldDto>("fin.sp_CustomField_List", new[] { In("@CompanyId", companyId), In("@Entity", Entity) }); }
            catch (SqlException ex) when (NotThere(ex)) { return new(); }
        }

        public async Task<List<CustomValueDto>> Values(int companyId, int recordId)
        {
            try { return await GetListAsync<CustomValueDto>("fin.sp_CustomFieldValue_List", new[] { In("@CompanyId", companyId), In("@Entity", Entity), In("@RecordId", recordId) }); }
            catch (SqlException ex) when (NotThere(ex)) { return new(); }
        }

        public async Task<(bool Ok, string Message)> SaveValues(int companyId, int userId, int recordId, List<CustomValueDto> values)
        {
            if (values.Count == 0) return (true, "");
            var json = JsonSerializer.Serialize(values.Select(v => new { customFieldId = v.CustomFieldId, value = v.Value }));
            var a = Answer(await GetDataTableAsync("fin.sp_CustomFieldValue_Save", new[]
            {
                In("@CompanyId", companyId), In("@Entity", Entity), In("@RecordId", recordId), In("@Values", json), In("@UserId", userId),
            }));
            return (a.Ok, a.Message);
        }

        public Task<ApiResponse<List<CustomFieldDto>>> GetFields(int companyId) => Guard(async () =>
            ApiResponse<List<CustomFieldDto>>.Ok(await GetListAsync<CustomFieldDto>("fin.sp_CustomField_List", new[] { In("@CompanyId", companyId), In("@Entity", Entity) })));

        public Task<ApiResponse<List<CustomValueDto>>> GetValues(int companyId, int? recordId) => Guard(async () =>
            ApiResponse<List<CustomValueDto>>.Ok(await GetListAsync<CustomValueDto>("fin.sp_CustomFieldValue_List", new[]
            {
                In("@CompanyId", companyId), In("@Entity", Entity), In("@RecordId", recordId),
            })));

        public Task<ApiResponse<int>> SaveField(int companyId, int userId, string? ip, CustomFieldDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (CustomFieldRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);
            var fields = await GetListAsync<CustomFieldDto>("fin.sp_CustomField_List", new[] { In("@CompanyId", companyId), In("@Entity", Entity) });
            CustomFieldDto? old = null;
            if (dto.CustomFieldId > 0)
            {
                old = fields.FirstOrDefault(f => f.CustomFieldId == dto.CustomFieldId);
                if (old == null) return ApiResponse<int>.Fail("Custom field not found.");
            }
            else dto.IsActive = true;

            var a = Answer(await GetDataTableAsync("fin.sp_CustomField_Save", new[]
            {
                In("@CompanyId", companyId), In("@CustomFieldId", dto.CustomFieldId), In("@Version", dto.Version), In("@Entity", Entity),
                In("@Label", dto.Label), In("@Kind", dto.Kind), In("@Options", dto.Options), In("@GroupId", dto.GroupId),
                In("@IsRequired", dto.IsRequired), In("@IsActive", dto.IsActive), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);

            var groups = await GetListAsync<AccountGroupDto>("fin.sp_Group_List", new[] { In("@CompanyId", companyId) });
            string? GroupName(int? id) => id == null ? null : groups.FirstOrDefault(g => g.GroupId == id)?.Name;
            var changes = CustomFieldRules.Changes(old, dto, GroupName(old?.GroupId), GroupName(dto.GroupId));
            if (changes != "[]")
                await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
                {
                    In("@CompanyId", companyId), In("@EntityName", "CustomField"), In("@EntityId", a.Id),
                    In("@Action", old == null ? "C" : old.IsActive && !dto.IsActive ? "D" : "U"), In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
                });
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        public Task<ApiResponse<int>> MoveField(int companyId, int userId, CustomFieldMoveDto dto) => Guard(async () =>
        {
            if (dto == null || dto.CustomFieldId <= 0 || dto.Direction == 0) return ApiResponse<int>.Fail("Nothing to move.");
            var a = Answer(await GetDataTableAsync("fin.sp_CustomField_Move", new[]
            {
                In("@CompanyId", companyId), In("@CustomFieldId", dto.CustomFieldId), In("@Direction", Math.Sign(dto.Direction)), In("@UserId", userId),
            }));
            return a.Ok ? ApiResponse<int>.Ok(a.Id, a.Message) : ApiResponse<int>.Fail(a.Message);
        });
    }
}
