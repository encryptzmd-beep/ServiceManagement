using EncryptzBL.Common;
using EncryptzBL.Common.Service;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Technician.modules;
using Microsoft.Extensions.Logging;
using System.Data;
using static System.Net.WebRequestMethods;

namespace EncryptzBL.Infrastructure.Technician.Modules
{
    public class TechnicianService : BaseRepository, ITechnicianService
    {
        private readonly MainDbHelper _mainDb;
        private readonly IAccountEmailOtpService _accountEmailOtp;
        private readonly ITenantUserSyncService _userSync;
        private readonly TenantContext _tenant;
        private readonly ILogger<TechnicianService> _logger;

        // Technicians are MainDB users (company role "Technician" + project access); the
        // project DB only holds their profile/assignments, linked through Users.MainUserId.
        public TechnicianService(DbHelper db, MainDbHelper mainDb, IAccountEmailOtpService accountEmailOtp, ITenantUserSyncService userSync, ILogger<TechnicianService> logger) : base(db)
        {
            _mainDb = mainDb;
            _accountEmailOtp = accountEmailOtp;
            _userSync = userSync;
            _logger = logger;
            _tenant = db.Tenant;
        }


        public async Task<object> GetAll(TechnicianFilterDto filter)
        {
            var p = Scoped(
        SqlParameterHelper.Input("@SearchTerm", string.IsNullOrEmpty(filter.SearchTerm) ? (object)DBNull.Value : filter.SearchTerm),
        SqlParameterHelper.Input("@StatusFilter", filter.StatusFilter ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@PageNumber", filter.PageNumber),
        SqlParameterHelper.Input("@PageSize", filter.PageSize),
        SqlParameterHelper.Input("@SortBy", filter.SortBy ?? "FullName"),
        SqlParameterHelper.Input("@SortDir", filter.SortDir ?? "ASC")
    );
            var items = await GetListAsync<TechnicianListItem>("sp_Technician_GetAll", p);
            var totalCount = items.FirstOrDefault()?.TotalCount ?? 0;
            return new { items, totalCount };
        }
  
        public async Task<List<TravelReportDto>> GetTravelReport(DateOnly from, DateOnly to)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@FromDate", from.ToDateTime(TimeOnly.MinValue)),
        SqlParameterHelper.Input("@ToDate", to.ToDateTime(TimeOnly.MaxValue))
    };

            var dt = await GetDataTableAsync("sp_Technician_TravelReport", parameters);

            return dt != null ? dt.ToList<TravelReportDto>() : new List<TravelReportDto>();
        }
        public async Task<TechnicianDetail> GetById(int technicianId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@TechnicianId", technicianId)
            };

            var ds = await GetDataSetAsync("sp_Technician_GetById", parameters);

            if (ds == null || ds.Tables.Count == 0)
                return null!;

            var tech = ds.Tables[0].ToList<TechnicianDetail>().FirstOrDefault();

            //if (tech != null)
            //{
            //    Table[1] = Skills
            //    tech.Skills = (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
            //        ? ds.Tables[1].ToList<TechnicianSkill>()
            //        : new List<TechnicianSkill>();

            //    Table[2] = Recent Schedules
            //    tech.RecentSchedules = (ds.Tables.Count > 2 && ds.Tables[2].Rows.Count > 0)
            //        ? ds.Tables[2].ToList<ScheduleListItem>()
            //        : new List<ScheduleListItem>();
            //}

