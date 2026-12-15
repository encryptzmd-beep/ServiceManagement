using Microsoft.Data.SqlClient;
using EncryptzBL.Common;
using EncryptzBL.Common.Service;
using EncryptzBL.DTO_s;
using System.Data;

namespace EncryptzBL.Infrastructure.Complients.Modules
{
    public class ComplaintService : BaseRepository, IComplaintService
    {
        public ComplaintService(DbHelper db) : base(db) { }

        // 🔥 CREATE
        public async Task<ApiResponse<ComplaintDto>> Create(int customerId, ComplaintCreateDto dto)
        {
            var now = TimeHelper.IndianNow;
            var complaintNumber = $"CMP-{now:yyyyMMdd}-{Guid.NewGuid().ToString()[..4]}";

            var slaDeadline = dto.Priority switch
            {
                "Critical" => now.AddHours(4),
                "High" => now.AddHours(12),
                "Medium" => now.AddHours(24),
                _ => now.AddHours(48)
            };

            var outputId = SqlParameterHelper.Output("@NewId", SqlDbType.Int);

            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId),
                SqlParameterHelper.Input("@ProductId", dto.ProductId),
                SqlParameterHelper.Input("@Subject", dto.Subject),
                SqlParameterHelper.Input("@Description", dto.Description),
                SqlParameterHelper.Input("@Priority", dto.Priority),
                SqlParameterHelper.Input("@ComplaintNumber", complaintNumber),
                SqlParameterHelper.Input("@SLADeadline", slaDeadline),
                outputId
            };

            var rows = await ExecuteAsync("sp_Complaint_Create", parameters);

            if (rows <= 0)
                return ApiResponse<ComplaintDto>.Fail("Failed to create the ticket");

            var newId = SqlParameterHelper.GetOutputValue<int>(outputId);

            if (newId <= 0)
                return ApiResponse<ComplaintDto>.Fail("Invalid ticket ID returned");

            var data = await GetByIdInternal(newId);

