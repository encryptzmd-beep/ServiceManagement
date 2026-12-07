


using EncryptzBL.Common;
using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Spareparts.Modules;
using Microsoft.Data.SqlClient;
using System.Data;

namespace EncryptzBL.Infrastructure.Spareparts.Modules
{

    public class SparePartService : BaseRepository, ISparePartService
    {
        public SparePartService(DbHelper db) : base(db) { }


        public async Task<SparePartDashboardSummaryDto?> GetDashboardSummary()
        {
            var dt = await GetDataTableAsync("sp_SparePart_GetDashboardSummary", null);
            if (dt == null || dt.Rows.Count == 0) return null;
            return dt.ToList<SparePartDashboardSummaryDto>().FirstOrDefault();
        }

        public async Task<List<SpareRequestAdminDto>> GetAdminRequests(SpareFilterDto filter)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@Status",       string.IsNullOrEmpty(filter.Status)       ? (object)DBNull.Value : filter.Status),
        SqlParameterHelper.Input("@UrgencyLevel", string.IsNullOrEmpty(filter.UrgencyLevel) ? (object)DBNull.Value : filter.UrgencyLevel),
        SqlParameterHelper.Input("@ComplaintId",  filter.ComplaintId ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@PageNumber",   filter.PageNumber),
        SqlParameterHelper.Input("@PageSize",     filter.PageSize)
    };
            return await GetListAsync<SpareRequestAdminDto>("sp_SparePart_GetAdminRequests", p);
        }

        public async Task<List<SpareRequestByComplaintDto>> GetByComplaint(int complaintId)
        {
            var p = new[] { SqlParameterHelper.Input("@ComplaintId", complaintId) };
            return await GetListAsync<SpareRequestByComplaintDto>("sp_SparePart_GetByComplaint", p);
        }

        /// <summary>Why these spare requests cannot move to the status (a despatch is made on the Despatch screen only).</summary>
        private async Task<string?> SpareFlowProblem(IEnumerable<int> requestIds, string? status)
        {
            var dt = await GetDataTableByQueryAsync(
                @"SELECT r.Status FROM dbo.SparePartRequests r
                  INNER JOIN STRING_SPLIT(@Ids, ',') i ON TRY_CAST(i.value AS INT) = r.RequestId",
                new[] { SqlParameterHelper.Input("@Ids", string.Join(",", requestIds)) });
            foreach (DataRow row in dt.Rows)
            {
                var problem = EncryptzBL.Common.Sales.ServiceDespatchRules.SpareStatusProblem(row["Status"]?.ToString(), status);
                if (problem != null) return problem;
            }
            return null;
        }

        public async Task<ApiResponse> BulkUpdateStatus(List<int> requestIds, string status, int updatedBy, string? rejectReason = null)
        {
            var flow = await SpareFlowProblem(requestIds, status);
            if (flow != null) return new ApiResponse(false, flow);

            var ids = string.Join(",", requestIds);
            var p = new[]
            {
        SqlParameterHelper.Input("@RequestIds", ids),
        SqlParameterHelper.Input("@Status",     status),
        SqlParameterHelper.Input("@ApprovedBy", updatedBy),
        SqlParameterHelper.Input("@RejectReason", (object?)rejectReason ?? DBNull.Value)
    };
            var dt = await GetDataTableAsync("sp_SparePart_BulkUpdateStatus", p);
            if (dt == null || dt.Rows.Count == 0) return new ApiResponse(false, "Update failed");
            var msg = dt.Rows[0]["Message"]?.ToString() ?? "Done";
            return new ApiResponse(true, msg);
        }

        public async Task<List<SparePartDto>> GetAll(
                string? searchTerm = null, int page = 1, int pageSize = 50)
        {
            var p = new[]
            {
                SqlParameterHelper.Input("@SearchTerm", string.IsNullOrWhiteSpace(searchTerm)
                    ? (object)DBNull.Value : searchTerm.Trim()),
                SqlParameterHelper.Input("@PageNumber", page),
                SqlParameterHelper.Input("@PageSize",   pageSize)
            };

            return await GetListAsync<SparePartDto>("sp_SparePart_GetAll", p);
        }