            return tech!;
        }


        public async Task<ApiResponse<int>> Create(TechnicianCreateDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.FullName))
                return ApiResponse<int>.Fail("Enter the name of the technician");

            // without an email the technician gets no login: the back office works their jobs
            if (string.IsNullOrWhiteSpace(dto.Email))
                return await CreateWithoutLogin(dto);

            var existing = await _mainDb.ExecuteDataTableAsync("sp_AccountEmailOtp_UserExists", new[]
            {
                SqlParameterHelper.Input("@Email", dto.Email.Trim())
            });
            if (existing == null || existing.Rows.Count == 0)
            {
                var sent = await _accountEmailOtp.SendRegistrationCode(dto.Email);
                return ApiResponse<int>.Fail(sent.Success
                    ? "The technician account was not created. A verification link was sent to the recipient. They must finish registration, then you can add them again."
                    : sent.Message);
            }

            // 1) The login, company role and Service module access live in MainDB
            var main = await _mainDb.ExecuteDataTableAsync("sp_Company_CreateTechnicianUser", new[]
            {
                SqlParameterHelper.Input("@CompanyId", CompanyId),
                SqlParameterHelper.Input("@FullName", dto.FullName),
                SqlParameterHelper.Input("@Email", dto.Email.Trim()),
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@CreatedBy", _tenant.MainUserId)
            });

            if (main == null || main.Rows.Count == 0) return ApiResponse<int>.Fail("Creation failed");
            if (Convert.ToInt32(main.Rows[0]["Success"]) != 1)
                return ApiResponse<int>.Fail(main.Rows[0]["Message"]?.ToString() ?? "Creation failed");

            var mainUserId = Convert.ToInt32(main.Rows[0]["UserId"]);

            // 2) Mirror the user into this company's DB (creates the technician rows)
            try
            {
                await _userSync.SyncCompanyUsersAsync(CompanyId, LocationId);
            }
            catch (CompanyDatabaseNotReadyException ex)
            {
                _logger.LogWarning(ex, "Technician sync skipped for company {CompanyId}: database not ready", CompanyId);
                return ApiResponse<int>.Fail("The user was created, but the Service module is switched off for this company or its database is not ready, so the technician profile was not saved. When it is available again, open the technician and complete the details.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Technician sync failed for company {CompanyId}", CompanyId);
                return ApiResponse<int>.Fail("Technician user was created, but adding it to this company failed. Please try again");
            }

            // 3) Fill in the technician profile
            var p = Scoped(
        SqlParameterHelper.Input("@MainUserId", mainUserId),
        SqlParameterHelper.Input("@Specialization", dto.Specialization),
        SqlParameterHelper.Input("@ExperienceYears", dto.ExperienceYears),
        SqlParameterHelper.Input("@CertificationDetails", dto.CertificationDetails ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@MaxDailyAssignments", dto.MaxDailyAssignments),
        SqlParameterHelper.Input("@JoinDate", dto.JoinDate ?? (object)DBNull.Value)
    );
            var dt = await GetDataTableAsync("sp_Technician_Create", p);
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Creation failed");
            var profileId = Convert.ToInt32(dt.Rows[0]["ProfileId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Created";
            if (profileId == -1) return ApiResponse<int>.Fail(message);
            return ApiResponse<int>.Ok(profileId, message);
        }


        /// <summary>
        /// A technician with no email: no MainDB user, so no login. They are created in this
        /// company's database only (37_Technician_Without_Login.sql); jobs are assigned to them
        /// and the back office updates the status and uploads the photos from the ticket.
        /// </summary>
        private async Task<ApiResponse<int>> CreateWithoutLogin(TechnicianCreateDto dto)
        {
            var mobile = EncryptzBL.Common.Sales.SalesInputRules.NormalizeMobile(dto.MobileNumber);
            if (mobile == null)
                return ApiResponse<int>.Fail("Without an email, enter the technician's 10-digit mobile number");

            DataTable dt;
            try
            {
                dt = await GetDataTableAsync("sp_Technician_CreateWithoutLogin", Scoped(
                    SqlParameterHelper.Input("@FullName", dto.FullName.Trim()),
                    SqlParameterHelper.Input("@MobileNumber", mobile),
                    SqlParameterHelper.Input("@Specialization", string.IsNullOrWhiteSpace(dto.Specialization) ? "General" : dto.Specialization.Trim()),
                    SqlParameterHelper.Input("@ExperienceYears", dto.ExperienceYears),
                    SqlParameterHelper.Input("@CertificationDetails", dto.CertificationDetails ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@MaxDailyAssignments", dto.MaxDailyAssignments),
                    SqlParameterHelper.Input("@JoinDate", dto.JoinDate ?? (object)DBNull.Value)));
            }
            catch (Microsoft.Data.SqlClient.SqlException ex) when (ex.Number == 2812)
            {
                return ApiResponse<int>.Fail("A technician without an email needs script 37 (37_Technician_Without_Login.sql) in this company database. Until then, enter the email.");
            }

            if (dt == null || dt.Rows.Count == 0) return ApiResponse<int>.Fail("Creation failed");
            var profileId = Convert.ToInt32(dt.Rows[0]["ProfileId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Created";
            return profileId == -1 ? ApiResponse<int>.Fail(message) : ApiResponse<int>.Ok(profileId, message);
        }

        public async Task<ApiResponse<int>> Update(TechnicianUpdateDto dto)
        {
            // the Technicians screen does not show the certification: when it sends none, keep what is saved
            // (sp_Technician_Update sets every column, so a blank would wipe it)
            if (dto.CertificationDetails == null)
            {
                var current = await GetDataTableByQueryAsync(
                    "SELECT CertificationDetails FROM dbo.TechnicianProfiles WHERE ProfileId = @ProfileId",
                    new[] { SqlParameterHelper.Input("@ProfileId", dto.ProfileId) });
                dto.CertificationDetails = current.Rows.Count > 0 && current.Rows[0][0] != DBNull.Value
                    ? current.Rows[0][0].ToString()
                    : null;
            }

            var parameters = new[]
            {
                SqlParameterHelper.Input("@ProfileId", dto.ProfileId),
                SqlParameterHelper.Input("@Specialization", dto.Specialization),
                SqlParameterHelper.Input("@ExperienceYears", dto.ExperienceYears),
                SqlParameterHelper.Input("@CertificationDetails", dto.CertificationDetails),
                SqlParameterHelper.Input("@MaxDailyAssignments", dto.MaxDailyAssignments),
                SqlParameterHelper.Input("@AvailabilityStatus", dto.AvailabilityStatus)
            };

            var dt = await GetDataTableAsync("sp_Technician_Update", parameters);

            if (dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Update failed");

            var id = Convert.ToInt32(dt.Rows[0]["ProfileId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Updated";

            return ApiResponse<int>.Ok(id, message);
        }
        public async Task<ApiResponse<int>> CompleteAssignment(CompleteAssignmentDto dto, int userId)
        {
            var p = new[] {
        SqlParameterHelper.Input("@AssignmentId", dto.AssignmentId),
        SqlParameterHelper.Input("@CompletedBy", userId),
        SqlParameterHelper.Input("@Remarks", dto.Remarks ?? (object)DBNull.Value)
    };
            var dt = await GetDataTableAsync("sp_Complaint_CompleteAssignment", p);
            var row = dt.Rows.Count > 0 ? dt.Rows[0] : null;
            if (row == null) return ApiResponse<int>.Fail("Completion failed");
            var result = Convert.ToInt32(row["Result"]);
            if (result < 0) return ApiResponse<int>.Fail(row["Message"]?.ToString());
            return ApiResponse<int>.Ok(result, row["Message"]?.ToString());
        }

        public async Task<ApiResponse<int>> Delete(int profileId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@ProfileId", profileId)
            };

            var dt = await GetDataTableAsync("sp_Technician_Delete", parameters);

            if (dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Delete failed");

            var id = Convert.ToInt32(dt.Rows[0]["ProfileId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Deleted";

            return ApiResponse<int>.Ok(id, message);
        }
        /// <summary>
        /// Optional text left empty is stored as NULL. An empty string is "not null" for the
        /// complaint's comment list, which then showed an entry without any text.
        /// </summary>
        private static object Blank(string? value)
            => string.IsNullOrWhiteSpace(value) ? DBNull.Value : value.Trim();

        public async Task<ApiResponse<int>> AssignTechnician(AssignTechnicianDto dto, int userId)
        {
            var today = DateTime.UtcNow.AddMinutes(330).Date;
            if (dto.ScheduledDate.HasValue && dto.ScheduledDate.Value.Date < today)
                return ApiResponse<int>.Fail("Visit date cannot be in the past");

            // an inactive technician (Technicians > Deactivate) gets no new jobs; no profile row: as before
            var active = await GetDataTableByQueryAsync(
                @"SELECT MAX(CAST(tp.IsActive AS INT)) FROM dbo.Technicians t
                  INNER JOIN dbo.TechnicianProfiles tp ON tp.UserId = t.UserId
                  WHERE t.TechnicianId = @TechnicianId",
                new[] { SqlParameterHelper.Input("@TechnicianId", dto.TechnicianId) });
            if (active.Rows.Count > 0 && active.Rows[0][0] != DBNull.Value && Convert.ToInt32(active.Rows[0][0]) == 0)
                return ApiResponse<int>.Fail("This technician is inactive. Activate them on the Technicians screen first");

            var p = new[] {
        SqlParameterHelper.Input("@ComplaintId", dto.ComplaintId),
        SqlParameterHelper.Input("@TechnicianId", dto.TechnicianId),
        SqlParameterHelper.Input("@AssignmentRole", dto.AssignmentRole),
        SqlParameterHelper.Input("@AssignedBy", userId),
        SqlParameterHelper.Input("@Priority", dto.Priority ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@Notes", Blank(dto.Notes)),
        SqlParameterHelper.Input("@ScheduledDate", dto.ScheduledDate ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@StartTime", dto.StartTime ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@EndTime", dto.EndTime ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@EstimatedDuration", dto.EstimatedDuration ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@TimeSlot", dto.TimeSlot ?? (object)DBNull.Value)
    };
            var dt = await GetDataTableAsync("sp_Complaint_AssignTechnician", p);
            var row = dt.Rows.Count > 0 ? dt.Rows[0] : null;
            if (row == null) return ApiResponse<int>.Fail("Assignment failed");
            var id = Convert.ToInt32(row["AssignmentId"]);
            if (id < 0) return ApiResponse<int>.Fail(row["Message"]?.ToString());
            return ApiResponse<int>.Ok(id, row["Message"]?.ToString());
        }

        public async Task<List<AuditLogDto>> GetAuditLog(int complaintId)
        {
            var p = new[] { SqlParameterHelper.Input("@ComplaintId", complaintId) };
            return await GetListAsync<AuditLogDto>("sp_Complaint_GetAuditLog", p);
        }

        // ============================================================
        // ADD these methods to TechnicianService.cs
        // ============================================================

        public async Task<List<ComplaintAutoCompleteDto>> GetComplaintsForAssignment(string searchTerm, bool includeClosed = false)
        {
            var p = new List<Microsoft.Data.SqlClient.SqlParameter> {
        SqlParameterHelper.Input("@SearchTerm", string.IsNullOrEmpty(searchTerm) ? (object)DBNull.Value : searchTerm)
    };
            // only sent when asked for: the proc of a database not yet upgraded does not know it
            if (includeClosed) p.Add(SqlParameterHelper.Input("@IncludeClosed", true));
            return await GetListAsync<ComplaintAutoCompleteDto>("sp_Complaint_GetForAssignment", p.ToArray());
        }

        public async Task<List<ActiveAssignmentDto>> GetActiveAssignments()
        {
            var list = await GetListAsync<ActiveAssignmentDto>("sp_Assignment_GetActive");
            await FillJobTypes(list);
            return list;
        }

        /// <summary>
        /// Service or Installation for each assignment, from its ticket's nature of job (the same rule as
        /// the tickets list: Installation, every other ticket is Service). Read in chunks of 500 tickets;
        /// if it cannot be read the job type stays empty and the dashboard shows no split.
        /// </summary>
        private async Task FillJobTypes(List<ActiveAssignmentDto> list)
        {
            var ids = list.Select(a => a.ComplaintId).Where(id => id > 0).Distinct().ToList();
            if (ids.Count == 0) return;
            var nature = new Dictionary<int, string>();
            try
            {
                foreach (var chunk in ids.Chunk(500))
                {
                    var names = chunk.Select((_, i) => "@c" + i).ToArray();
                    var dt = await GetDataTableByQueryAsync(
                        $"SELECT ComplaintId, LTRIM(RTRIM(ISNULL(NatureOfJob, N''))) AS NatureOfJob FROM dbo.Complaints WHERE ComplaintId IN ({string.Join(",", names)})",
                        chunk.Select((id, i) => SqlParameterHelper.Input(names[i], id)).ToArray());
                    foreach (DataRow r in dt.Rows)
                        nature[Convert.ToInt32(r["ComplaintId"])] = r["NatureOfJob"]?.ToString() ?? "";
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Could not read the job type of the active assignments");
                return;
            }
            foreach (var a in list)
                if (nature.TryGetValue(a.ComplaintId, out var n))
                    a.JobType = JobTypeOf(n);
        }

        /// <summary>Installation when the nature of job is Installation; every other ticket is Service.</summary>
        public static string JobTypeOf(string? natureOfJob)
            => string.Equals(natureOfJob?.Trim(), "Installation", StringComparison.OrdinalIgnoreCase) ? "Installation" : "Service";


        public async Task<UnAssignTechnicianResponse> UnAssignTechnicianAsync(
    int assignmentId,
    int unAssignedBy,
    string? reason)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@AssignmentId", assignmentId),
        SqlParameterHelper.Input("@UnAssignedBy", unAssignedBy),
        SqlParameterHelper.Input("@Reason", string.IsNullOrEmpty(reason) ? (object)DBNull.Value : reason)
    };

            var result = await GetSingleAsync<UnAssignTechnicianResponse>(
                "sp_Complaint_UnAssignTechnician",
                p
            );

            return result ?? new UnAssignTechnicianResponse
            {
                Result = -99,
                Message = "No response from database"
            };
        }

        // ── ownership / attendance checks ────────────────────────────────────

        public async Task<int?> GetAssignmentTechnicianId(int assignmentId)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT TechnicianId FROM dbo.TechnicianAssignments WHERE AssignmentId = @AssignmentId",
                new[] { SqlParameterHelper.Input("@AssignmentId", assignmentId) });

            return dt.Rows.Count == 0 ? null : Convert.ToInt32(dt.Rows[0]["TechnicianId"]);
        }

        public async Task<bool> IsComplaintAssignedTo(int complaintId, int technicianId)
        {
            var dt = await GetDataTableByQueryAsync(
                @"SELECT TOP 1 1 AS Found FROM dbo.TechnicianAssignments
                  WHERE ComplaintId = @ComplaintId AND TechnicianId = @TechnicianId
                    AND Status NOT IN ('Removed', 'Cancelled')",
                new[]
                {
                    SqlParameterHelper.Input("@ComplaintId", complaintId),
                    SqlParameterHelper.Input("@TechnicianId", technicianId)
                });

            return dt.Rows.Count > 0;
        }

        public async Task<bool> IsCheckedIn(int technicianId)
        {
            // same rule as sp_Technician_CheckIn ("already checked in today")
            var dt = await GetDataTableByQueryAsync(
                @"SELECT TOP 1 1 AS Found FROM dbo.TechnicianAttendance
                  WHERE TechnicianId = @TechnicianId
                    AND AttendanceDate = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)
                    AND CheckOutTime IS NULL",
                new[] { SqlParameterHelper.Input("@TechnicianId", technicianId) });

            return dt.Rows.Count > 0;
        }

        public async Task<bool> HasServiceImage(int assignmentId)
        {
            var dt = await GetDataTableByQueryAsync(
                @"SELECT TOP 1 1 AS Found
                  FROM dbo.ServiceImages si
                  INNER JOIN dbo.TechnicianAssignments a ON a.ComplaintId = si.ComplaintId
                  WHERE a.AssignmentId = @AssignmentId",
                new[] { SqlParameterHelper.Input("@AssignmentId", assignmentId) });

            return dt.Rows.Count > 0;
        }

        public async Task<int> CountServiceImages(int assignmentId)
        {
            var dt = await GetDataTableByQueryAsync(
                @"SELECT COUNT(*) AS Photos
                  FROM dbo.ServiceImages si
                  INNER JOIN dbo.TechnicianAssignments a ON a.ComplaintId = si.ComplaintId
                  WHERE a.AssignmentId = @AssignmentId",
                new[] { SqlParameterHelper.Input("@AssignmentId", assignmentId) });

            return dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Photos"]) : 0;
        }

        public async Task<CompletionRulesDto> GetCompletionRules(int? assignmentId)
        {
            var dt = await GetDataTableByQueryAsync(
                @"SELECT SettingKey, SettingValue FROM dbo.SystemSettings
                  WHERE SettingKey IN (@MinKey, @CategoriesKey)",
                new[]
                {
                    SqlParameterHelper.Input("@MinKey", ServiceWorkflowRules.MinPhotosKey),
                    SqlParameterHelper.Input("@CategoriesKey", ServiceWorkflowRules.CategoriesKey)
                });

            string? Value(string key) => dt.AsEnumerable()
                .Where(r => string.Equals(r["SettingKey"]?.ToString(), key, StringComparison.OrdinalIgnoreCase))
                .Select(r => r["SettingValue"] == DBNull.Value ? null : r["SettingValue"].ToString())
                .FirstOrDefault();

            return new CompletionRulesDto
            {
                MinPhotos = ServiceWorkflowRules.ParseMinPhotos(Value(ServiceWorkflowRules.MinPhotosKey)),
                PhotoCategories = ServiceWorkflowRules.ParseCategories(Value(ServiceWorkflowRules.CategoriesKey)),
                PhotosUploaded = assignmentId is > 0 ? await CountServiceImages(assignmentId.Value) : 0
            };
        }

        public async Task<bool> IsAttendanceRequired(int technicianId)
        {
            // the column comes with 19_Technician_Attendance_Optional.sql: before it is run, everyone is required
            var dt = await GetDataTableByQueryAsync(
                @"IF COL_LENGTH('dbo.Technicians', 'AttendanceRequired') IS NULL
                      SELECT CAST(1 AS BIT) AS Required;
                  ELSE
                      EXEC sp_executesql
                          N'SELECT ISNULL((SELECT TOP 1 AttendanceRequired FROM dbo.Technicians WHERE TechnicianId = @T), CAST(1 AS BIT)) AS Required',
                          N'@T INT', @T = @TechnicianId;",
                new[] { SqlParameterHelper.Input("@TechnicianId", technicianId) });

            return dt.Rows.Count == 0 || dt.Rows[0]["Required"] == DBNull.Value || Convert.ToBoolean(dt.Rows[0]["Required"]);
        }

        public async Task<bool> NeedsCheckIn(int technicianId)
            => await IsAttendanceRequired(technicianId) && !await IsCheckedIn(technicianId);

        public async Task<List<TechnicianAttendanceRuleDto>> GetAttendanceRules()
        {
            var dt = await GetDataTableAsync("sp_Technician_AttendanceRequired_List");
            return dt.Rows.Count > 0 ? dt.ToList<TechnicianAttendanceRuleDto>() : new List<TechnicianAttendanceRuleDto>();
        }

        public async Task<ApiResponse<string>> SetAttendanceRequired(int technicianId, bool required)
        {
            // the procedure (script 19) sets every row of the user; the screen knows the technician id
            var user = await GetDataTableByQueryAsync(
                "SELECT TOP 1 UserId FROM dbo.Technicians WHERE TechnicianId = @TechnicianId",
                new[] { SqlParameterHelper.Input("@TechnicianId", technicianId) });
            if (user.Rows.Count == 0 || user.Rows[0]["UserId"] == DBNull.Value)
                return ApiResponse<string>.Fail("Technician not found");
            var userId = Convert.ToInt32(user.Rows[0]["UserId"]);

            var dt = await GetDataTableAsync("sp_Technician_AttendanceRequired_Set", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@Required", required)
            });

            if (dt.Rows.Count == 0) return ApiResponse<string>.Fail("The setting could not be saved");
            var message = dt.Rows[0]["Message"]?.ToString() ?? "";
            return Convert.ToBoolean(dt.Rows[0]["Success"])
                ? ApiResponse<string>.Ok(message, message)
                : ApiResponse<string>.Fail(message);
        }

        public async Task<List<WorkOrderDto>> GetWorkOrders(int technicianId)
        {
            var p = new[] { SqlParameterHelper.Input("@TechnicianId", technicianId) };
            return await GetListAsync<WorkOrderDto>("sp_Technician_GetWorkOrders", p);
        }

        public async Task<ApiResponse> UpdateAssignmentStatus(ServiceUpdateDto dto, int userId)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@AssignmentId",      dto.AssignmentId),
        SqlParameterHelper.Input("@Status",            dto.Status),
        SqlParameterHelper.Input("@UpdatedBy",         userId),
        SqlParameterHelper.Input("@Remarks",           Blank(dto.Remarks)),
        SqlParameterHelper.Input("@WorkDone",          Blank(dto.WorkDone)),
        SqlParameterHelper.Input("@PartsUsed",         Blank(dto.PartsUsed)),
        SqlParameterHelper.Input("@CustomerFeedback",  Blank(dto.CustomerFeedback))
    };

            var dt = await GetDataTableAsync("sp_Assignment_UpdateStatus", p);
            if (dt == null || dt.Rows.Count == 0)
                return new ApiResponse(false, "Update failed");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";
            return new ApiResponse(result == 1, message);
        }


        // ─── Tracking methods (add to TrackingService.cs) ────────────────────────────

        public async Task<ApiResponse<int>> CheckIn(CheckInDto dto, int userId)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@TechnicianId", userId),
        SqlParameterHelper.Input("@Latitude",     dto.Latitude),
        SqlParameterHelper.Input("@Longitude",    dto.Longitude),
        SqlParameterHelper.Input("@Address",      dto.Address ?? (object)DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_Technician_CheckIn", p);
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Check-in failed");

            var attendanceId = Convert.ToInt32(dt.Rows[0]["AttendanceId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Checked in";

            return attendanceId == 0
                ? ApiResponse<int>.Fail(message)
                : ApiResponse<int>.Ok(attendanceId, message);
        }

        public async Task<ApiResponse> CheckOut(CheckOutDto dto, int userId)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@TechnicianId", userId),
        SqlParameterHelper.Input("@Latitude",     dto.Latitude),
        SqlParameterHelper.Input("@Longitude",    dto.Longitude),
        SqlParameterHelper.Input("@Address",      dto.Address ?? (object)DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_Technician_CheckOut", p);
            if (dt == null || dt.Rows.Count == 0)
                return new ApiResponse(false, "Checkout failed");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Checked out";
            return new ApiResponse(result == 1, message);
        }

        public async Task<ApiResponse> RecordSiteArrival(SiteArrivalDto dto, int userId)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@TechnicianId", userId),
        SqlParameterHelper.Input("@ComplaintId",  dto.ComplaintId),
        SqlParameterHelper.Input("@Latitude",     dto.Latitude),
        SqlParameterHelper.Input("@Longitude",    dto.Longitude),
        SqlParameterHelper.Input("@Address",      dto.Address ?? (object)DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_Technician_RecordSiteArrival", p);
            if (dt == null || dt.Rows.Count == 0)
                return new ApiResponse(false, "Site arrival failed");

            var message = dt.Rows[0]["Message"]?.ToString() ?? "Recorded";
            return new ApiResponse(true, message);
        }

        public async Task<ApiResponse<List<AttendanceDto>>> GetAttendance(
            DateTime? from, DateTime? to, int? techId)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@TechnicianId", techId   ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@FromDate",     from     ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@ToDate",       to       ?? (object)DBNull.Value)
    };

            var list = await GetListAsync<AttendanceDto>("sp_Technician_GetAttendance", p);
            return ApiResponse<List<AttendanceDto>>.Ok(list);
        }
        public async Task<JobCardDto?> GetJobCard(int assignmentId)
        {
            var ds = await GetDataSetAsync("sp_JobCard_Get", new[] { SqlParameterHelper.Input("@AssignmentId", assignmentId) });
            var card = ds != null && ds.Tables.Count > 0 ? ds.Tables[0].ToList<JobCardDto>().FirstOrDefault() : null;
            if (card == null) return null;
            card.Team = ds!.Tables.Count > 1 ? ds.Tables[1].ToList<JobCardTechnicianDto>() : new List<JobCardTechnicianDto>();
            // a company database without 42_Job_Card_Products.sql has no third table: one product, as before
            card.Products = ds.Tables.Count > 2 ? ds.Tables[2].ToList<JobCardProductDto>() : new List<JobCardProductDto>();
            return card;
        }

        public async Task<WorkOrderDetailDto?> GetWorkOrderDetails(int assignmentId)
        {
            var p = new[] { SqlParameterHelper.Input("@AssignmentId", assignmentId) };
            var ds = await GetDataSetAsync("sp_WorkOrder_GetDetails", p);

            if (ds == null || ds.Tables.Count == 0) return null!;

            var detail = ds.Tables[0].ToList<WorkOrderDetailDto>().FirstOrDefault();
            if (detail == null) return null;

            detail.Timeline = ds.Tables.Count > 1
                ? ds.Tables[1].ToList<WorkOrderTimelineDto>()
                : new List<WorkOrderTimelineDto>();

            detail.Images = ds.Tables.Count > 2
                ? ds.Tables[2].ToList<ServiceImageItemDto>()
                : new List<ServiceImageItemDto>();

            detail.RepairDetails = ds.Tables.Count > 3
                ? ds.Tables[3].ToList<WorkOrderRepairDetailDto>()
                : new List<WorkOrderRepairDetailDto>();

            return detail;
        }


        public async Task<ApiResponse<int>> SaveServiceImage(ServiceImageSaveDto dto)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@ComplaintId",  dto.ComplaintId),
        SqlParameterHelper.Input("@TechnicianId", dto.TechnicianId),
        SqlParameterHelper.Input("@ImageType",    dto.ImageType),
        SqlParameterHelper.Input("@ImagePath",    (object?)dto.ImagePath ?? DBNull.Value),
        SqlParameterHelper.Input("@ImageData",    (object?)dto.ImageData ?? DBNull.Value),
        SqlParameterHelper.Input("@ImageName",    (object?)dto.ImageName ?? DBNull.Value),
        SqlParameterHelper.Input("@ContentType",  (object?)dto.ContentType ?? DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_ServiceImage_Save", p);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Save failed");

            var id = Convert.ToInt32(dt.Rows[0]["ImageId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Saved";

            return ApiResponse<int>.Ok(id, message);
        }
    }



}