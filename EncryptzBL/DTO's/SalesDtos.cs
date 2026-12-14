using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Sales Order (bill) -> Despatch -> Installation complaint -> Warranty
    // =========================================================================

    /// <summary>A customer of the master as the Sales Order screen picks it.</summary>
    public class SalesCustomerDto
    {
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string MobileNumber { get; set; } = string.Empty;
        public string? AlternatePhone { get; set; }
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        public string? Landmark { get; set; }
        public string? GSTIN { get; set; }
        public decimal? Latitude { get; set; }
        public decimal? Longitude { get; set; }
        public int TotalProducts { get; set; }
    }

    /// <summary>A customer that is the same party as a mobile / GSTIN being entered (dbo.sp_Customer_Matches).</summary>
    public class CustomerMatchDto : SalesCustomerDto
    {
        /// <summary>Mobile or GSTIN.</summary>
        public string MatchedOn { get; set; } = string.Empty;
    }

    /// <summary>A row of the Customers screen (dbo.sp_Customer_List).</summary>
    public class CustomerListDto : SalesCustomerDto
    {
        public int TotalOrders { get; set; }
        public int TotalComplaints { get; set; }
        public DateTime? CreatedAt { get; set; }
        public int TotalCount { get; set; }
    }

    // ---- customer history (dbo.sp_Customer_History) ----
    public class CustomerHistoryQuotationDto
    {
        public int QuotationId { get; set; }
        public int LeadId { get; set; }
        public string QuotationNo { get; set; } = string.Empty;
        public int RevisionNo { get; set; }
        public DateTime? QuoteDate { get; set; }
        public DateTime? ValidUntil { get; set; }
        public decimal GrandTotal { get; set; }
        public string Status { get; set; } = string.Empty;
        public int? SalesOrderId { get; set; }
        public string? SalesOrderNo { get; set; }
        public DateTime? CreatedAt { get; set; }
    }

    public class CustomerHistoryOrderDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime? OrderDate { get; set; }
        public decimal GrandTotal { get; set; }
        public string Status { get; set; } = string.Empty;
        public DateTime? CreatedAt { get; set; }
    }

    public class CustomerHistoryComplaintDto
    {
        public int ComplaintId { get; set; }
        public string? ComplaintNumber { get; set; }
        public string? Subject { get; set; }
        public string? NatureOfJob { get; set; }
        public DateTime? ComplaintDate { get; set; }
        public DateTime? ClosedAt { get; set; }
        public string? StatusName { get; set; }
        public string? ProductName { get; set; }
        /// <summary>The technicians of the complaint, comma separated; null when none is assigned.</summary>
        public string? TechnicianNames { get; set; }
    }

    /// <summary>What a customer has done: quotations, sales orders and complaints (latest 200 of each).</summary>
    public class CustomerHistoryDto
    {
        public int CustomerId { get; set; }
        public List<CustomerHistoryQuotationDto> Quotations { get; set; } = new();
        public List<CustomerHistoryOrderDto> Orders { get; set; } = new();
        public List<CustomerHistoryComplaintDto> Complaints { get; set; } = new();
        public int TotalQuotations { get; set; }
        public int TotalOrders { get; set; }
        public int TotalComplaints { get; set; }
    }

    /// <summary>A row of a bulk customer upload, as read from the file.</summary>
    public class CustomerImportRowDto
    {
        public int RowNumber { get; set; }
        public string? CustomerName { get; set; }
        public string? MobileNumber { get; set; }
        public string? AlternatePhone { get; set; }
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? Landmark { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        public string? GSTIN { get; set; }
    }

    public class CustomerImportRequestDto
    {
        /// <summary>False: only check the rows and say what each would do. True: save them.</summary>
        public bool Apply { get; set; }
        public List<CustomerImportRowDto> Rows { get; set; } = new();
    }

    public class CustomerImportRowResultDto
    {
        public int RowNumber { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string MobileNumber { get; set; } = string.Empty;
        /// <summary>New, Update or Error.</summary>
        public string Action { get; set; } = string.Empty;
        public int? CustomerId { get; set; }
        /// <summary>The name stored now, for a row that updates an existing customer.</summary>
        public string? ExistingName { get; set; }
        public string? Message { get; set; }
    }

    public class CustomerImportResultDto
    {
        public bool Applied { get; set; }
        public int NewCount { get; set; }
        public int UpdateCount { get; set; }
        public int ErrorCount { get; set; }
        public List<CustomerImportRowResultDto> Rows { get; set; } = new();
    }

    /// <summary>Create / update a customer of the master from the bill.</summary>
    public class TransporterDto
    {
        public int TransporterId { get; set; }
        public string TransporterName { get; set; } = string.Empty;
        public string ContactPerson { get; set; } = string.Empty;
        public string Mobile { get; set; } = string.Empty;
        public string GSTIN { get; set; } = string.Empty;
        public string Address { get; set; } = string.Empty;
        public bool IsActive { get; set; } = true;
    }

    public class SalesCustomerSaveDto
    {
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string MobileNumber { get; set; } = string.Empty;
        public string? AlternatePhone { get; set; }
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        public string? Landmark { get; set; }
        public string? GSTIN { get; set; }
        public decimal? Latitude { get; set; }
        public decimal? Longitude { get; set; }
    }

    public class SalesCustomerSaveResultDto
    {
        public int CustomerId { get; set; }
        public bool IsNew { get; set; }
        public SalesCustomerDto? Customer { get; set; }
    }

    /// <summary>One bill line as the screen sends it (amounts are recomputed by the proc).</summary>
    public class SalesOrderItemSaveDto
    {
        public int SalesOrderItemId { get; set; }
        public int? ProductMasterId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string? HsnSac { get; set; }
        public int Qty { get; set; } = 1;
        public decimal Rate { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal GstPercent { get; set; } = 18;
        public int WarrantyMonths { get; set; } = 12;
    }

    public class SalesOrderSaveDto
    {
        public int SalesOrderId { get; set; }
        public DateTime OrderDate { get; set; } = DateTime.Today;
        public int CustomerId { get; set; }
        public string? PaymentMode { get; set; }
        public DateTime? PaymentDueDate { get; set; }
        public string? ReferenceNo { get; set; }
        public string? ContactNumber { get; set; }
        public string? GSTIN { get; set; }
        public string? BillingAddress { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        /// <summary>Where the goods go, when not to the billing address (43_Delivery_Address.sql); empty = none.</summary>
        public string? DeliveryAddress { get; set; }
        public bool IsInterState { get; set; }
        /// <summary>The rates include GST (41_Sales_Order_Prices_Incl_Gst.sql); otherwise GST is added to them.</summary>
        public bool PricesIncludeGst { get; set; }
        public string? Notes { get; set; }
        public string? Terms { get; set; }
        public string? WarrantyText { get; set; }
        public List<SalesOrderItemSaveDto> Items { get; set; } = new();
    }

    /// <summary>The step a sales order is moved to: Sales Confirmed or Billed.</summary>
    public class SalesOrderStatusDto
    {
        public string? Status { get; set; }
    }

    public class SalesOrderSaveResultDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
    }

    public class SalesOrderFilterDto
    {
        public string? SearchTerm { get; set; }
        public string? Status { get; set; }
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;
    }

    /// <summary>A sales order with no invoice PDF attached yet (Sales › Pending Invoices, 49_Pending_Invoices.sql).</summary>
    public class PendingInvoiceDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? ReferenceNo { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? City { get; set; }
        public decimal GrandTotal { get; set; }
        public int LineCount { get; set; }
        /// <summary>Days since the order date.</summary>
        public int DaysWaiting { get; set; }
        /// <summary>The order was reopened: its old invoice is kept as "Invoice (replaced)".</summary>
        public bool InvoiceReplaced { get; set; }
        public int TotalCount { get; set; }
    }

    public class SalesOrderListDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? PaymentMode { get; set; }
        public string? ReferenceNo { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? City { get; set; }
        public decimal SubTotal { get; set; }
        public decimal DiscountTotal { get; set; }
        public decimal CGST { get; set; }
        public decimal SGST { get; set; }
        public decimal IGST { get; set; }
        public decimal GrandTotal { get; set; }
        public int LineCount { get; set; }
        public int? TotalQty { get; set; }
        public int? DespatchId { get; set; }
        public string? DespatchNo { get; set; }
        public DateTime? DespatchDate { get; set; }
        public int? InstallationComplaintId { get; set; }
        public string? InstallationComplaintNo { get; set; }
        public string? InstallationStatus { get; set; }
        public DateTime CreatedAt { get; set; }
        /// <summary>The accepted quotation of the lead the order was converted from (51_Sales_Order_Search_Quotation.sql).</summary>
        public string? QuotationNo { get; set; }
        public int? QuotationRevision { get; set; }
        public int TotalCount { get; set; }
    }

    public class SalesOrderHeaderDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? PaymentMode { get; set; }
        public DateTime? PaymentDueDate { get; set; }
        public string? ReferenceNo { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? CustomerEmail { get; set; }
        public string? ContactNumber { get; set; }
        public string? GSTIN { get; set; }
        public string? BillingAddress { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        /// <summary>Where the goods go; null when none, or before 43_Delivery_Address.sql.</summary>
        public string? DeliveryAddress { get; set; }
        public bool IsInterState { get; set; }
        /// <summary>The rates include GST; false (GST added) before 41_Sales_Order_Prices_Incl_Gst.sql.</summary>
        public bool PricesIncludeGst { get; set; }
        public string? Notes { get; set; }
        public string Terms { get; set; } = string.Empty;
        public string WarrantyText { get; set; } = string.Empty;
        public decimal SubTotal { get; set; }
        public decimal DiscountTotal { get; set; }
        public decimal TaxableTotal { get; set; }
        public decimal CGST { get; set; }
        public decimal SGST { get; set; }
        public decimal IGST { get; set; }
        public decimal GrandTotal { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class SalesOrderItemDto
    {
        public int SalesOrderItemId { get; set; }
        public int SalesOrderId { get; set; }
        public int? ProductMasterId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public string? Category { get; set; }
        public string? HsnSac { get; set; }
        public int Qty { get; set; }
        public decimal Rate { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal GstPercent { get; set; }
        public decimal TaxableAmount { get; set; }
        public decimal GstAmount { get; set; }
        public decimal LineTotal { get; set; }
        public int WarrantyMonths { get; set; }
        public string? ProductDescription { get; set; }
        public decimal? Mrp { get; set; }
        public int DespatchedQty { get; set; }
        public string? SerialNumbers { get; set; }
        public DateTime? WarrantyStartDate { get; set; }
        public DateTime? WarrantyEndDate { get; set; }
    }

    public class DespatchSummaryDto
    {
        public int DespatchId { get; set; }
        public string DespatchNo { get; set; } = string.Empty;
        public DateTime DespatchDate { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactNumber { get; set; }
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? DriverName { get; set; }
        public string? DriverPhone { get; set; }
        public string? TrackingNo { get; set; }
        public string? DespatchMode { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public string? Remarks { get; set; }
        public string Status { get; set; } = string.Empty;
        public int? InstallationComplaintId { get; set; }
        public string? InstallationComplaintNo { get; set; }
        public string? InstallationStatus { get; set; }
        public string? InstallationStatusColor { get; set; }
        public string? AssignedTechnicians { get; set; }
        public DateTime CreatedAt { get; set; }
        /// <summary>When, why and by whom it was cancelled (59_Cancel_Despatch.sql); null while it stands.</summary>
        public DateTime? CancelledAt { get; set; }
        public string? CancelReason { get; set; }
        public string? CancelledByName { get; set; }
    }

    public class SalesOrderDetailDto
    {
        public SalesOrderHeaderDto Order { get; set; } = new();
        public List<SalesOrderItemDto> Items { get; set; } = new();
        public List<DespatchSummaryDto> Despatches { get; set; } = new();
    }

    /// <summary>One unit to despatch: the bill line and its serial number.</summary>
    public class DespatchUnitDto
    {
        public int SalesOrderItemId { get; set; }
        public string? SerialNumber { get; set; }
    }

    public class DespatchCreateDto
    {
        public int SalesOrderId { get; set; }
        public DateTime? DespatchDate { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactNumber { get; set; }
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? DriverName { get; set; }
        public string? DriverPhone { get; set; }
        public string? TrackingNo { get; set; }
        public string? DespatchMode { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public string? Remarks { get; set; }
        /// <summary>Create the "New Installation" complaint for the dashboard (default true).</summary>
        public bool CreateInstallationComplaint { get; set; } = true;
        public string? Priority { get; set; } = "Medium";
        public DateTime? PreferredDate { get; set; }
        public List<DespatchUnitDto> Units { get; set; } = new();
    }

    public class DespatchCreateResultDto
    {
        public int DespatchId { get; set; }
        public string DespatchNo { get; set; } = string.Empty;
        public int? ComplaintId { get; set; }
        public string? ComplaintNumber { get; set; }
    }

    /// <summary>Why a despatch is cancelled (required).</summary>
    public class DespatchCancelDto
    {
        public string? Reason { get; set; }
    }

    /// <summary>Whether a despatch can be cancelled, and every reason when it cannot.</summary>
    public class DespatchCancelResultDto
    {
        public bool Allowed { get; set; }
        public List<string> Reasons { get; set; } = new();
    }

    public class DespatchFilterDto
    {
        /// <summary>Cancelled, or anything else for the despatches that stand.</summary>
        public string? Status { get; set; }
        public string? SearchTerm { get; set; }
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;
    }

    /// <summary>Spare and repaired parts in the single Despatch screen (script 25).</summary>
    public class ServiceDespatchFilterDto
    {
        /// <summary>Pending, Despatched or Cancelled.</summary>
        public string? Stage { get; set; } = "Pending";
        /// <summary>Spare, Repair, or empty for both.</summary>
        public string? SourceType { get; set; }
        public string? SearchTerm { get; set; }
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;
    }

    public class ServiceDespatchListDto
    {
        public string SourceType { get; set; } = string.Empty;
        public int SourceId { get; set; }
        public int? ComplaintId { get; set; }
        public string? ComplaintNumber { get; set; }
        public string? PartName { get; set; }
        public string? PartReference { get; set; }
        public int Quantity { get; set; }
        public string? UrgencyLevel { get; set; }
        public string? Status { get; set; }
        public string? TechnicianName { get; set; }
        public string? CustomerName { get; set; }
        public string? CustomerMobile { get; set; }
        public DateTime? ReadyAt { get; set; }
        public int? ServiceDespatchId { get; set; }
        public string? DespatchNo { get; set; }
        public DateTime? DespatchDate { get; set; }
        public string? DespatchMode { get; set; }
        public string? ReferenceNo { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? DriverName { get; set; }
        public string? DriverPhone { get; set; }
        public string? Remarks { get; set; }
        public decimal? UnitPrice { get; set; }
        public int? StockQuantity { get; set; }
        public string? RequestNotes { get; set; }
        public string? StatusNotes { get; set; }
        public DateTime? RequestedAt { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? ApprovedByName { get; set; }
        public string? ComplaintSubject { get; set; }
        public string? ProductName { get; set; }
        public string? ProductSerial { get; set; }
        public string? CustomerAddress { get; set; }
        public string? CustomerCity { get; set; }
        public string? TechnicianMobile { get; set; }
        public DateTime? DespatchedAt { get; set; }
        public string? DespatchedByName { get; set; }
        public bool AddedLater { get; set; }
        /// <summary>When, why and by whom it was cancelled (59_Cancel_Despatch.sql); null while it stands.</summary>
        public DateTime? CancelledAt { get; set; }
        public string? CancelReason { get; set; }
        public string? CancelledByName { get; set; }
        /// <summary>Cancelling a despatch is switched on (Settings › Sales).</summary>
        public bool CancelEnabled { get; set; }
        public int TotalCount { get; set; }
    }

    public class ServiceDespatchCreateDto
    {
        public string? SourceType { get; set; }
        public int SourceId { get; set; }
        public DateTime? DespatchDate { get; set; }
        public string? DespatchMode { get; set; }
        public string? ReferenceNo { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? DriverName { get; set; }
        public string? DriverPhone { get; set; }
        public string? Remarks { get; set; }
    }

    /// <summary>The missing mode and reference of an older sales despatch.</summary>
    public class DespatchDetailsDto
    {
        public string? DespatchMode { get; set; }
        public string? ReferenceNo { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? DriverName { get; set; }
        public string? DriverPhone { get; set; }
    }

    public class ServiceDespatchResultDto
    {
        public int ServiceDespatchId { get; set; }
        public string DespatchNo { get; set; } = string.Empty;
    }

    public class DespatchListDto
    {
        public int DespatchId { get; set; }
        public string DespatchNo { get; set; } = string.Empty;
        public DateTime DespatchDate { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? TransporterName { get; set; }
        public string? VehicleNo { get; set; }
        public string? TrackingNo { get; set; }
        public string? DespatchMode { get; set; }
        public DateTime? ReferenceDate { get; set; }
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public decimal GrandTotal { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? City { get; set; }
        public int UnitCount { get; set; }
        public DateTime? WarrantyEndDate { get; set; }
        public string? WarrantyStatus { get; set; }
        public int? InstallationComplaintId { get; set; }
        public string? InstallationComplaintNo { get; set; }
        public string? InstallationStatus { get; set; }
        public string? InstallationStatusColor { get; set; }
        public string? AssignedTechnicians { get; set; }
        public DateTime CreatedAt { get; set; }
        /// <summary>When, why and by whom it was cancelled (59_Cancel_Despatch.sql); null while it stands.</summary>
        public DateTime? CancelledAt { get; set; }
        public string? CancelReason { get; set; }
        public string? CancelledByName { get; set; }
        public int TotalCount { get; set; }
    }

    public class DespatchHeaderDto : DespatchSummaryDto
    {
        public int SalesOrderId { get; set; }
        public string OrderNo { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public decimal GrandTotal { get; set; }
        public string? PaymentMode { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? CustomerEmail { get; set; }
        /// <summary>The bill's billing address, shown beside the delivery address; null before 43_Delivery_Address.sql.</summary>
        public string? BillingAddress { get; set; }
        /// <summary>Cancelling a despatch is switched on (Settings › Sales).</summary>
        public bool CancelEnabled { get; set; }
        /// <summary>Cancelled: the despatch the bill went out with afterwards.</summary>
        public int? LaterDespatchId { get; set; }
        public string? LaterDespatchNo { get; set; }
    }

    public class DespatchUnitDetailDto
    {
        public int DespatchItemId { get; set; }
        public int SalesOrderItemId { get; set; }
        public int? ProductId { get; set; }
        public string SerialNumber { get; set; } = string.Empty;
        public string ProductName { get; set; } = string.Empty;
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public string? Category { get; set; }
        public string? HsnSac { get; set; }
        public int WarrantyMonths { get; set; }
        public DateTime? WarrantyStartDate { get; set; }
        public DateTime? WarrantyEndDate { get; set; }
        public string? WarrantyStatus { get; set; }
        public int? WarrantyDaysLeft { get; set; }
    }

    public class DespatchDetailDto
    {
        public DespatchHeaderDto Despatch { get; set; } = new();
        public List<DespatchUnitDetailDto> Units { get; set; } = new();
    }

    /// <summary>A PDF attached to a bill, from the Sales Order or the Despatch screen.</summary>
    public class SalesDocumentDto
    {
        public int DocumentId { get; set; }
        public int SalesOrderId { get; set; }
        public int? DespatchId { get; set; }
        public string? DespatchNo { get; set; }
        public string DocumentType { get; set; } = string.Empty;
        public string FileName { get; set; } = string.Empty;
        public int FileSize { get; set; }
        public DateTime UploadedAt { get; set; }
        public string? UploadedByName { get; set; }
    }

    public sealed record SalesDocumentFile(string FileName, byte[] Content);

    /// <summary>A unit of the installed base with its warranty and complaint history.</summary>
    public class WarrantyLookupDto
    {
        public int ProductId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string SerialNumber { get; set; } = string.Empty;
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public string? Category { get; set; }
        public DateTime? PurchaseDate { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        public string WarrantyStatus { get; set; } = string.Empty;
        public int? WarrantyDaysLeft { get; set; }
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerMobile { get; set; }
        public string? City { get; set; }
        /// <summary>Where the unit was delivered: its own, else its despatch's (43_Delivery_Address.sql).</summary>
        public string? DeliveryAddress { get; set; }
        public int? SalesOrderId { get; set; }
        public string? OrderNo { get; set; }
        public DateTime? OrderDate { get; set; }
        public int? DespatchId { get; set; }
        public string? DespatchNo { get; set; }
        public DateTime? DespatchDate { get; set; }
        public DateTime? WarrantyStartDate { get; set; }
        public int? WarrantyMonths { get; set; }
        public int TotalComplaints { get; set; }
        public int OpenComplaints { get; set; }
        public string? LastComplaintNo { get; set; }
        public string? LastComplaintStatus { get; set; }
        public DateTime? LastComplaintAt { get; set; }
        public string? LastComplaintType { get; set; }
        public int TotalCount { get; set; }
    }

    public class WarrantyLookupFilterDto
    {
        public string? Search { get; set; }
        public int? CustomerId { get; set; }
        /// <summary>true = in warranty only, false = expired / no warranty only, null = all.</summary>
        public bool? OnlyActive { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;
    }
}
