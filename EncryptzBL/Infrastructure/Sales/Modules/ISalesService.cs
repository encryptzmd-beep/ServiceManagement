using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Sales.Modules
{
    /// <summary>
    /// Sales Order (bill) -> Despatch -> "New Installation" complaint -> warranty of the
    /// customer's installed base. Procs: 09_Sales_Order_Despatch.sql.
    /// </summary>
    public interface ISalesService
    {
        // customer master (from the bill)
        Task<List<SalesCustomerDto>> SearchCustomers(string? searchTerm, int top = 50);
        /// <summary>Saves a customer; one with the same mobile or GSTIN already in the master is updated, never made twice.</summary>
        Task<ApiResponse<SalesCustomerSaveResultDto>> SaveCustomer(SalesCustomerSaveDto dto);
        /// <summary>The Customers screen: searched and paged, with each party's orders, complaints and products.</summary>
        Task<PagedResult<CustomerListDto>> ListCustomers(string? search, int pageNumber, int pageSize);
        Task<ApiResponse<CustomerHistoryDto>> CustomerHistory(int customerId);
        /// <summary>The customers that are the same party as this mobile / GSTIN: the warning before a new customer is made.</summary>
        Task<List<CustomerMatchDto>> CustomerMatches(string? mobile, string? gstin, int? excludeCustomerId = null);
        /// <summary>The mobile / GSTIN of a sales order or quotation onto its customer master row; the note of what was not taken.</summary>
        Task<string> UpdateCustomerFromSales(int customerId, string? mobile, string? gstin);
        /// <summary>Bulk upload: checks every row (Apply false) or saves them (Apply true); a match is overwritten with the file's values.</summary>
        Task<ApiResponse<CustomerImportResultDto>> ImportCustomers(CustomerImportRequestDto req);
        Task<List<TransporterDto>> GetTransporters(bool includeInactive);
        Task<ApiResponse<int>> SaveTransporter(TransporterDto dto);

        // sales order
        Task<string> GetNextOrderNumber();
        /// <summary>
        /// Saves a sales order. A new one starts as <paramref name="initialStatus"/>: Sales Order, or Sales Confirmed
        /// for a CRM convert. It is never taken from the request, so no client can save an order as Billed.
        /// </summary>
        Task<ApiResponse<SalesOrderSaveResultDto>> SaveOrder(SalesOrderSaveDto dto, int userId, string initialStatus = EncryptzBL.Common.Sales.SalesOrderStatus.Order);
        /// <summary>Sales Order → Sales Confirmed → Billed (Billed needs an Invoice PDF attached).</summary>
        Task<ApiResponse> SetOrderStatus(int salesOrderId, string? status, int userId);
        Task<ApiResponse> CancelOrder(int salesOrderId, int userId);
        /// <summary>A billed order not despatched goes back to Sales Confirmed to be changed (48_Change_Before_Despatch.sql).</summary>
        Task<ApiResponse> ReopenOrder(int salesOrderId, int userId);
        /// <summary>Previous / next sales order (0 = from a new one).</summary>
        Task<ApiResponse<NeighboursDto>> GetOrderNeighbours(int salesOrderId);
        Task<PagedResult<SalesOrderListDto>> GetOrders(SalesOrderFilterDto filter);
        /// <summary>Sales orders with no invoice PDF attached yet, oldest first (status and dates of the filter are not used).</summary>
        Task<PagedResult<PendingInvoiceDto>> GetPendingInvoices(SalesOrderFilterDto filter);
        Task<ApiResponse<SalesOrderDetailDto>> GetOrder(int salesOrderId);

        // despatch
        Task<ApiResponse<DespatchCreateResultDto>> CreateDespatch(DespatchCreateDto dto, int userId);
        Task<PagedResult<DespatchListDto>> GetDespatches(DespatchFilterDto filter);
        Task<ApiResponse<DespatchDetailDto>> GetDespatch(int despatchId);

        // spare and repaired parts in the same Despatch screen (script 25)
        Task<ApiResponse<PagedResult<ServiceDespatchListDto>>> GetServiceDespatches(ServiceDespatchFilterDto filter);
        Task<ApiResponse<ServiceDespatchResultDto>> CreateServiceDespatch(ServiceDespatchCreateDto dto, int userId);
        /// <summary>The missing mode and reference of an older despatch; what is recorded is never changed.</summary>
        Task<ApiResponse> AddServiceDespatchDetails(ServiceDespatchCreateDto dto, int userId);
        Task<ApiResponse> AddDespatchDetails(int despatchId, DespatchDetailsDto dto, int userId);

        // cancelling a despatch saved by mistake (59_Cancel_Despatch.sql)
        /// <summary>Changes nothing: Data says whether the despatch can be cancelled, and every reason when it cannot.</summary>
        Task<ApiResponse<DespatchCancelResultDto>> CheckCancelDespatch(int despatchId);
        Task<ApiResponse<DespatchCancelResultDto>> CancelDespatch(int despatchId, DespatchCancelDto dto, int userId);
        Task<ApiResponse<DespatchCancelResultDto>> CheckCancelServiceDespatch(int serviceDespatchId);
        Task<ApiResponse<DespatchCancelResultDto>> CancelServiceDespatch(int serviceDespatchId, DespatchCancelDto dto, int userId);

        // documents of a bill (PDF), shared by the Sales Order and Despatch screens
        Task<ApiResponse<List<SalesDocumentDto>>> GetDocuments(int salesOrderId);
        Task<ApiResponse<int>> SaveDocument(int salesOrderId, int? despatchId, string? documentType, string? fileName, byte[] content, int userId);
        Task<ApiResponse<SalesDocumentFile>> GetDocumentFile(int documentId);
        Task<ApiResponse> DeleteDocument(int documentId, int userId);

        // warranty
        Task<PagedResult<WarrantyLookupDto>> WarrantyLookup(WarrantyLookupFilterDto filter);
    }
}