        // GET requests by technician / complaint
        public async Task<List<SparePartRequestListDto>> GetRequests(
            int? technicianId = null, int? complaintId = null)
        {
            var p = new[]
            {
                SqlParameterHelper.Input("@TechnicianId", technicianId ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@ComplaintId",  complaintId  ?? (object)DBNull.Value)
            };

            return await GetListAsync<SparePartRequestListDto>("sp_SparePart_GetRequests", p);
        }

        // POST create request
        public async Task<ApiResponse<int>> CreateRequest(SparePartRequestCreateDto dto)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@ComplaintId", dto.ComplaintId),
        SqlParameterHelper.Input("@TechnicianId", dto.TechnicianId),
        SqlParameterHelper.Input("@SparePartId", dto.SparePartId ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@Quantity", dto.Quantity),
        SqlParameterHelper.Input("@UrgencyLevel", dto.UrgencyLevel ?? "Normal"),
        SqlParameterHelper.Input("@Remarks", dto.Remarks ?? (object)DBNull.Value),

        // ✅ NEW
        SqlParameterHelper.Input("@CustomPartName", dto.CustomPartName ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@CustomPartNumber", dto.CustomPartNumber ?? (object)DBNull.Value)
    };

            var dt = await GetDataTableAsync("sp_SparePart_CreateRequest", p);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Request failed");

            var id = Convert.ToInt32(dt.Rows[0]["RequestId"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            return id < 0
                ? ApiResponse<int>.Fail(message)
                : ApiResponse<int>.Ok(id, message);
        }

        // PATCH update request status (approve/reject/dispatch)
        public async Task<SpareStatusResult> UpdateRequestStatus(
            int requestId, string status, int updatedBy,
            string? rejectReason = null, decimal? unitPrice = null, bool allowNoStock = false)
        {
            var flow = await SpareFlowProblem(new[] { requestId }, status);
            if (flow != null) return new SpareStatusResult(false, flow);

            var p = new[]
            {
                SqlParameterHelper.Input("@RequestId",    requestId),
                SqlParameterHelper.Input("@Status",       status),
                SqlParameterHelper.Input("@ApprovedBy",   updatedBy),
                SqlParameterHelper.Input("@RejectReason", (object?)rejectReason ?? DBNull.Value),
                SqlParameterHelper.Input("@UnitPrice",    (object?)unitPrice ?? DBNull.Value),
                SqlParameterHelper.Input("@AllowNoStock", allowNoStock)
            };

            var dt = await GetDataTableAsync("sp_SparePart_UpdateRequestStatus", p);

            if (dt == null || dt.Rows.Count == 0)
                return new SpareStatusResult(false, "Update failed");

            // 1 done · 0 refused · 2 not enough stock: the caller has to confirm
            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";
            return new SpareStatusResult(result == 1, message) { NeedsStockConfirmation = result == 2 };
        }

        public async Task<int?> GetRequestTechnicianId(int requestId)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT TechnicianId FROM dbo.SparePartRequests WHERE RequestId = @RequestId",
                new[] { SqlParameterHelper.Input("@RequestId", requestId) });

            return dt.Rows.Count == 0 ? null : Convert.ToInt32(dt.Rows[0]["TechnicianId"]);
        }

        // ── spare part master: validation the UI alone cannot guarantee ──────────

        private const decimal MaxUnitPrice = 9_999_999.99m;   // well inside DECIMAL(10,2)
        private const int MaxStock = 1_000_000;

        private async Task<string?> ValidateSparePart(SparePartRequest_Model request)
        {
            request.PartName = request.PartName?.Trim()!;
            request.PartNumber = (string.IsNullOrWhiteSpace(request.PartNumber) ? null : request.PartNumber.Trim())!;

            if (string.IsNullOrWhiteSpace(request.PartName))
                return "Part name is required";
            if (request.PartName.Length > 200)
                return "Part name is too long (max 200 characters)";
            if (request.PartNumber?.Length > 100)
                return "Part number is too long (max 100 characters)";

            var markup = InputSanitizer.Validate(("Part name", request.PartName), ("Part number", request.PartNumber));
            if (markup != null) return markup;

            if (request.StockQuantity is < 0 or > MaxStock)
                return $"Stock quantity must be between 0 and {MaxStock:N0}";
            if (request.UnitPrice is < 0 or > MaxUnitPrice)
                return $"Unit price must be between 0 and {MaxUnitPrice:N2}";
            if (request.MRP is < 0 or > MaxUnitPrice)
                return $"MRP must be between 0 and {MaxUnitPrice:N2}";
            if (request.SalesRate is < 0 or > MaxUnitPrice)
                return $"Sales rate must be between 0 and {MaxUnitPrice:N2}";

            request.HsnSac = string.IsNullOrWhiteSpace(request.HsnSac) ? null : request.HsnSac.Trim();
            if (request.HsnSac != null && (request.HsnSac.Length < 2 || request.HsnSac.Length > 8 || !request.HsnSac.All(char.IsAsciiDigit)))
                return "HSN/SAC code must be 2 to 8 digits";
            if (request.GstPercent.HasValue && !EncryptzBL.Common.Crm.CrmRules.GstRates.Contains(request.GstPercent.Value))
                return "GST rate must be 0, 5, 12, 18 or 28 percent";

            if (request.PartNumber != null)
            {
                var dt = await GetDataTableByQueryAsync(
                    @"SELECT TOP 1 1 AS Found FROM dbo.SpareParts
                      WHERE PartNumber = @PartNumber AND SparePartId <> @SparePartId",
                    new[]
                    {
                        SqlParameterHelper.Input("@PartNumber", request.PartNumber),
                        SqlParameterHelper.Input("@SparePartId", request.SparePartId ?? 0)
                    });
                if (dt.Rows.Count > 0)
                    return $"Part number '{request.PartNumber}' is already used by another part";
            }

            return null;
        }

        /// <summary>
        /// Runs sp_ManageSpareParts CREATE / UPDATE with the HSN, GST, MRP and sales rate of the part.
        /// A company database without 44_Spare_Part_Hsn_Mrp.sql does not know them (error 8144):
        /// a part with none of them is saved as before; one with any asks for the script.
        /// </summary>
        private async Task<(DataTable? Table, string? Refusal)> SaveWithPrices(
            Func<List<SqlParameter>> parameters, SparePartRequest_Model request, bool update)
        {
            var withPrices = parameters();
            withPrices.Add(SqlParameterHelper.Input("@HsnSac", request.HsnSac));
            withPrices.Add(SqlParameterHelper.Input("@GstPercent", request.GstPercent));
            withPrices.Add(SqlParameterHelper.Input("@MRP", request.MRP));
            withPrices.Add(SqlParameterHelper.Input("@SalesRate", request.SalesRate));
            if (update) withPrices.Add(SqlParameterHelper.Input("@SetPrices", true));
            try
            {
                return (await GetDataTableAsync("sp_ManageSpareParts", withPrices.ToArray()), null);
            }
            catch (SqlException e) when (e.Number == 8144)
            {
                if (request.HsnSac != null || request.GstPercent.HasValue || request.MRP.HasValue || request.SalesRate.HasValue)
                    return (null, "HSN code, GST rate, MRP and sales rate need script 44 (44_Spare_Part_Hsn_Mrp.sql) in this company database.");
                return (await GetDataTableAsync("sp_ManageSpareParts", parameters().ToArray()), null);
            }
        }

        private static decimal? DecimalOrNull(DataRow row, string column)
            => row.Table.Columns.Contains(column) && row[column] != DBNull.Value ? Convert.ToDecimal(row[column]) : null;

        /// <summary>One spare part row; the HSN, GST, MRP and sales rate stay null before 44_Spare_Part_Hsn_Mrp.sql.</summary>
        private static SparePart_Model ReadSparePart(DataRow row) => new()
        {
            SparePartId = Convert.ToInt32(row["SparePartId"]),
            PartName = row["PartName"].ToString()!,
            PartNumber = row["PartNumber"]?.ToString()!,
            StockQuantity = Convert.ToInt32(row["StockQuantity"]),
            UnitPrice = row["UnitPrice"] != DBNull.Value ? Convert.ToDecimal(row["UnitPrice"]) : (decimal?)null,
            IsActive = Convert.ToBoolean(row["IsActive"]),
            CompanyId = row["CompanyId"] != DBNull.Value ? Convert.ToInt32(row["CompanyId"]) : (int?)null,
            HsnSac = row.Table.Columns.Contains("HsnSac") && row["HsnSac"] != DBNull.Value ? row["HsnSac"].ToString() : null,
            GstPercent = DecimalOrNull(row, "GstPercent"),
            MRP = DecimalOrNull(row, "MRP"),
            SalesRate = DecimalOrNull(row, "SalesRate")
        };

        public async Task<ApiResponse<ProductMaster>> CreateProduct(ProductMasterRequestDto dto)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "CREATE"),
                SqlParameterHelper.Input("@ProductCode", dto.ProductCode),
                SqlParameterHelper.Input("@ProductName", dto.ProductName),
                SqlParameterHelper.Input("@Brand", dto.Brand),
                SqlParameterHelper.Input("@Category", dto.Category),
                SqlParameterHelper.Input("@SubCategory", dto.SubCategory),
                SqlParameterHelper.Input("@Model", dto.Model),
                SqlParameterHelper.Input("@Description", dto.Description),
                SqlParameterHelper.Input("@MRP", dto.MRP),
                SqlParameterHelper.Input("@Org", dto.Org),
                SqlParameterHelper.Input("@PriceChangeStatus", dto.PriceChangeStatus),
                SqlParameterHelper.Input("@PriceEffectiveDate", dto.PriceEffectiveDate),
                SqlParameterHelper.Input("@WarrantyMonths", dto.WarrantyMonths ?? 12),
                SqlParameterHelper.Input("@IsActive", true)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<ProductMaster>.Fail("Create failed - no response from database");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            if (result == 0)
                return ApiResponse<ProductMaster>.Fail(message);

