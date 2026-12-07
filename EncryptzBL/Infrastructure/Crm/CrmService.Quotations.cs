using System.Data;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using EncryptzBL.Common;
using EncryptzBL.Common.Crm;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Crm
{
    public sealed partial class CrmService
    {
        private const string QuotationNotFound = "Quotation not found";
        private const string DeliveryAddressNotInstalled = "A delivery address on a quotation needs script 43 (43_Delivery_Address.sql) in this company database.";
        private const string OptionalItemsNotInstalled = "Additional parts on a quotation need script 39 (39_Quotation_Optional_Items.sql) in this company database.";

        // the lines go to crm.sp_Quotation_Save as camelCase JSON (the OPENJSON paths of 14_CRM.sql)
        private static readonly JsonSerializerOptions ItemsJsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

        public Task<ApiResponse<int>> SaveQuotation(int userId, bool isManager, int companyId, QuotationSaveDto dto)
            => Guard(async () =>
            {
                var problem = CrmRules.QuotationProblem(dto);
                if (problem != null) return ApiResponse<int>.Fail(problem);
                if (dto.LeadId <= 0) return ApiResponse<int>.Fail(LeadNotFound);

                if (dto.QuotationId > 0)
                {
                    var existing = await ReadQuotation(userId, isManager, companyId, dto.QuotationId);
                    if (existing == null || existing.LeadId != dto.LeadId) return ApiResponse<int>.Fail(QuotationNotFound);
                    var editProblem = CrmRules.QuotationEditProblem(existing.Status);
                    if (editProblem != null) return ApiResponse<int>.Fail(editProblem);
                }

                // the amounts of every line and the totals are worked out here, as the Sales Order screen does
                var t = CrmRules.Totals(dto.Items, dto.IsInterState, dto.PricesIncludeGst);
                var itemsJson = JsonSerializer.Serialize(dto.Items, ItemsJsonOptions);

                var parameters = new List<Microsoft.Data.SqlClient.SqlParameter>
                {
                    In("@CompanyId", companyId), In("@QuotationId", dto.QuotationId), In("@LeadId", dto.LeadId), In("@UserId", userId),
                    In("@IsManager", isManager), In("@LocationId", LocationId), In("@QuoteDate", dto.QuoteDate.Date),
                    In("@ValidUntil", dto.ValidUntil?.Date), In("@IsInterState", dto.IsInterState), In("@SubTotal", t.SubTotal),
                    In("@DiscountTotal", t.DiscountTotal), In("@TaxableTotal", t.TaxableTotal), In("@CGST", t.CGST), In("@SGST", t.SGST),
                    In("@IGST", t.IGST), In("@GrandTotal", t.GrandTotal), In("@Terms", dto.Terms), In("@ReferenceNo", dto.ReferenceNo),
                    In("@PaymentDueDate", dto.PaymentDueDate?.Date), In("@CustomerGstin", dto.CustomerGstin),
                    In("@PricesIncludeGst", dto.PricesIncludeGst), In("@WarrantyText", dto.WarrantyText), In("@ItemsJson", itemsJson)
                };
                // the delivery address goes only when there is one (43_Delivery_Address.sql): left out, the procedure saves none,
                // so a company database without script 43 saves a quotation without one as before
                if (!string.IsNullOrEmpty(dto.DeliveryAddress)) parameters.Add(In("@DeliveryAddress", dto.DeliveryAddress));
                System.Data.DataTable dt;
                try
                {
                    // the additional parts go only when sent, so a page without them keeps the quotation's list
                    dt = await GetDataTableAsync("crm.sp_Quotation_Save", (dto.OptionalItems == null
                        ? parameters : parameters.Append(In("@OptionalItems", dto.OptionalItems))).ToArray());
                }
                catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number == 8144 && !string.IsNullOrEmpty(dto.DeliveryAddress))
                {
                    return ApiResponse<int>.Fail(DeliveryAddressNotInstalled);
                }
                catch (Microsoft.Data.SqlClient.SqlException e) when (e.Number == 8144 && dto.OptionalItems != null)
                {
                    // a company database without script 39 has no list: an empty one saves as before
                    if (dto.OptionalItems.Length > 0) return ApiResponse<int>.Fail(OptionalItemsNotInstalled);
                    dt = await GetDataTableAsync("crm.sp_Quotation_Save", parameters.ToArray());
                }
                var saved = Answer(dt);
                if (saved.Success)
                {
                    var customerId = await LinkCustomer(userId, isManager, companyId, dto.LeadId, dto.CustomerGstin);
                    // a GSTIN given on the quotation goes to the customer master too (not when another customer has it)
                    if (customerId is > 0 && !string.IsNullOrWhiteSpace(dto.CustomerGstin))
                    {
                        var note = await _sales.UpdateCustomerFromSales(customerId.Value, null, dto.CustomerGstin);
                        if (!string.IsNullOrEmpty(note)) saved.Message = (saved.Message + " " + note).Trim();
                    }
                }
                return ToResponse(saved);
            });

        /// <summary>
        /// The new customer of a new quotation: saved as a lead, and at once in the customer master (the customer with
        /// the same mobile when there is one, else a new one), so the customer is in Customers even before the quotation
        /// is saved. A failure of the customer master never fails the lead.
        /// </summary>
        public Task<ApiResponse<int>> SaveQuotationCustomer(int userId, bool isManager, int companyId, LeadSaveDto dto)
            => Guard(async () =>
            {
                dto.LeadId = 0;
                // a quotation's new customer may have no mobile yet (47_Mobile_Optional_Sales.sql)
                var saved = await SaveLead(userId, isManager, companyId, dto, mobileOptional: true);
                if (saved.Success && saved.Data > 0) await LinkCustomer(userId, isManager, companyId, saved.Data, null);
                return saved;
            });

        /// <summary>
        /// The quotation's customer goes into the customer master now, so it is one reusable party for the sales order,
        /// repeat supplies and Service: the customer with the same mobile or GSTIN when there is one, else a new one.
        /// Linked once per lead (crm.sp_Lead_SetCustomer); a failure here never fails the quotation.
        /// Returns the lead's customer (already linked or linked now), or null.
        /// </summary>
        private async Task<int?> LinkCustomer(int userId, bool isManager, int companyId, int leadId, string? gstin)
        {
            try
            {
                var lead = await ReadLeadRow(userId, isManager, companyId, leadId);
                if (lead == null) return null;
                if (lead.CustomerId is > 0) return lead.CustomerId;

                var customerId = (await _sales.CustomerMatches(lead.Mobile, gstin)).FirstOrDefault()?.CustomerId;
                if (customerId == null)
                {
                    var made = await _sales.SaveCustomer(new SalesCustomerSaveDto
                    {
                        CustomerName = lead.ContactName, MobileNumber = lead.Mobile, Email = lead.Email, Address = lead.Address,
                        City = lead.City, State = lead.State, PinCode = lead.PinCode, Landmark = lead.Landmark, GSTIN = gstin
                    });
                    if (!made.Success || made.Data == null)
                    {
                        _logger.LogWarning("CRM: the customer of lead {LeadId} could not be saved with its quotation: {Message}", leadId, made.Message);
                        return null;
                    }
                    customerId = made.Data.CustomerId;
                }

                await GetDataTableAsync("crm.sp_Lead_SetCustomer", new[]
                {
                    In("@CompanyId", companyId), In("@LeadId", leadId), In("@UserId", userId), In("@IsManager", isManager),
                    In("@LocationId", LocationId), In("@CustomerId", customerId)
                });
                return customerId;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "CRM: the customer of lead {LeadId} could not be linked with its quotation", leadId);
                return null;
            }
        }

        public Task<ApiResponse<QuotationDto>> GetQuotation(int userId, bool isManager, int companyId, int quotationId)
            => Guard(async () =>
            {
                var q = await ReadQuotation(userId, isManager, companyId, quotationId);
                return q == null ? ApiResponse<QuotationDto>.Fail(QuotationNotFound) : ApiResponse<QuotationDto>.Ok(q);
            });

        public Task<ApiResponse<NeighboursDto>> GetQuotationNeighbours(int userId, bool isManager, int companyId, int quotationId)
            => Guard(async () =>
            {
                var dt = await GetDataTableAsync("crm.sp_Quotation_Neighbours", new[]
                {
                    In("@CompanyId", companyId), In("@UserId", userId), In("@IsManager", isManager),
                    In("@LocationId", LocationId), In("@QuotationId", Math.Max(0, quotationId))
                });
                var n = dt.Rows.Count > 0 ? dt.ToList<NeighboursDto>().First() : new NeighboursDto();
                return ApiResponse<NeighboursDto>.Ok(n);
            });

        private async Task<QuotationDto?> ReadQuotation(int userId, bool isManager, int companyId, int quotationId)
        {
            var ds = await GetDataSetAsync("crm.sp_Quotation_Get", new[]
            {
                In("@CompanyId", companyId), In("@QuotationId", quotationId), In("@UserId", userId),
                In("@IsManager", isManager), In("@LocationId", LocationId)
            });
            if (ds.Tables.Count == 0) return null;

            var q = ds.Tables[0].ToList<QuotationDto>().FirstOrDefault();
            if (q == null) return null;
            if (ds.Tables.Count > 1) q.Items = ds.Tables[1].ToList<QuotationItemDto>();
            return q;
        }

        public Task<ApiResponse<int>> ReviseQuotation(int userId, bool isManager, int companyId, int quotationId)
            => Guard(async () =>
            {
                var dt = await GetDataTableAsync("crm.sp_Quotation_Revise", new[]
                {
                    In("@CompanyId", companyId), In("@QuotationId", quotationId), In("@UserId", userId),
                    In("@IsManager", isManager), In("@LocationId", LocationId)
                });
                return ToResponse(Answer(dt));
            });

        private const string CustomerEditNotInstalled = "Changing the customer on a quotation needs script 50 (50_Quotation_Customer_Edit.sql) in this company database.";

        public Task<ApiResponse<int>> UpdateQuotationCustomer(int userId, bool isManager, int companyId, int quotationId, QuotationCustomerDto dto)
            => Guard(async () =>
            {
                var problem = CrmRules.QuotationCustomerProblem(dto);
                if (problem != null) return ApiResponse<int>.Fail(problem);
                // the caller must see the quotation (own or, for a manager, the branch's)
                var q = quotationId > 0 ? await ReadQuotation(userId, isManager, companyId, quotationId) : null;
                if (q == null) return ApiResponse<int>.Fail("Quotation not found");

                try
                {
                    Task<System.Data.DataTable> Update() => GetDataTableAsync("crm.sp_Quotation_UpdateCustomer", new[]
                    {
                        In("@CompanyId", companyId), In("@QuotationId", quotationId), In("@UserId", userId),
                        In("@LocationId", LocationId), In("@ContactName", dto.ContactName), In("@Mobile", dto.Mobile),
                        In("@Email", dto.Email), In("@Address", dto.Address), In("@City", dto.City),
                        In("@State", dto.State), In("@PinCode", dto.PinCode)
                    });
                    var answer = Answer(await Update());
                    // a lead not yet in the customer master (an older quotation): it gets its customer now, from the new
                    // details, and that customer gets them too
                    var lead = answer.Success ? await ReadLeadRow(userId, isManager, companyId, q.LeadId) : null;
                    if (lead != null && lead.CustomerId is not > 0
                        && await LinkCustomer(userId, isManager, companyId, q.LeadId, q.CustomerGstin) is > 0)
                        answer = Answer(await Update());
                    return ToResponse(answer);
                }
                catch (SqlException e) when (e.Number == 2812)
                {
                    return ApiResponse<int>.Fail(CustomerEditNotInstalled);
                }
            });

        public Task<ApiResponse<int>> SetQuotationStatus(int userId, bool isManager, int companyId, int quotationId, string status)
            => Guard(async () =>
            {
                // crm.sp_Quotation_SetStatus also moves the lead to Quotation in the same transaction when it is earlier in the
                // flow (CrmRules.AutoStatusAfterQuoteSent), so the quotation and the lead never disagree
                var dt = await GetDataTableAsync("crm.sp_Quotation_SetStatus", new[]
                {
                    In("@CompanyId", companyId), In("@QuotationId", quotationId), In("@UserId", userId),
                    In("@IsManager", isManager), In("@LocationId", LocationId), In("@Status", (status ?? "").Trim())
                });
                return ToResponse(Answer(dt));
            });

        /// <summary>
        /// Products of the product master; <paramref name="kind"/> "all" adds the spare parts among them (one list by name),
        /// "spares" gives the spare parts only (up to 500, for a screen that filters them itself).
        /// </summary>
        public Task<ApiResponse<List<CrmProductDto>>> SearchProducts(int userId, bool isManager, int companyId, string? term, string? category = null, int? top = null, string? kind = null)
            => Guard(async () =>
            {
                var search = string.IsNullOrWhiteSpace(term) ? null : term.Trim();
                var list = new List<CrmProductDto>();
                if (kind != CrmRules.ProductKindSpares)
                {
                    var dt = await GetDataTableAsync("crm.sp_Product_Search", new[]
                    {
                        In("@CompanyId", companyId), In("@Search", search), In("@Top", Math.Clamp(top ?? 20, 1, 100)),
                        In("@Category", string.IsNullOrWhiteSpace(category) ? null : category.Trim())
                    });
                    list.AddRange(dt.ToList<CrmProductDto>());
                }
                // a category picks products; spare parts have none
                if (kind == CrmRules.ProductKindSpares)
                    list.AddRange(await SparePartsForSale(search, Math.Clamp(top ?? 500, 1, 500)));
                else if (kind == CrmRules.ProductKindAll && string.IsNullOrWhiteSpace(category))
                    list = CrmRules.ByName(list, await SparePartsForSale(search, Math.Clamp(top ?? 20, 1, 100)));   // spare parts among the products, by name
                return ApiResponse<List<CrmProductDto>>.Ok(list);
            });

        /// <summary>Active spare parts as product rows (dbo.sp_SparePart_ForSale); none before 45_Spare_Parts_On_Sales.sql.</summary>
        private async Task<List<CrmProductDto>> SparePartsForSale(string? search, int top)
        {
            try
            {
                var dt = await GetDataTableAsync("dbo.sp_SparePart_ForSale", new[] { In("@Search", search), In("@Top", top) });
                return dt.ToList<CrmProductDto>();
            }
            catch (SqlException e) when (e.Number == 2812)
            {
                return new List<CrmProductDto>();
            }
        }

        public Task<ApiResponse<List<string>>> GetProductCategories(int userId, bool isManager, int companyId)
            => Guard(async () =>
            {
                var dt = await GetDataTableAsync("crm.sp_Product_Categories", new[] { In("@CompanyId", companyId) });
                var list = dt.Rows.Cast<System.Data.DataRow>().Select(r => Convert.ToString(r["Category"]) ?? "")
                    .Where(s => s.Length > 0).ToList();
                return ApiResponse<List<string>>.Ok(list);
            });

        public Task<ApiResponse<PagedResult<QuotationListRowDto>>> GetQuotations(int userId, bool isManager, int companyId, QuotationFilterDto f)
            => Guard(async () =>
            {
                f ??= new QuotationFilterDto();
                if (f.From.HasValue && f.To.HasValue && f.From.Value.Date > f.To.Value.Date)
                    return ApiResponse<PagedResult<QuotationListRowDto>>.Fail("The From date is after the To date");
                var page = f.Page < 1 ? 1 : f.Page;
                var size = f.PageSize < 1 ? 25 : Math.Min(f.PageSize, 200);

                var dt = await GetDataTableAsync("crm.sp_Quotation_List", new[]
                {
                    In("@CompanyId", companyId), In("@UserId", userId), In("@IsManager", isManager), In("@LocationId", LocationId),
                    In("@Search", f.Search), In("@Status", f.Status), In("@From", f.From?.Date), In("@To", f.To?.Date),
                    In("@Page", page), In("@PageSize", size)
                });

                var items = dt.ToList<QuotationListRowDto>();
                var total = items.Count > 0 ? items[0].TotalCount : 0;
                var pages = total == 0 ? 0 : (int)Math.Ceiling(total / (double)size);
                return ApiResponse<PagedResult<QuotationListRowDto>>.Ok(new PagedResult<QuotationListRowDto>(items, total, page, size, pages), "Success", total);
            });

        /// <summary>Quotations per status for the list's status tabs: the list's filters except the status (crm.sp_Quotation_StatusCounts).</summary>
        public Task<ApiResponse<List<LeadStatusCountDto>>> GetQuotationStatusCounts(int userId, bool isManager, int companyId, QuotationFilterDto f)
            => Guard(async () =>
            {
                f ??= new QuotationFilterDto();
                if (f.From.HasValue && f.To.HasValue && f.From.Value.Date > f.To.Value.Date)
                    return ApiResponse<List<LeadStatusCountDto>>.Fail("The From date is after the To date");

                var dt = await GetDataTableAsync("crm.sp_Quotation_StatusCounts", new[]
                {
                    In("@CompanyId", companyId), In("@UserId", userId), In("@IsManager", isManager), In("@LocationId", LocationId),
                    In("@Search", f.Search), In("@From", f.From?.Date), In("@To", f.To?.Date)
                });
                return ApiResponse<List<LeadStatusCountDto>>.Ok(dt.ToList<LeadStatusCountDto>());
            });
    }
}