            return ApiResponse<ComplaintDto>.Ok(data, "Ticket created");
        }

        // 🔥 GET ALL (PAGINATION)
        public async Task<ComplaintPageDto> GetAll(ComplaintFilterDto filter)
        {
            var parameters = new List<SqlParameter>
            {
                SqlParameterHelper.Input("@StatusId", filter.StatusId),
                SqlParameterHelper.Input("@Priority", filter.Priority),
                SqlParameterHelper.Input("@FromDate", filter.FromDate),
                SqlParameterHelper.Input("@ToDate", filter.ToDate),
                SqlParameterHelper.Input("@PageNumber", filter.PageNumber),
                SqlParameterHelper.Input("@PageSize", filter.PageSize)
            };

            // only sent when asked for: a company database without 34_Ticket_Job_Type.sql still shows every ticket
            if (filter.JobType is "Installation" or "Service")
                parameters.Add(SqlParameterHelper.Input("@JobType", filter.JobType));

            var ds = await GetDataSetAsync("sp_Complaint_GetAll", parameters.ToArray());

            if (ds == null || ds.Tables.Count == 0)
            {
                return new ComplaintPageDto(
                    new List<ComplaintListDto>(),
                    0,
                    filter.PageNumber,
                    filter.PageSize,
                    0
                );
            }

            var items = ds.Tables[0].ToList<ComplaintListDto>();

            // SP embeds TotalCount via COUNT(*) OVER() on each row (single result set).
            // Fall back to items[0].TotalCount when a second table is not present.
            var totalCount = ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0
                ? Convert.ToInt32(ds.Tables[1].Rows[0]["TotalCount"])
                : (items.Count > 0 ? items[0].TotalCount : 0);

            var totalPages = totalCount > 0
                ? (int)Math.Ceiling(totalCount / (double)filter.PageSize)
                : (items.Count > 0 ? 1 : 0);

            var page = new ComplaintPageDto(items, totalCount, filter.PageNumber, filter.PageSize, totalPages);
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0 && ds.Tables[1].Columns.Contains("InstallationCount"))
            {
                var counts = ds.Tables[1].Rows[0];
                page.AllCount = Convert.ToInt32(counts["AllCount"]);
                page.InstallationCount = Convert.ToInt32(counts["InstallationCount"]);
                page.ServiceCount = Convert.ToInt32(counts["ServiceCount"]);
            }
            return page;
        }

        // 🔥 GET BY ID
        public async Task<ApiResponse<ComplaintDto>> GetById(int id)
        {
            if (id <= 0)
                return ApiResponse<ComplaintDto>.Fail("Invalid ticket id");

            var data = await GetByIdInternal(id);

            return data == null
                ? ApiResponse<ComplaintDto>.Fail("Ticket not found")
                : ApiResponse<ComplaintDto>.Ok(data);
        }

        // 🔒 INTERNAL METHOD
        private async Task<ComplaintDto?> GetByIdInternal(int id)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@ComplaintId", id)
            };

            var dt = await GetDataTableAsync("sp_Complaint_GetById", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return null;

            return dt.ToList<ComplaintDto>().FirstOrDefault();
        }

        // 🔥 STATUS LOOKUP
        public async Task<List<ComplaintStatusDto>> GetStatuses()
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT StatusId, StatusName, StatusColor, ISNULL(SortOrder, 0) AS SortOrder FROM dbo.ComplaintStatuses ORDER BY SortOrder, StatusId");
            return dt.ToList<ComplaintStatusDto>();
        }

        /// <summary>The statuses a ticket may be closed from: the work is done (by name, the ids differ between databases).</summary>
        public static readonly string[] ClosableStatuses = { "WorkCompleted", "PendingConfirmation" };

        /// <summary>Why the ticket cannot be closed from this status, or null when it can.</summary>
        public static string? CloseProblem(string? currentStatus)
        {
            var s = (currentStatus ?? "").Trim();
            if (ClosableStatuses.Any(c => string.Equals(c, s, StringComparison.OrdinalIgnoreCase))) return null;
            if (string.Equals(s, "Closed", StringComparison.OrdinalIgnoreCase)) return "This ticket is already closed.";
            return $"Only a ticket with the work completed can be closed (this one is {(s.Length == 0 ? "without a status" : s)}).";
        }

        /// <summary>Closes a ticket whose work is completed (the Close button of the Tickets list).</summary>
        public async Task<ApiResponse> CloseTicket(int id, int userId, string? remarks)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT cs.StatusName FROM dbo.Complaints c JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId WHERE c.ComplaintId = @ComplaintId",
                new[] { SqlParameterHelper.Input("@ComplaintId", id) });
            if (dt.Rows.Count == 0)
                return new ApiResponse(false, "Ticket not found");

            var problem = CloseProblem(dt.Rows[0]["StatusName"]?.ToString());
            if (problem != null)
                return new ApiResponse(false, problem);

            remarks = string.IsNullOrWhiteSpace(remarks) ? "Closed from the Tickets list" : remarks.Trim();
            if (remarks.Length > 500) remarks = remarks[..500];
            var result = await UpdateStatusByName(id, userId, "Closed", remarks);
            return result.Success ? new ApiResponse(true, "Ticket closed") : result;
        }

        /// <summary>
        /// Cancels a ticket with a reason (sp_Complaint_Cancel, 61_Cancel_Ticket.sql). A ticket with work
        /// on it needs confirmWorkStarted; one made by a despatch is refused. checkOnly changes nothing:
        /// it tells the confirmation box what cancelling would do.
        /// </summary>
        public async Task<CancelTicketResult> CancelTicket(int id, int userId, string? reason, bool confirmWorkStarted, bool checkOnly)
        {
            reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
            if (reason is { Length: > 450 }) reason = reason[..450];

            var dt = await GetDataTableAsync("sp_Complaint_Cancel", new[]
            {
                SqlParameterHelper.Input("@ComplaintId", id),
                SqlParameterHelper.Input("@Reason", (object?)reason ?? DBNull.Value),
                SqlParameterHelper.Input("@ActionBy", userId),
                SqlParameterHelper.Input("@ConfirmWorkStarted", confirmWorkStarted),
                SqlParameterHelper.Input("@CheckOnly", checkOnly)
            });
            if (dt.Rows.Count == 0)
                return new CancelTicketResult { Message = "The ticket could not be cancelled." };

            var r = dt.Rows[0];
            string? Text(string c) => r[c] == DBNull.Value ? null : r[c].ToString();
            int Num(string c) => r[c] == DBNull.Value ? 0 : Convert.ToInt32(r[c]);
            return new CancelTicketResult
            {
                Success = Convert.ToBoolean(r["Success"]),
                Message = Text("Message") ?? "",
                WorkStarted = r["WorkStarted"] != DBNull.Value && Convert.ToBoolean(r["WorkStarted"]),
                DespatchNo = Text("DespatchNo"),
                ComplaintNumber = Text("ComplaintNumber"),
                Subject = Text("Subject"),
                CustomerName = Text("CustomerName"),
                StatusName = Text("StatusName"),
                Technicians = Text("Technicians"),
                Visits = Num("Visits"),
                Photos = Num("Photos"),
                Parts = Num("Parts"),
                Payments = Num("Payments"),
            };
        }

        public async Task<ApiResponse> UpdateStatusByName(int id, int userId, string statusName, string? remarks)
        {
            var status = (await GetStatuses())
                .FirstOrDefault(s => string.Equals(s.StatusName, statusName, StringComparison.OrdinalIgnoreCase));
            if (status == null)
                return new ApiResponse(false, $"Status '{statusName}' is not configured");

            return await UpdateStatus(id, userId, new ComplaintUpdateStatusDto { StatusId = status.StatusId, Remarks = remarks });
        }

        // 🔥 UPDATE STATUS
        public async Task<ApiResponse> UpdateStatus(int id, int userId, ComplaintUpdateStatusDto dto)
        {
            // an id that is not a status of this database would only fail on the foreign key
            var target = (await GetStatuses()).FirstOrDefault(s => s.StatusId == dto.StatusId);
            if (target == null)
                return new ApiResponse(false, "Unknown ticket status");

            // resolved by hand: a reason, and (when the tenant asks for it) a technician's completed work
            if (string.Equals(target.StatusName, ComplaintResolveRules.WorkCompleted, StringComparison.OrdinalIgnoreCase))
            {
                var check = await GetDataTableByQueryAsync(
                    @"SELECT (SELECT TOP 1 SettingValue FROM dbo.SystemSettings WHERE SettingKey = @Setting) AS NeedsTechnician,
                             (SELECT COUNT(*) FROM dbo.TechnicianAssignments
                              WHERE ComplaintId = @ComplaintId AND Status = 'Completed') AS CompletedAssignments",
                    new[]
                    {
                        SqlParameterHelper.Input("@Setting", ComplaintResolveRules.NeedsTechnicianSetting),
                        SqlParameterHelper.Input("@ComplaintId", id)
                    });
                var row = check.Rows[0];
                var problem = ComplaintResolveRules.Problem(
                    dto.Remarks,
                    ComplaintResolveRules.IsOn(row["NeedsTechnician"] == DBNull.Value ? null : row["NeedsTechnician"].ToString()),
                    Convert.ToInt32(row["CompletedAssignments"]));
                if (problem != null)
                    return new ApiResponse(false, problem);
                dto.Remarks = dto.Remarks!.Trim();
                if (dto.Remarks.Length > 500) dto.Remarks = dto.Remarks[..500];
            }

            var parameters = new[]
            {
                SqlParameterHelper.Input("@ComplaintId", id),
                SqlParameterHelper.Input("@ActionBy", userId),
                SqlParameterHelper.Input("@StatusId", dto.StatusId),
                SqlParameterHelper.Input("@Remarks", dto.Remarks)
            };

            // The proc runs with NOCOUNT ON, so "rows affected" is always -1 and a status
            // change that worked was reported as failed. Existence is checked instead.
            var found = await GetDataTableByQueryAsync(
                "SELECT TOP 1 1 AS Found FROM dbo.Complaints WHERE ComplaintId = @ComplaintId",
                new[] { SqlParameterHelper.Input("@ComplaintId", id) });
            if (found.Rows.Count == 0)
                return new ApiResponse(false, "Ticket not found");

            await ExecuteAsync("sp_Complaint_UpdateStatus", parameters);

            return new ApiResponse(true, "Status updated");
        }

        // 🔥 CONFIRM CLOSURE
        public async Task<ApiResponse> ConfirmClosure(int complaintId, int customerId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@ComplaintId", complaintId),
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var rows = await ExecuteAsync("sp_Complaint_ConfirmClosure", parameters);

            return rows > 0
                ? new ApiResponse(true, "Ticket closed with customer confirmation")
                : new ApiResponse(false, "Ticket not found");
        }

        // 🔥 GET BY CUSTOMER
        public async Task<List<ComplaintDto>> GetByCustomer(int customerId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var dt = await GetDataTableAsync("sp_Complaint_GetByCustomer", parameters);

            return dt.Rows.Count > 0
                ? dt.ToList<ComplaintDto>()
                : new List<ComplaintDto>();
        }
    }
}