            var product = dt.ToList<ProductMaster>().FirstOrDefault();
            return ApiResponse<ProductMaster>.Ok(product, message);
        }

        public async Task<ApiResponse<ProductMaster>> UpdateProduct(ProductMasterRequestDto dto)
        {
            if (!dto.ProductMasterId.HasValue)
                return ApiResponse<ProductMaster>.Fail("ProductMasterId is required for update");

            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "UPDATE"),
                SqlParameterHelper.Input("@ProductMasterId", dto.ProductMasterId),
                SqlParameterHelper.Input("@ProductCode", dto.ProductCode),
                SqlParameterHelper.Input("@ProductName", dto.ProductName),
                SqlParameterHelper.Input("@Brand", dto.Brand),
                SqlParameterHelper.Input("@Category", dto.Category),
                SqlParameterHelper.Input("@SubCategory", dto.SubCategory),
                SqlParameterHelper.Input("@Model", dto.Model),
                SqlParameterHelper.Input("@Description", dto.Description),
                SqlParameterHelper.Input("@MRP", dto.MRP),
                SqlParameterHelper.Input("@Org", dto.Org),
                SqlParameterHelper.Input("@PriceChangeStatus", dto.PriceChangeStatus),
                SqlParameterHelper.Input("@PriceEffectiveDate", dto.PriceEffectiveDate),
                SqlParameterHelper.Input("@WarrantyMonths", dto.WarrantyMonths),
                SqlParameterHelper.Input("@IsActive", dto.IsActive)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<ProductMaster>.Fail("Update failed - no response from database");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            if (result == 0)
                return ApiResponse<ProductMaster>.Fail(message);

            var product = dt.ToList<ProductMaster>().FirstOrDefault();
            return ApiResponse<ProductMaster>.Ok(product, message);
        }

        public async Task<ApiResponse<bool>> DeleteProduct(int id, int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "DELETE"),
                SqlParameterHelper.Input("@ProductMasterId", id),
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<bool>.Fail("Delete failed - no response from database");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            return result == 1
                ? ApiResponse<bool>.Ok(true, message)
                : ApiResponse<bool>.Fail(message);
        }

        public async Task<ApiResponse<ProductMaster>> GetProductById(int id)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "GETBYID"),
                SqlParameterHelper.Input("@ProductMasterId", id)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<ProductMaster>.Fail("Product not found");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            if (result == 0)
                return ApiResponse<ProductMaster>.Fail(message);

            var product = dt.ToList<ProductMaster>().FirstOrDefault();
            return ApiResponse<ProductMaster>.Ok(product, message);
        }

        public async Task<ApiResponse<PaginatedResult<ProductMaster>>> GetAllProducts(ProductMasterRequestDto dto)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "GET"),
                SqlParameterHelper.Input("@SearchTerm", string.IsNullOrWhiteSpace(dto.SearchTerm) ? (object)DBNull.Value : dto.SearchTerm.Trim()),
                SqlParameterHelper.Input("@PageNumber", dto.PageNumber),
                SqlParameterHelper.Input("@PageSize", dto.PageSize),
                SqlParameterHelper.Input("@SortColumn", dto.SortColumn ?? "ProductMasterId"),
                SqlParameterHelper.Input("@SortDirection", dto.SortDirection ?? "DESC")
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<PaginatedResult<ProductMaster>>.Ok(
                    new PaginatedResult<ProductMaster>(),
                    "No products found");

            var products = dt.ToList<ProductMaster>();

            var totalCount = dt.Rows.Count > 0 && dt.Columns.Contains("TotalCount")
                ? Convert.ToInt32(dt.Rows[0]["TotalCount"])
                : products.Count;

            var currentPage = dt.Rows.Count > 0 && dt.Columns.Contains("CurrentPage")
                ? Convert.ToInt32(dt.Rows[0]["CurrentPage"])
                : dto.PageNumber;

            var totalPages = dt.Rows.Count > 0 && dt.Columns.Contains("TotalPages")
                ? Convert.ToInt32(dt.Rows[0]["TotalPages"])
                : 1;

            var paginatedResult = new PaginatedResult<ProductMaster>
            {
                Items = products,
                TotalCount = totalCount,
                CurrentPage = currentPage,
                TotalPages = totalPages,
                PageSize = dto.PageSize
            };

            return ApiResponse<PaginatedResult<ProductMaster>>.Ok(paginatedResult, "Success", totalCount);
        }

        public async Task<ApiResponse<DropdownDataDto>> GetDropdownData()
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "GETDROPDOWNS")
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<DropdownDataDto>.Ok(new DropdownDataDto(), "No dropdown data found");

            var dropdownData = new DropdownDataDto();

            // The stored procedure returns multiple result sets
            // For single DataTable, we need to parse differently
            // This assumes all dropdowns are in one table with Type column
            // Or we can call separate SPs for each dropdown

            // Alternative: Get each dropdown separately
            dropdownData.Categories = await GetDistinctValues("Category");
            dropdownData.SubCategories = await GetDistinctValues("SubCategory");
            dropdownData.Brands = await GetDistinctValues("Brand");
            dropdownData.Orgs = await GetDistinctValues("Org");

            return ApiResponse<DropdownDataDto>.Ok(dropdownData, "Success");
        }

        // Helper method to get distinct values
        private async Task<List<DropdownItemDto>> GetDistinctValues(string columnName)
        {
            var query = $"SELECT DISTINCT {columnName} AS Value, {columnName} AS Label FROM ProductMaster WHERE IsActive = 1 AND {columnName} IS NOT NULL AND {columnName} != '' ORDER BY {columnName}";
            var dt = await GetDataTableByQueryAsync(query);
            return dt?.ToList<DropdownItemDto>() ?? new List<DropdownItemDto>();
        }

        // Simple list method (matching your SparePartService pattern)
        public async Task<List<ProductMaster>> GetProductList(string? searchTerm = null, int page = 1, int pageSize = 50)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "GET"),
                SqlParameterHelper.Input("@SearchTerm", string.IsNullOrWhiteSpace(searchTerm) ? (object)DBNull.Value : searchTerm.Trim()),
                SqlParameterHelper.Input("@PageNumber", page),
                SqlParameterHelper.Input("@PageSize", pageSize),
                SqlParameterHelper.Input("@SortColumn", "ProductMasterId"),
                SqlParameterHelper.Input("@SortDirection", "DESC")
            };

            return await GetListAsync<ProductMaster>("sp_ProductMaster_Upsert", parameters);
        }

        // Bulk operations
        public async Task<ApiResponse<bool>> BulkDeleteProducts(List<int> productIds, int userId)
        {
            var ids = string.Join(",", productIds);
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "BULKDELETE"),
                SqlParameterHelper.Input("@ProductIds", ids),
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<bool>.Fail("Bulk delete failed");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            return result == 1
                ? ApiResponse<bool>.Ok(true, message)
                : ApiResponse<bool>.Fail(message);
        }

        public async Task<ApiResponse<bool>> BulkUpdateStatus(List<int> productIds, bool isActive, int userId)
        {
            var ids = string.Join(",", productIds);
            var parameters = new[]
            {
                SqlParameterHelper.Input("@OperationType", "BULKUPDATE"),
                SqlParameterHelper.Input("@ProductIds", ids),
                SqlParameterHelper.Input("@IsActive", isActive),
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_ProductMaster_Upsert", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<bool>.Fail("Bulk update failed");

            var result = Convert.ToInt32(dt.Rows[0]["Result"]);
            var message = dt.Rows[0]["Message"]?.ToString() ?? "Done";

            return result == 1
                ? ApiResponse<bool>.Ok(true, message)
                : ApiResponse<bool>.Fail(message);
        }
        public async Task<ApiResponse<SparePartListResponse>> GetAllSpareParts(SparePartFilter_Model filter)
        {
            try
            {
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@OperationType", "GET"),
                    SqlParameterHelper.Input("@SearchTerm", filter.SearchTerm),
                    SqlParameterHelper.Input("@IsActive", filter.IsActive),
                    SqlParameterHelper.Input("@PageNumber", filter.PageNumber),
                    SqlParameterHelper.Input("@PageSize", filter.PageSize),
                    SqlParameterHelper.Input("@SortBy", filter.SortBy),
                    SqlParameterHelper.Input("@SortOrder", filter.SortOrder)
                };

                var dt = await GetDataTableAsync("sp_ManageSpareParts", parameters);

                if (dt == null || dt.Rows.Count == 0)
                {
                    return ApiResponse<SparePartListResponse>.Ok(new SparePartListResponse
                    {
                        Items = new List<SparePart_Model>(),
                        TotalCount = 0,
                        CurrentPage = filter.PageNumber,
                        TotalPages = 1,
                        PageSize = filter.PageSize
                    }, "No spare parts found");
                }

                var items = dt.Rows.Cast<DataRow>().Select(ReadSparePart).ToList();

                var totalCount = dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["TotalCount"]) : 0;
                var totalPages = dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["TotalPages"]) : 1;

                var response = new SparePartListResponse
                {
                    Items = items,
                    TotalCount = totalCount,
                    CurrentPage = filter.PageNumber,
                    TotalPages = totalPages,
                    PageSize = filter.PageSize
                };

                return ApiResponse<SparePartListResponse>.Ok(response, "Success");
            }
            catch (Exception ex)
            {
                return ApiResponse<SparePartListResponse>.Fail($"Error fetching spare parts: {ex.Message}");
            }
        }

        public async Task<ApiResponse<SparePart_Model>> GetSparePartById(int id)
        {
            try
            {
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@OperationType", "GETBYID"),
                    SqlParameterHelper.Input("@SparePartId", id)
                };

                var dt = await GetDataTableAsync("sp_ManageSpareParts", parameters);

                if (dt == null || dt.Rows.Count == 0)
                {
                    return ApiResponse<SparePart_Model>.Fail("Spare part not found");
                }

                var sparePart = ReadSparePart(dt.Rows[0]);

                return ApiResponse<SparePart_Model>.Ok(sparePart, "Success");
            }
            catch (Exception ex)
            {
                return ApiResponse<SparePart_Model>.Fail($"Error fetching spare part: {ex.Message}");
            }
        }

        public async Task<ApiResponse<SparePart_Model>> CreateSparePart(SparePartRequest_Model request)
        {
            var invalid = await ValidateSparePart(request);
            if (invalid != null)
                return ApiResponse<SparePart_Model>.Fail(invalid);

            try
            {
                List<SqlParameter> parameters() => new()
                {
                    SqlParameterHelper.Input("@OperationType", "CREATE"),
                    SqlParameterHelper.Input("@PartName", request.PartName),
                    SqlParameterHelper.Input("@PartNumber", request.PartNumber),
                    SqlParameterHelper.Input("@StockQuantity", request.StockQuantity ?? 0),
                    SqlParameterHelper.Input("@UnitPrice", request.UnitPrice),
                    SqlParameterHelper.Input("@IsActive", request.IsActive ?? true),
                    SqlParameterHelper.Input("@CompanyId", request.CompanyId)
                };

                var (dt, refusal) = await SaveWithPrices(parameters, request, update: false);
                if (refusal != null)
                    return ApiResponse<SparePart_Model>.Fail(refusal);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"].ToString();
                    var sparePartId = dt.Rows[0]["SparePartId"] != DBNull.Value ? Convert.ToInt32(dt.Rows[0]["SparePartId"]) : 0;

                    if (success)
                    {
                        return ApiResponse<SparePart_Model>.Ok(new SparePart_Model
                        {
                            SparePartId = sparePartId,
                            PartName = request.PartName,
                            PartNumber = request.PartNumber,
                            StockQuantity = request.StockQuantity ?? 0,
                            UnitPrice = request.UnitPrice,
                            IsActive = request.IsActive ?? true,
                            HsnSac = request.HsnSac,
                            GstPercent = request.GstPercent,
                            MRP = request.MRP,
                            SalesRate = request.SalesRate
                        }, message);
                    }
                    return ApiResponse<SparePart_Model>.Fail(message);
                }

                return ApiResponse<SparePart_Model>.Fail("Failed to create spare part");
            }
            catch (Exception)
            {
                // no database error text to the client
                return ApiResponse<SparePart_Model>.Fail("The spare part could not be saved. Please check the values and try again.");
            }
        }

        public async Task<ApiResponse<SparePart_Model>> UpdateSparePart(SparePartRequest_Model request)
        {
            var invalid = await ValidateSparePart(request);
            if (invalid != null)
                return ApiResponse<SparePart_Model>.Fail(invalid);

            try
            {
                List<SqlParameter> parameters() => new()
                {
                    SqlParameterHelper.Input("@OperationType", "UPDATE"),
                    SqlParameterHelper.Input("@SparePartId", request.SparePartId!.Value),
                    SqlParameterHelper.Input("@PartName", request.PartName),
                    SqlParameterHelper.Input("@PartNumber", request.PartNumber),
                    SqlParameterHelper.Input("@StockQuantity", request.StockQuantity),
                    SqlParameterHelper.Input("@UnitPrice", request.UnitPrice),
                    SqlParameterHelper.Input("@IsActive", request.IsActive),
                    SqlParameterHelper.Input("@CompanyId", request.CompanyId)
                };

                var (dt, refusal) = await SaveWithPrices(parameters, request, update: true);
                if (refusal != null)
                    return ApiResponse<SparePart_Model>.Fail(refusal);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"].ToString();

                    if (success)
                    {
                        return ApiResponse<SparePart_Model>.Ok(null, message);
                    }
                    return ApiResponse<SparePart_Model>.Fail(message);
                }

                return ApiResponse<SparePart_Model>.Fail("Failed to update spare part");
            }
            catch (Exception)
            {
                return ApiResponse<SparePart_Model>.Fail("The spare part could not be saved. Please check the values and try again.");
            }
        }

        public async Task<ApiResponse<object>> DeleteSparePart(int id)
        {
            try
            {
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@OperationType", "DELETE"),
                    SqlParameterHelper.Input("@SparePartId", id)
                };

                var dt = await GetDataTableAsync("sp_ManageSpareParts", parameters);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"].ToString();

                    if (success)
                    {
                        return ApiResponse<object>.Ok(null, message);
                    }
                    return ApiResponse<object>.Fail(message);
                }

                return ApiResponse<object>.Fail("Failed to delete spare part");
            }
            catch (Exception ex)
            {
                return ApiResponse<object>.Fail($"Error deleting spare part: {ex.Message}");
            }
        }

        public async Task<ApiResponse<object>> BulkDeleteSpareParts(string ids)
        {
            try
            {
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@OperationType", "BULKDELETE"),
                    SqlParameterHelper.Input("@SearchTerm", ids)
                };

                var dt = await GetDataTableAsync("sp_ManageSpareParts", parameters);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"].ToString();

                    if (success)
                    {
                        return ApiResponse<object>.Ok(null, message);
                    }
                    return ApiResponse<object>.Fail(message);
                }

                return ApiResponse<object>.Fail("Failed to delete spare parts");
            }
            catch (Exception ex)
            {
                return ApiResponse<object>.Fail($"Error deleting spare parts: {ex.Message}");
            }
        }

        public async Task<ApiResponse<List<SparePartDropdown_Model>>> GetSparePartDropdown()
        {
            try
            {
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@OperationType", "GETDROPDOWN")
                };

                var dt = await GetDataTableAsync("sp_ManageSpareParts", parameters);

                if (dt == null || dt.Rows.Count == 0)
                {
                    return ApiResponse<List<SparePartDropdown_Model>>.Ok(new List<SparePartDropdown_Model>(), "No spare parts found");
                }

                var items = dt.Rows.Cast<DataRow>().Select(row => new SparePartDropdown_Model
                {
                    SparePartId = Convert.ToInt32(row["SparePartId"]),
                    PartName = row["PartName"].ToString()!,
                    PartNumber = row["PartNumber"]?.ToString()!,
                    StockQuantity = Convert.ToInt32(row["StockQuantity"]),
                    HsnSac = row.Table.Columns.Contains("HsnSac") && row["HsnSac"] != DBNull.Value ? row["HsnSac"].ToString() : null,
                    GstPercent = DecimalOrNull(row, "GstPercent"),
                    MRP = DecimalOrNull(row, "MRP"),
                    SalesRate = DecimalOrNull(row, "SalesRate")
                }).ToList();

                return ApiResponse<List<SparePartDropdown_Model>>.Ok(items, "Success");
            }
            catch (Exception ex)
            {
                return ApiResponse<List<SparePartDropdown_Model>>.Fail($"Error fetching dropdown: {ex.Message}");
            }
        }

     
    }
}




