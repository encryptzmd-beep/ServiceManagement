using EncryptzBL.Common;
using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.RepairPart.Modules;
using Microsoft.Data.SqlClient;
using System;
using System.Data;
using System.Threading.Tasks;

namespace EncryptzBL.Infrastructure.RepairPart.Modules
{
    public class RepairPartService : BaseRepository, IRepairPartService
    {
        public RepairPartService(DbHelper db) : base(db) { }

        public async Task<ApiResponse<int>> CreateRequest(RepairPartRequestCreateDto dto)
        {
            try
            {
                var p = new[]
                {
                    SqlParameterHelper.Input("@ComplaintId", dto.ComplaintId),
                    SqlParameterHelper.Input("@AssignmentId", dto.AssignmentId),
                    SqlParameterHelper.Input("@TechnicianId", dto.TechnicianId),
                    SqlParameterHelper.Input("@CustomerId", dto.CustomerId ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@ProductId", dto.ProductId ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@PartName", dto.PartName ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@PartSerialNumber", dto.PartSerialNumber ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@Notes", dto.Notes ?? (object)DBNull.Value)
                };

                var dt = await GetDataTableAsync("sp_RepairPartRequest_Create", p);

                if (dt == null || dt.Rows.Count == 0)
                    return ApiResponse<int>.Fail("Failed to create repair part request");

                var id = Convert.ToInt32(dt.Rows[0][0]);

                return ApiResponse<int>.Ok(id, "Repair part request created successfully");
            }
            catch (Exception ex)
            {
                return ApiResponse<int>.Fail($"Error creating repair part request: {ex.Message}");
            }
        }

        public async Task<ApiResponse<int>> SaveImage(int repairRequestId, string imagePath, string imageType)
        {
            try
            {
                var p = new[]
                {
                    SqlParameterHelper.Input("@RepairRequestId", repairRequestId),
                    SqlParameterHelper.Input("@ImagePath", imagePath),
                    SqlParameterHelper.Input("@ImageType", imageType)
                };

                var dt = await GetDataTableAsync("sp_RepairPartImage_Save", p);

                if (dt == null || dt.Rows.Count == 0)
                    return ApiResponse<int>.Fail("Failed to save image");

                var id = Convert.ToInt32(dt.Rows[0][0]);
                return ApiResponse<int>.Ok(id, "Image saved successfully");
            }
            catch (Exception ex)
            {
                return ApiResponse<int>.Fail($"Error saving image: {ex.Message}");
            }
        }

        public async Task<ApiResponse<List<RepairImageDto>>> GetImagesByRequest(int repairRequestId)
        {
            try
            {
                var p = new[] { SqlParameterHelper.Input("@RepairRequestId", repairRequestId) };
                var dt = await GetDataTableAsync("sp_RepairPart_GetImages", p);
                var list = dt.ToList<RepairImageDto>();
                return ApiResponse<List<RepairImageDto>>.Ok(list);
            }
            catch (Exception ex)
            {
                return ApiResponse<List<RepairImageDto>>.Fail(ex.Message);
            }
        }

        public async Task<ApiResponse<string>> GetImageBase64(int imageId)
        {
            try
            {
                var p = new[] { SqlParameterHelper.Input("@ImageId", imageId) };
                var dt = await GetDataTableAsync("sp_RepairPart_GetImageBase64", p);
                if (dt == null || dt.Rows.Count == 0) return ApiResponse<string>.Fail("Image not found");
                var base64 = dt.Rows[0]["ImagePath"]?.ToString() ?? "";
                return ApiResponse<string>.Ok(base64);
            }
            catch (Exception ex)
            {
                return ApiResponse<string>.Fail(ex.Message);
            }
        }

        public async Task<int?> GetRequestAssignmentId(int repairRequestId)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT AssignmentId FROM dbo.RepairPartRequests WHERE RepairRequestId = @RepairRequestId",
                new[] { SqlParameterHelper.Input("@RepairRequestId", repairRequestId) });

            return dt.Rows.Count == 0 ? null : Convert.ToInt32(dt.Rows[0]["AssignmentId"]);
        }

        public async Task<ApiResponse<bool>> UpdateStatus(int repairRequestId, string status, string? notes)
        {
            try
            {
                // a despatch is made on the Despatch screen only, with its mode and reference
                var current = await GetDataTableByQueryAsync(
                    "SELECT Status FROM dbo.RepairPartRequests WHERE RepairRequestId = @RepairRequestId",
                    new[] { SqlParameterHelper.Input("@RepairRequestId", repairRequestId) });
                if (current.Rows.Count > 0)
                {
                    var flow = EncryptzBL.Common.Sales.ServiceDespatchRules.RepairStatusProblem(current.Rows[0]["Status"]?.ToString(), status);
                    if (flow != null) return ApiResponse<bool>.Fail(flow);
                }

                var p = new[]
                {
                    SqlParameterHelper.Input("@RepairRequestId", repairRequestId),
                    SqlParameterHelper.Input("@Status", status),
                    SqlParameterHelper.Input("@Notes", (object?)notes ?? DBNull.Value)
                };

                var dt = await GetDataTableAsync("sp_RepairPartRequest_UpdateStatus", p);

                if (dt == null || dt.Rows.Count == 0)
                    return ApiResponse<bool>.Fail("Update failed");

                var success = Convert.ToInt32(dt.Rows[0]["Success"]) == 1;
                var msg = dt.Rows[0]["Message"]?.ToString() ?? "Status updated";

                return success ? ApiResponse<bool>.Ok(true, msg) : ApiResponse<bool>.Fail(msg);
            }
            catch (Exception ex)
            {
                return ApiResponse<bool>.Fail(ex.Message);
            }
        }

        public async Task<ApiResponse<List<RepairPartListDto>>> GetAll(RepairPartFilterDto filter)
        {
            try
            {
                var p = new[]
                {
                    SqlParameterHelper.Input("@Status",      string.IsNullOrWhiteSpace(filter.Status)      ? (object)DBNull.Value : filter.Status),
                    SqlParameterHelper.Input("@ComplaintId", filter.ComplaintId  ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@TechnicianId",filter.TechnicianId ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@PageNumber",  filter.PageNumber),
                    SqlParameterHelper.Input("@PageSize",    filter.PageSize)
                };
                var list = await GetListAsync<RepairPartListDto>("sp_RepairPart_GetAll", p);
                return ApiResponse<List<RepairPartListDto>>.Ok(list);
            }
            catch (Exception ex)
            {
                return ApiResponse<List<RepairPartListDto>>.Fail(ex.Message);
            }
        }

        public async Task<ApiResponse<List<RepairPartByComplaintDto>>> GetByComplaint(int complaintId)
        {
            try
            {
                var p = new[] { SqlParameterHelper.Input("@ComplaintId", complaintId) };
                var list = await GetListAsync<RepairPartByComplaintDto>("sp_RepairPart_GetByComplaint", p);
                return ApiResponse<List<RepairPartByComplaintDto>>.Ok(list);
            }
            catch (Exception ex)
            {
                return ApiResponse<List<RepairPartByComplaintDto>>.Fail(ex.Message);
            }
        }
    }
}
