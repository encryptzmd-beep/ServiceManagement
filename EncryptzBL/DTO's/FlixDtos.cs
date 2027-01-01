using EncryptzBL.Common.Tenant;
using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Text;

namespace EncryptzBL.DTO_s
{


    // --- AUTH ---
    public class OtpRequestDto
    {
        public string MobileNumber { get; set; } = string.Empty;
    }

    public class OtpValidateDto
    {
        public string MobileNumber { get; set; } = string.Empty;
        public string OtpCode { get; set; } = string.Empty;
    }

    public class LoginRequestDto
    {
        public string Email { get; set; } = string.Empty;
        public string Password { get; set; } = string.Empty;
    }

    public class LoginResponseDto
    {
        public string Token { get; set; } = string.Empty;
        public string FullName { get; set; } = string.Empty;
        public string Role { get; set; } = string.Empty;
        public int UserId { get; set; }
        public int? technicianId { get; set; } 
        public string mobileNumber { get; set; } = string.Empty;
        public string Email { get; set; } = null!;
        public List<MenuDto> Menus { get; set; } = new();

        // Scope currently baked into the token (Company -> Module -> Branch).
        // ProjectId / ProjectKey are the tenant scope id and tenant key: the names are
        // kept for the deployed UI.
        public int CompanyId { get; set; }
        public int ProjectId { get; set; }
        public string ProjectKey { get; set; } = string.Empty;
        public string ModuleKey { get; set; } = string.Empty;

        /// <summary>Name of the selected company (MainDB.Companies) shown in the header.</summary>
        public string CompanyName { get; set; } = string.Empty;

        /// <summary>Global role Admin: may open Platform Admin for every company.</summary>
        public bool IsPlatformAdmin { get; set; }
        /// <summary>The user's lifelong ID as it is shown: EZ-XXXX-XXXX-XXXX ('' when the database has none).</summary>
        public string IndividualId { get; set; } = "";
        public int LocationId { get; set; }
        /// <summary>Set in a support session (MainDB 55): the UI shows it in a strip and keeps the tab apart.</summary>
        public SupportSessionInfo? Support { get; set; }
    }

    public class SupportSessionInfo
    {
        /// <summary>ReadOnly or Full.</summary>
        public string Mode { get; set; } = "";
        public DateTime EndsAt { get; set; }
        public string PlatformUserName { get; set; } = "";
        /// <summary>The administrator who gave the access: the session works with their rights.</summary>
        public string ActingAs { get; set; } = "";
    }

    public class ProjectDto
    {
        public int ProjectId { get; set; }
        public int CompanyId { get; set; }
        public string ProjectName { get; set; } = string.Empty;
        public string ProjectKey { get; set; } = string.Empty;
    }

    public class CustomerTenantProjectDto
    {
        public string CompanyName { get; set; } = string.Empty;
        public string ProjectName { get; set; } = string.Empty;
        public string ProjectKey { get; set; } = string.Empty;
    }

    public class LocationDto
    {
        public int LocationId { get; set; }
        public string LocationName { get; set; } = string.Empty;
        public string? LocationCode { get; set; }
        public string? City { get; set; }
    }

    /// <summary>One module of the catalogue as a user sees it inside a company.</summary>
    public class ModuleDto
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = string.Empty;
        public string ModuleName { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public string Icon { get; set; } = string.Empty;
        public int SortOrder { get; set; }
        /// <summary>Available | NotSubscribed | NoAccess | ComingSoon</summary>
        public string State { get; set; } = string.Empty;
        /// <summary>Category of the application ('' when none).</summary>
        public string Family { get; set; } = string.Empty;

        public static ModuleDto From(int moduleId, string moduleKey, string moduleName, string description,
            string icon, int sortOrder, bool companyEnabled, bool userGranted, string? roleInCompany,
            bool isReleased = true, string family = "")
        {
            return new ModuleDto
            {
                ModuleId = moduleId,
                ModuleKey = moduleKey,
                ModuleName = moduleName,
                Description = description,
                Icon = icon,
                SortOrder = sortOrder,
                Family = family,
                State = ModuleAccess.Evaluate(companyEnabled, userGranted, roleInCompany, isReleased).ToString()
            };
        }
    }

    /// <summary>A personal application: open to every user, without a company.</summary>
    public class PersonalAppDto
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = string.Empty;
        public string ModuleName { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public string Icon { get; set; } = string.Empty;
        public string Family { get; set; } = string.Empty;
        /// <summary>Where the UI opens it ('' while it is not built).</summary>
        public string RoutePath { get; set; } = string.Empty;
        public int SortOrder { get; set; }
        /// <summary>False = "Coming soon".</summary>
        public bool IsReleased { get; set; }
    }

    public class SetScopeRequestDto
    {
        public int UserId { get; set; }
        public int CompanyId { get; set; }
        /// <summary>Module to open. Empty = SERVICE (the deployed UI does not send it).</summary>
        public string ModuleKey { get; set; } = string.Empty;
        /// <summary>Ignored: projects no longer exist. Still sent by the deployed UI.</summary>
        public int ProjectId { get; set; }
        public int LocationId { get; set; }
    }

    public class RegisterDto
    {
        public string FullName { get; set; } = string.Empty;
        public string Email { get; set; } = string.Empty;
        public string MobileNumber { get; set; } = string.Empty;
        public string Password { get; set; } = string.Empty;
        public int RoleId { get; set; }
    }

    public class EmailOtpRequestDto
    {
        public string Email { get; set; } = string.Empty;
        public bool CustomerPortal { get; set; }
    }

    /// <summary>Checks a registration e-mail verification code.</summary>
    public sealed record EmailOtpVerificationRequestDto(string Email, string Code);

    /// <summary>Asks for a registration SMS code to a mobile number.</summary>
    public sealed record MobileOtpRequestDto(string MobileNumber, bool CustomerPortal = false);

    /// <summary>Checks a registration SMS code.</summary>
    public sealed record MobileOtpVerificationRequestDto(string MobileNumber, string Code);

    /// <summary>What the account-creation pages must ask for (read before the form is filled).</summary>
    public class RegistrationOptionsDto
    {
        /// <summary>true = the mobile number must be verified by SMS (Platform Admin setting RegistrationMobileOtp).</summary>
        public bool MobileOtp { get; set; }
        /// <summary>The Google OAuth client id for "Continue with Google"; empty = Google sign-in is off (MainDB 61).</summary>
        public string GoogleClientId { get; set; } = string.Empty;
        /// <summary>true = a new Google account may skip the SMS code and verify the mobile later (MainDB 63).</summary>
        public bool GoogleVerifyLater { get; set; }
    }

    /// <summary>The mobile of the signed-in person: NeedsVerify = made with "Skip, verify later" and not proved yet.</summary>
    public class MobileStatusDto
    {
        public string MobileNumber { get; set; } = string.Empty;
        public bool NeedsVerify { get; set; }
    }

    /// <summary>The SMS code that proves the signed-in person's own mobile number.</summary>
    public sealed record MyMobileCodeDto(string Code);

    /// <summary>Asked by the Create Account page before a code is sent: e-mail and mobile to check.</summary>
    public class RegistrationCheckDto
    {
        public string? Email { get; set; }
        public string? MobileNumber { get; set; }
    }

    /// <summary>true = already on an account (the mobile in any spelling), MainDB 62.</summary>
    public class RegistrationCheckResultDto
    {
        public bool EmailTaken { get; set; }
        public bool MobileTaken { get; set; }
    }

    // --- MENU ---
    public class MenuDto
    {
        public int MenuId { get; set; }

        public string MenuName { get; set; } = string.Empty;

        public string? MenuPath { get; set; }

        public string? Icon { get; set; }

        public int? ParentMenuId { get; set; }

        public int SortOrder { get; set; }

        public bool CanView { get; set; }

        public bool CanCreate { get; set; }

        public bool CanEdit { get; set; }

        public bool CanDelete { get; set; }

        public List<MenuDto> Children { get; set; } = new();
    }
    public class MenuDto_new
    {
        public int MenuId { get; set; }

        public string MenuName { get; set; } = string.Empty;

        public string? MenuPath { get; set; }

        public string? Icon { get; set; }

        public int? ParentMenuId { get; set; }

        public int SortOrder { get; set; }

        public bool CanView { get; set; }

        public bool CanCreate { get; set; }

        public bool CanEdit { get; set; }

        public bool CanDelete { get; set; }

        public List<MenuDto> Children { get; set; } = new();
    }
    // --- COMPLAINT IMAGES ---
    public class ComplaintImageItemDto
    {
        public int ImageId { get; set; }
        public string? ImagePath { get; set; }
        public string? ImageData { get; set; }
        public string? ImageName { get; set; }
        public string? ContentType { get; set; }
        public string? ImageType { get; set; }
        public DateTime? UploadedAt { get; set; }
        public string? UploadedByName { get; set; }
    }

    // --- CUSTOMER ---
    public class CustomerDto
    {
        public int CustomerId { get; set; }
        public int UserId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string FullName { get; set; } = string.Empty;
        public string? Email { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        public string? AlternatePhone { get; set; }
        public string MobileNumber { get; set; } = string.Empty;
    }

    public class CustomerCreateDto
    {
        public string CustomerName { get; set; } = string.Empty;
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        public string? AlternatePhone { get; set; }
    }

    public class CustomerForgotPasswordDto
    {
        public string Email { get; set; } = string.Empty;
    }

    public class CustomerResetPasswordDto
    {
        public string Email { get; set; } = string.Empty;
        public string OtpCode { get; set; } = string.Empty;
        public string NewPassword { get; set; } = string.Empty;
    }

    // --- PRODUCT ---
    public class ProductDto
    {
        public int ProductId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string SerialNumber { get; set; } = string.Empty;
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public DateTime? PurchaseDate { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        public List<ProductImageDto> Images { get; set; } = new();
    }

    public class ProductCreateDto
    {
        public string ProductName { get; set; } = string.Empty;
        public string SerialNumber { get; set; } = string.Empty;
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public DateTime? PurchaseDate { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
    }

    public class ProductImageDto
    {
        public int ImageId { get; set; }
        public string ImageType { get; set; } = string.Empty;
        public string ImagePath { get; set; } = string.Empty;
        public DateTime UploadedAt { get; set; }
        public int ProductId { get; internal set; }
    }

    // --- COMPLAINT ---
    public class ComplaintDto
    {
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public string? Description { get; set; }
        public string Priority { get; set; } = string.Empty;
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string ProductName { get; set; } = string.Empty;
        public string SerialNumber { get; set; } = string.Empty;
        public DateTime? SLADeadline { get; set; }
        public bool IsSLABreached { get; set; }
        public bool IsCustomerConfirmed { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public List<ComplaintImageDto> Images { get; set; } = new();
        public List<ComplaintTimelineDto> Timeline { get; set; } = new();
        public List<TechnicianAssignmentDto> Assignments { get; set; } = new();
    }

    public class ComplaintCreateDto
    {
        public int ProductId { get; set; }
        public string Subject { get; set; } = string.Empty;
        public string? Description { get; set; }
        public string Priority { get; set; } = string.Empty;

        // ✅ Add these
        public decimal? Latitude { get; set; }
        public decimal? Longitude { get; set; }
        public string? LocationAddress { get; set; }
        public string? PickedLocation { get; set; }
    }
    /// <summary>A row of dbo.ComplaintStatuses. The ids differ between tenant databases: look them up, never hardcode them.</summary>
    public class ComplaintStatusDto
    {
        public int StatusId { get; set; }
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public int SortOrder { get; set; }
    }

    public class ComplaintUpdateStatusDto
    {
        public int StatusId { get; set; }
        public string? Remarks { get; set; }
    }

    public class SetHoldDto
    {
        public string? Reason { get; set; }
    }

    /// <summary>Cancel a ticket: a reason, and a yes when work has already started.</summary>
    public class CancelTicketDto
    {
        public string? Reason { get; set; }
        public bool ConfirmWorkStarted { get; set; }
    }

    /// <summary>What cancelling a ticket does (or did): the refusal, the work already on it.</summary>
    public class CancelTicketResult
    {
        public bool Success { get; set; }
        public string Message { get; set; } = "";
        public bool WorkStarted { get; set; }
        public string? DespatchNo { get; set; }
        public string? ComplaintNumber { get; set; }
        public string? Subject { get; set; }
        public string? CustomerName { get; set; }
        public string? StatusName { get; set; }
        public string? Technicians { get; set; }
        public int Visits { get; set; }
        public int Photos { get; set; }
        public int Parts { get; set; }
        public int Payments { get; set; }
    }

    /// <summary>Close from the Tickets list: an optional remark for the timeline.</summary>
    public class CloseTicketDto
    {
        public string? Reason { get; set; }
    }

    public class ComplaintImageDto
    {
        public int ImageId { get; set; }
        public string ImagePath { get; set; } = string.Empty;
        public DateTime UploadedAt { get; set; }
    }

    public class ComplaintTimelineDto
    {
        public int TimelineId { get; set; }
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public string? Remarks { get; set; }
        public string? ActionByName { get; set; }
        public DateTime ActionAt { get; set; }
    }

    public class ComplaintFilterDto
    {
        public int? StatusId { get; set; }
        public string? Priority { get; set; }
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;

        /// <summary>Installation or Service; empty = both.</summary>
        public string? JobType { get; set; }
    }

    /// <summary>The tickets list, with the number of each job type (null: the company database has not run 34_Ticket_Job_Type.sql).</summary>
    public class ComplaintPageDto : PagedResult<ComplaintListDto>
    {
        public ComplaintPageDto(List<ComplaintListDto> items, int totalCount, int pageNumber, int pageSize, int totalPages)
            : base(items, totalCount, pageNumber, pageSize, totalPages) { }

        public int? AllCount { get; set; }
        public int? InstallationCount { get; set; }
        public int? ServiceCount { get; set; }
    }

    public class ComplaintListDto
    {
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public string Priority { get; set; } = string.Empty;
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string ProductName { get; set; } = string.Empty;
        public DateTime? SLADeadline { get; set; }
        public bool IsSLABreached { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? AssignedTechnicians { get; set; }
        public string? TechnicianName { get; set; }
        /// <summary>Installation / Repair / ... ("Installation" for complaints created by a despatch).</summary>
        public string? NatureOfJob { get; set; }
        /// <summary>The job is covered by warranty (installation complaints are).</summary>
        public bool IsWarranty { get; set; }
        /// <summary>Warranty end of the product the complaint is about (dbo.Products).</summary>
        public DateTime? WarrantyExpiryDate { get; set; }
        /// <summary>"In Warranty" / "Expired" / "No Warranty"; null when no product is linked.</summary>
        public string? WarrantyStatus { get; set; }
        public int TotalCount { get; set; }
    }

    /// <summary>A complaint in My Complaints of the customer portal.</summary>
    public class MyComplaintDto : ComplaintListDto
    {
        public string? Description { get; set; }
        public string? SerialNumber { get; set; }
        /// <summary>The customer pressed Confirm &amp; Close.</summary>
        public bool IsCustomerConfirmed { get; set; }
        public DateTime? ClosedAt { get; set; }
    }

    /// <summary>One page of the customer's complaints, with the counts of all of them (a cancelled one is in TotalCount only).</summary>
    public class MyComplaintsPage : PagedResult<MyComplaintDto>
    {
        public int OpenCount { get; set; }
        public int ClosedCount { get; set; }

        public MyComplaintsPage() { }
        public MyComplaintsPage(List<CustomerComplaintListDto> rows, int page, int size)
            : base(rows.Select(x => new MyComplaintDto
            {
                ComplaintId = x.ComplaintId,
                ComplaintNumber = x.ComplaintNumber,
                Subject = x.Subject,
                Description = x.Description,
                Priority = x.Priority,
                StatusName = x.StatusName,
                StatusColor = x.StatusColor,
                ProductName = x.ProductName,
                SerialNumber = x.SerialNumber,
                NatureOfJob = x.NatureOfJob,
                IsWarranty = x.IsWarranty,
                WarrantyExpiryDate = x.WarrantyExpiryDate,
                WarrantyStatus = x.WarrantyStatus,
                SLADeadline = x.SLADeadline,
                CreatedAt = x.CreatedAt,
                IsCustomerConfirmed = x.IsCustomerConfirmed,
                ClosedAt = x.ClosedAt,
                TotalCount = x.TotalCount
            }).ToList(), rows.FirstOrDefault()?.TotalCount ?? 0, page, size, 0)
        {
            TotalPages = (int)Math.Ceiling((double)TotalCount / size);
            OpenCount = rows.FirstOrDefault()?.OpenCount ?? 0;
            ClosedCount = rows.FirstOrDefault()?.ClosedCount ?? 0;
        }
    }

    // --- TECHNICIAN ASSIGNMENT ---
    public class TechnicianAssignmentDto
    {
        public int AssignmentId { get; set; }
        public int TechnicianId { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public string AssignmentRole { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public DateTime AssignedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
    }
    public class CompleteAssignmentDto
    {
        public int AssignmentId { get; set; }
        public string? Remarks { get; set; }
    }
    public class AssignTechnicianDto
    {
        public int ComplaintId { get; set; }
        public int TechnicianId { get; set; }
        public string AssignmentRole { get; set; } = string.Empty;
        public string? Priority { get; set; }
        public string? Notes { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
        public int? EstimatedDuration { get; set; }
        public string? TimeSlot { get; set; }
    }
    // UserDto.cs
    public class UserDto
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string MobileNumber { get; set; } = "";
        public int RoleId { get; set; }
        public string RoleName { get; set; } = "";
        public bool IsActive { get; set; } = true;
        public DateTime CreatedAt { get; set; }
    }

    public class RejectJoinRequestDto
    {
        public string? Reason { get; set; }
    }

    public class SaveUserRequest
    {
        public int? UserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string MobileNumber { get; set; } = "";
        public int RoleId { get; set; }
        public bool IsActive { get; set; } = true;
        public string? Password { get; set; }
    }

    // RoleDto.cs
    public class RoleDto
    {
        public int RoleId { get; set; }
        public string RoleName { get; set; } = "";
        public string? Description { get; set; }
        public bool IsActive { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class SaveRoleRequest
    {
        public int? RoleId { get; set; }
        public string RoleName { get; set; } = "";
        public string? Description { get; set; }
        public bool IsActive { get; set; } = true;
    }

    // MenuAccessDto.cs
    public class MenuAccessDto
    {
        public int MenuId { get; set; }
        public string MenuName { get; set; } = "";
        public string? MenuPath { get; set; }
        public int? ParentMenuId { get; set; }
        public int SortOrder { get; set; }
        public bool CanView { get; set; }
        public bool CanCreate { get; set; }
        public bool CanEdit { get; set; }
        public bool CanDelete { get; set; }
        public bool HasAccess { get; set; }
    }

    public class SaveMenuAccessBulkRequest
    {
        public int RoleId { get; set; }
        public List<MenuAccessItem> Items { get; set; } = [];
    }

    public class MenuAccessItem
    {
        public int MenuId { get; set; }
        public bool CanView { get; set; }
        public bool CanCreate { get; set; }
        public bool CanEdit { get; set; }
        public bool CanDelete { get; set; }
    }
    public class AuditLogDto
    {
        public int AuditId { get; set; }
        public string Action { get; set; } = string.Empty;
        public string? OldTechnician { get; set; }
        public string? NewTechnician { get; set; }
        public string? OldRole { get; set; }
        public string? NewRole { get; set; }
        public string? ChangedByName { get; set; }
        public DateTime ChangedAt { get; set; }
        public string? Remarks { get; set; }
    }

    // --- TECHNICIAN ---
    // This DTO already exists in your file, it matches Angular perfectly:
    public class TechnicianDto
    {
        public int TechnicianId { get; set; }    // ← maps to UserId AS TechnicianId
        public string FullName { get; set; } = null!;
        public string? Email { get; set; }
        public string MobileNumber { get; set; } = null!;
        public string? Specialization { get; set; }
        public bool IsAvailable { get; set; }
    }

    public class WorkOrderDto
    {
        public int AssignmentId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public string? NatureOfJob { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerAddress { get; set; }
        public string? CustomerPlace { get; set; }
        public string? LocationName { get; set; }
        public string? LocationAddress { get; set; }
        public string? CustomerPhone { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string? SerialNumber { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        /// <summary>"In Warranty" / "Expired" / "No Warranty"; null when no product is linked.</summary>
        public string? WarrantyStatus { get; set; }
        public bool IsWarranty { get; set; }
        public string AssignmentRole { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public DateTime AssignedAt { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
        public string? Priority { get; set; }
        public string? Notes { get; set; }
        public decimal latitude { get; set; }
        public decimal longitude { get; set; }
    }

    public class ServiceUpdateDto
    {
        public int AssignmentId { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? Remarks { get; set; }
        public string? WorkDone { get; set; }
        public string? PartsUsed { get; set; }
        public string? CustomerFeedback { get; set; }
    }
    public class ServiceImageDto
    {
        public int ComplaintId { get; set; }
        public string ImageType { get; set; } = string.Empty;
    }

    // --- SPARE PARTS ---
    public class SparePartDto
    {
        public int SparePartId { get; set; }
        public string PartName { get; set; } = string.Empty;
        public string? PartNumber { get; set; }
        public int StockQuantity { get; set; }
        public decimal? UnitPrice { get; set; }
    }

    public class SparePartRequestDto
    {
        public int ComplaintId { get; set; }
        public int SparePartId { get; set; }
        public int Quantity { get; set; }
    }

    public class SparePartRequestListDto
    {
        public int RequestId { get; set; }
        public string PartName { get; set; } = string.Empty;
        public int Quantity { get; set; }
        public string Status { get; set; } = string.Empty;
        public DateTime RequestedAt { get; set; }
        public string? ApprovedByName { get; set; }
        public DateTime? ApprovedAt { get; set; }
    }

    // --- WARRANTY ---
    public class WarrantyReturnDto
    {
        public int ReturnId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string PartName { get; set; } = string.Empty;
        public string? OldPartSerialNumber { get; set; }
        public string ReturnStatus { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
    }

    //public class WarrantyReturnCreateDto
    //{
    //    public int ComplaintId { get; set; }
    //    public int SparePartId { get; set; }
    //    public string? OldPartSerialNumber { get; set; }
    //}

    // --- TRACKING ---
    public class CheckInDto
    {
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public string? Address { get; set; }
    }

    public class CheckOutDto
    {
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public string? Address { get; set; }
    }

    public class AttendanceDto
    {
        public int AttendanceId { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public DateTime? CheckInTime { get; set; }
        public string? CheckInAddress { get; set; }
        public DateTime? CheckOutTime { get; set; }
        public string? CheckOutAddress { get; set; }
        public decimal? TotalWorkHours { get; set; }
        public DateOnly AttendanceDate { get; set; }
    }

    public class GeoTrackDto
    {
        public long TrackingId { get; set; }
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public string? Address { get; set; }
        public string EventType { get; set; } = string.Empty;
        public DateTime RecordedAt { get; set; }
        public int? ComplaintId { get; set; }
        public string? ComplaintNumber { get; set; }
        public string? ComplaintSubject { get; set; }
        public string? customerName { get; set; }
    }

    public class SiteArrivalDto
    {
        public int ComplaintId { get; set; }
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public string? Address { get; set; }
    }

    public class TravelReportDto
    {
        public string TechnicianName { get; set; } = string.Empty;
        public DateOnly TravelDate { get; set; }
        public decimal TotalDistanceKm { get; set; }
        public int ServiceVisits { get; set; }
    }

    // --- SCHEDULE ---
    public class ScheduleDto
    {
        public int ScheduleId { get; set; }
        public int TechnicianId { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public DateOnly ScheduledDate { get; set; }
        public TimeOnly TimeSlotStart { get; set; }
        public TimeOnly TimeSlotEnd { get; set; }
        public string Status { get; set; } = string.Empty;
        public bool HasConflict { get; set; }
    }

    //public class ScheduleCreateDto
    //{
    //    public int TechnicianId { get; set; }
    //    public int ComplaintId { get; set; }
    //    public DateOnly ScheduledDate { get; set; }
    //    public TimeOnly TimeSlotStart { get; set; }
    //    public TimeOnly TimeSlotEnd { get; set; }
    //}

    // --- REPORTS ---
    public class DashboardSummaryDto
    {
        public int TotalComplaints { get; set; }
        public int OpenComplaints { get; set; }
        public int ClosedToday { get; set; }
        public int SLABreached { get; set; }
        public int ActiveTechnicians { get; set; }
        public decimal AvgResolutionHours { get; set; }
    }

    public class SLAReportDto
    {
        public int TotalComplaints { get; set; }
        public int WithinSLA { get; set; }
        public int SLABreached { get; set; }
        public decimal SLACompliancePercent { get; set; }
        public List<SLAByPriorityDto> ByPriority { get; set; } = new();
    }

    public class SLAByPriorityDto
    {
        public string Priority { get; set; } = string.Empty;
        public int Total { get; set; }
        public int WithinSLA { get; set; }
        public int Breached { get; set; }
    }

    public class ProductivityReportDto
    {
        public string TechnicianName { get; set; } = string.Empty;
        public int TotalAssignments { get; set; }
        public int Completed { get; set; }
        public decimal TotalWorkHours { get; set; }
        public decimal TotalDistanceKm { get; set; }
        public int SparePartsUsed { get; set; }
    }



    public class PagedResult<T>
    {
        public List<T> Items { get; set; } = new();
        public int TotalCount { get; set; }
        public int PageNumber { get; set; }
        public int PageSize { get; set; }
        public int TotalPages { get; set; }

        public PagedResult() { }

        // ⭐ THIS FIXES YOUR ERROR
        public PagedResult(
            List<T> items,
            int totalCount,
            int pageNumber,
            int pageSize,
            int totalPages)
        {
            Items = items;
            TotalCount = totalCount;
            PageNumber = pageNumber;
            PageSize = pageSize;
            TotalPages = totalPages;
        }
    }


    // --- COMMON ---
    public class ApiResponse
    {
        public bool Success { get; set; }
        public string Message { get; set; } = null!;

        public ApiResponse() { }

        public ApiResponse(bool success, string? message)
        {
            Success = success;
            Message = message!;
        }
    }


    public class DashboardStats
    {
        public int TotalComplaints { get; set; }
        public int NewComplaints { get; set; }
        public int InProgressComplaints { get; set; }
        public int ResolvedComplaints { get; set; }
        public int ClosedComplaints { get; set; }
        public int SLABreached { get; set; }
        public int WarrantyComplaints { get; set; }
        public int AvailableTechnicians { get; set; }
        public int TodaySchedules { get; set; }
        public int PendingReturns { get; set; }
    }

    public class RecentComplaint
    {
        public int ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public DateTime CreatedDate { get; set; }
        public int StatusId { get; set; }
        public int? PriorityId { get; set; }
        public string CustomerName { get; set; } = null!;
        public string TechnicianName { get; set; } = null!;
    }

    public class SLABreachItem
    {
        /// <summary>0 until the company database has script 58.</summary>
        public int ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public DateTime SLADeadline { get; set; }
        public int HoursOverdue { get; set; }
        public string CustomerName { get; set; } = null!;
    }

    public class DashboardResponse
    {
        public DashboardStats Stats { get; set; } = null!;
        public List<RecentComplaint> RecentComplaints { get; set; } = null!;
        public List<SLABreachItem> SLABreaches { get; set; } = null!;
    }

    public class ChartDataPoint
    {
        public DateTime Date { get; set; }
        public int Count { get; set; }
    }

    public class StatusCount
    {
        public int StatusId { get; set; }
        public int Count { get; set; }
    }

    public class DashboardChartData
    {
        public List<ChartDataPoint> ComplaintsByDate { get; set; } = null!;
        public List<StatusCount> ComplaintsByStatus { get; set; } = null!;
        public List<StatusCount> ComplaintsByPriority { get; set; } = null!;
    }


    public class TechnicianListItem
    {
        public int TechnicianId { get; set; }           // ✅ maps to "UserId AS TechnicianId"
        public string FullName { get; set; } = null!;
        public string Email { get; set; } = null!;
        public string MobileNumber { get; set; } = null!;        // ✅ maps to "MobileNumber"
        public string Specialization { get; set; } = null!;
        public int AvailabilityStatus { get; set; }
        public bool IsActive { get; set; }
        public int ProfileId { get; set; }
        public string EmployeeCode { get; set; } = null!;
        public int ExperienceYears { get; set; }
        public decimal Rating { get; set; }
        public int TotalCompletedJobs { get; set; }
        public int MaxDailyAssignments { get; set; }
        public DateTime JoinDate { get; set; }
        public decimal? CurrentLatitude { get; set; }
        public decimal? CurrentLongitude { get; set; }
        public DateTime? LastLocationUpdate { get; set; }
        public int TodayAssignments { get; set; }
        public int ActiveComplaints { get; set; }
        public int TotalCount { get; set; }
        /// <summary>False for a technician added without an email (37_Technician_Without_Login.sql): no login, the back office works their jobs.</summary>
        public bool HasLogin { get; set; } = true;
    }

    public class TechnicianDetail : TechnicianListItem
    {
        public string ProfileImage { get; set; } = null!;
        public string CertificationDetails { get; set; } = null!;
        public int TotalAssigned { get; set; }
        public int TotalResolved { get; set; }
        public double? AvgResolutionHours { get; set; }
        public List<dynamic> Skills { get; set; } = null!;
        public List<ScheduleListItem> RecentSchedules { get; set; } = null!;
    }

    public class TechnicianCreateDto
    {
        public string FullName { get; set; } = null!;
        public string? Email { get; set; }
        public string MobileNumber { get; set; } = null!;
        public string Specialization { get; set; } = null!;
        public int ExperienceYears { get; set; }
        public string? CertificationDetails { get; set; }
        public int MaxDailyAssignments { get; set; } = 5;
        public DateTime? JoinDate { get; set; }
    }



    //public class TechnicianCreateDto
    //{
    //    public int UserId { get; set; }
    //    public string EmployeeCode { get; set; }
    //    public string Specialization { get; set; }
    //    public int ExperienceYears { get; set; }
    //    public string CertificationDetails { get; set; }
    //    public int MaxDailyAssignments { get; set; } = 5;
    //    public DateTime JoinDate { get; set; }
    //}

    public class TechnicianUpdateDto
    {
        public int ProfileId { get; set; }
        public string Specialization { get; set; } = null!;
        public int ExperienceYears { get; set; }
        /// <summary>Null: keep the saved certification (the Technicians screen does not show it).</summary>
        public string? CertificationDetails { get; set; }
        public int MaxDailyAssignments { get; set; }
        public int AvailabilityStatus { get; set; }
    }

    public class TechnicianFilterDto
    {
        public string? SearchTerm { get; set; }
        public int? StatusFilter { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 10;
        public string SortBy { get; set; } = "FullName";
        public string SortDir { get; set; } = "ASC";
    }


    public class TechnicianScheduleBoardItemDto
    {
        public int ScheduleId { get; set; }

        public string ComplaintNumber { get; set; } = string.Empty;

        public string CustomerName { get; set; } = string.Empty;

        public string City { get; set; } = string.Empty;

        public string Address { get; set; } = string.Empty;

        public decimal? Latitude { get; set; }

        public decimal? Longitude { get; set; }

        public string Landmark { get; set; } = string.Empty;

        public string ProductName { get; set; } = string.Empty;

        public string StartTime { get; set; } = string.Empty;

        public string EndTime { get; set; } = string.Empty;

        public int StatusId { get; set; }

        public string StatusName { get; set; } = string.Empty;

        public string TimeSlot { get; set; } = string.Empty;

        public bool IsFuture { get; set; }

        public bool IsFree { get; set; }
    }

    public class WarrantyReturnListItem
    {
        public int ReturnId { get; set; }
        public string ReturnNo { get; set; } = null!;
        public int ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string ComplaintSubject { get; set; } = null!;
        public int CustomerId { get; set; }
        public string CustomerName { get; set; } = null!;
        public string CustomerPhone { get; set; } = null!;
        public int ProductId { get; set; }
        public string ProductSerialNo { get; set; } = null!;
        public DateTime? WarrantyStartDate { get; set; }
        public DateTime? WarrantyEndDate { get; set; }
        public string ReturnReason { get; set; } = null!;
        public int ReturnType { get; set; }
        public int StatusId { get; set; }
        public int? ApprovedBy { get; set; }
        public DateTime? ApprovedDate { get; set; }
        public DateTime? PickupDate { get; set; }
        public string PickupAddress { get; set; } = null!;
        public string TrackingNumber { get; set; } = null!;
        public string ResolutionNotes { get; set; } = null!;
        public decimal? RefundAmount { get; set; }
        public DateTime CreatedDate { get; set; }
        public int TotalCount { get; set; }
    }



    /// <summary>
    /// Only the complaint, the reason and the type are needed: customer, product and
    /// warranty dates are taken from the complaint when they are not sent.
    /// </summary>
    public class WarrantyReturnCreateDto
    {
        public int ComplaintId { get; set; }
        public int? CustomerId { get; set; }
        public int? ProductId { get; set; }
        public string? ProductSerialNo { get; set; }
        public DateTime? WarrantyStartDate { get; set; }
        public DateTime? WarrantyEndDate { get; set; }
        public string ReturnReason { get; set; } = null!;
        public int ReturnType { get; set; }
        public string? PickupAddress { get; set; }
    }

    public class WarrantyReturnStatusDto
    {
        public int ReturnId { get; set; }
        public int StatusId { get; set; }
        public string ResolutionNotes { get; set; } = null!;
        public string TrackingNumber { get; set; } = null!;
        public decimal? RefundAmount { get; set; }
    }

    public class WarrantyReturnFilterDto
    {
        public string SearchTerm { get; set; } = null!;
        public int? StatusFilter { get; set; }
        public int? ReturnTypeFilter { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 10;
    }



    public class ScheduleListItem
    {
        public int ScheduleId { get; set; }
        public int TechnicianId { get; set; }
        public string TechnicianName { get; set; } = null!;
        public string EmployeeCode { get; set; } = null!;
        public string Specialization { get; set; } = null!;
        public int? ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string ComplaintSubject { get; set; } = null!;
        public int? PriorityId { get; set; }
        public DateTime ScheduleDate { get; set; }
        public TimeSpan StartTime { get; set; }
        public TimeSpan EndTime { get; set; }
        public int TaskType { get; set; }
        public int PriorityLevel { get; set; }
        public int StatusId { get; set; }
        public string CustomerAddress { get; set; } = null!;
        public string CustomerName { get; set; } = null!;
        public string CustomerPhone { get; set; } = null!;
        public int EstimatedDuration { get; set; }
        public int? ActualDuration { get; set; }
        public string Notes { get; set; } = null!;
    }

    public class ScheduleConflictItem
    {
        public int ConflictId { get; set; }
        public int Schedule1Id { get; set; }
        public int Schedule2Id { get; set; }
        public int TechnicianId { get; set; }
        public string TechnicianName { get; set; } = null!;
        public string EmployeeCode { get; set; } = null!;
        public DateTime ConflictDate { get; set; }
        public int ConflictType { get; set; }
        public int Severity { get; set; }
        // null when the assignment has only a time slot, no start / end time
        public TimeSpan? Schedule1Start { get; set; }
        public TimeSpan? Schedule1End { get; set; }
        public int Schedule1Type { get; set; }
        public TimeSpan? Schedule2Start { get; set; }
        public TimeSpan? Schedule2End { get; set; }
        public int Schedule2Type { get; set; }
        public string Complaint1No { get; set; } = null!;
        public string Complaint2No { get; set; } = null!;
        public bool IsResolved { get; set; }
    }

    public class TechnicianScheduleBoardDto
    {
        public int TechnicianId { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public List<TechnicianScheduleBoardItemDto> Items { get; set; } = new();
    }

    public class ScheduleCreateDto
    {
        public int TechnicianId { get; set; }
        public int? ComplaintId { get; set; }
        public DateTime ScheduleDate { get; set; }
        public TimeSpan StartTime { get; set; }
        public TimeSpan EndTime { get; set; }
        public int TaskType { get; set; } = 1;
        public int PriorityLevel { get; set; } = 2;
        public string CustomerAddress { get; set; } = null!;
        public decimal? CustomerLatitude { get; set; }
        public decimal? CustomerLongitude { get; set; }
        public int EstimatedDuration { get; set; } = 60;
        public string Notes { get; set; } = null!;
    }

    public class ScheduleUpdateDto
    {
        public int ScheduleId { get; set; }
        public DateTime ScheduleDate { get; set; }
        public TimeSpan StartTime { get; set; }
        public TimeSpan EndTime { get; set; }
        public int TaskType { get; set; }
        public int PriorityLevel { get; set; }
        public int StatusId { get; set; }
        public string Notes { get; set; } = null!;
    }

    public class ConflictResolveDto
    {
        public int ConflictId { get; set; }
        public string Resolution { get; set; } = null!;
    }



    public class TechnicianLivePosition
    {
        public int TechnicianId { get; set; }
        public string FullName { get; set; } = null!;
        public string EmployeeCode { get; set; } = null!;
        public string Specialization { get; set; } = null!;
        public decimal? CurrentLatitude { get; set; }
        public decimal? CurrentLongitude { get; set; }
        public DateTime? LastLocationUpdate { get; set; }
        public int AvailabilityStatus { get; set; }
        public string CurrentComplaint { get; set; } = null!;
    }

    public class TrackingLogEntry
    {
        public long LogId { get; set; }
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public decimal? Accuracy { get; set; }
        public decimal? Speed { get; set; }
        public int? BatteryLevel { get; set; }
        public DateTime LogTime { get; set; }
    }
    public class SpareRequestAdminDto
    {
        public int RequestId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string ComplaintSubject { get; set; } = string.Empty;
        public int SparePartId { get; set; }
        public string PartName { get; set; } = string.Empty;
        public string? PartNumber { get; set; }
        public int StockQuantity { get; set; }
        /// <summary>false = custom part: no catalog entry, so no stock to check.</summary>
        public bool IsCatalogPart { get; set; }
        public decimal? CatalogUnitPrice { get; set; }
        /// <summary>Cost per unit fixed at approval.</summary>
        public decimal? UnitPrice { get; set; }
        public string? RejectReason { get; set; }
        public int Quantity { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? UrgencyLevel { get; set; }
        public string? Remarks { get; set; }
        public DateTime RequestedAt { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? ApprovedByName { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public int TechnicianId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerPhone { get; set; }
        public int TotalCount { get; set; }
    }

    public class SpareRequestByComplaintDto
    {
        public int RequestId { get; set; }
        public int? SparePartId { get; set; }
        public string PartName { get; set; } = string.Empty;
        public string? PartNumber { get; set; }
        public string? CustomPartName { get; set; }
        public string? CustomPartNumber { get; set; }
        public decimal? UnitPrice { get; set; }
        public string? RejectReason { get; set; }
        public int Quantity { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? UrgencyLevel { get; set; }
        public string? Remarks { get; set; }
        public DateTime RequestedAt { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public DateTime? DispatchedAt { get; set; }
        public string TechnicianName { get; set; } = string.Empty;
        public string? ApprovedByName { get; set; }
    }

    public class SparePartDashboardSummaryDto
    {
        public int TotalRequests { get; set; }
        public int PendingCount { get; set; }
        public int ApprovedCount { get; set; }
        public int DispatchedCount { get; set; }
        public int RejectedCount { get; set; }
        public int UsedCount { get; set; }
        public int CriticalPending { get; set; }
    }

    /// <summary>Outcome of a spare request status change.</summary>
    public class SpareStatusResult : ApiResponse
    {
        public SpareStatusResult(bool success, string message) : base(success, message) { }

        /// <summary>Approval was held back: the catalog part is short of stock. Ask, then resend with ApproveWithoutStock.</summary>
        public bool NeedsStockConfirmation { get; set; }
    }

    public class SpareFilterDto
    {
        public string? Status { get; set; }
        public string? UrgencyLevel { get; set; }
        public int? ComplaintId { get; set; }
        public int PageNumber { get; set; } = 1;
        public int PageSize { get; set; } = 20;
    }

    public class BulkStatusDto
    {
        public List<int> RequestIds { get; set; } = new();
        public string Status { get; set; } = string.Empty;
        /// <summary>Required when Status is Rejected.</summary>
        public string? RejectReason { get; set; }
    }
    public class SparePartRequestCreateDto
    {
        public int ComplaintId { get; set; }
        public int TechnicianId { get; set; }

        public int? SparePartId { get; set; }   // ✅ nullable

        public int Quantity { get; set; } = 1;
        public string UrgencyLevel { get; set; } = "Normal";
        public string? Remarks { get; set; }

        // ✅ NEW (for custom parts)
        public string? CustomPartName { get; set; }
        public string? CustomPartNumber { get; set; }
    }

    /// <summary>What the job card of one assignment prints (dbo.sp_JobCard_Get, 32_Job_Card.sql).</summary>
    public class JobCardDto
    {
        public int AssignmentId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string? Subject { get; set; }
        public string? Description { get; set; }
        public string? NatureOfJob { get; set; }
        public string? ComplaintCategory { get; set; }
        public string? Priority { get; set; }
        public DateTime? SLADeadline { get; set; }
        public DateTime? ComplaintDate { get; set; }
        public DateTime? PreferredDate { get; set; }
        public string? PreferredTimeSlot { get; set; }
        public bool? IsWarranty { get; set; }
        public string? StatusName { get; set; }
        public string? AssignmentRole { get; set; }
        public string? AssignmentStatus { get; set; }
        public DateTime? AssignedAt { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
        public string? TimeSlot { get; set; }
        public int? EstimatedDuration { get; set; }
        public string? Notes { get; set; }
        public string? TechnicianName { get; set; }
        public string? TechnicianMobile { get; set; }
        public string? CustomerName { get; set; }
        public string? CustomerMobile { get; set; }
        public string? CustomerAlternatePhone { get; set; }
        public string? CustomerEmail { get; set; }
        public string? CustomerAddress { get; set; }
        public string? Landmark { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? PinCode { get; set; }
        /// <summary>Where the goods were delivered: the despatch's of an installation, else the unit's (43_Delivery_Address.sql).</summary>
        public string? DeliveryAddress { get; set; }
        /// <summary>The customer's own (billing) address, shown beside the delivery address (43_Delivery_Address.sql).</summary>
        public string? BillingAddress { get; set; }
        public decimal? Latitude { get; set; }
        public decimal? Longitude { get; set; }
        public string? ProductName { get; set; }
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public string? SerialNumber { get; set; }
        public string? ProductCategory { get; set; }
        public DateTime? PurchaseDate { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        /// <summary>Every technician on the complaint (not removed), the primary first.</summary>
        public List<JobCardTechnicianDto> Team { get; set; } = new();
        /// <summary>An installation job: every product of its despatch with the quantity (42_Job_Card_Products.sql); empty otherwise.</summary>
        public List<JobCardProductDto> Products { get; set; } = new();
    }

    public class JobCardProductDto
    {
        public string? ProductName { get; set; }
        public string? Brand { get; set; }
        public string? Model { get; set; }
        public int Qty { get; set; }
        public string? SerialNumbers { get; set; }
    }

    public class JobCardTechnicianDto
    {
        public int AssignmentId { get; set; }
        public string? TechnicianName { get; set; }
        public string? TechnicianMobile { get; set; }
        public string? AssignmentRole { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
    }

    public class WorkOrderDetailDto
    {
        public int AssignmentId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public string? Description { get; set; }
        public string? NatureOfJob { get; set; }
        public string? Priority { get; set; }
        public DateTime? SLADeadline { get; set; }
        public DateTime ComplaintCreatedAt { get; set; }
        public string AssignmentRole { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public DateTime AssignedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
        public int? EstimatedDuration { get; set; }
        public string? TimeSlot { get; set; }
        public string? Notes { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerAddress { get; set; }
        public string? CustomerPhone { get; set; }
        public string? City { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string? SerialNumber { get; set; }
        public string? Brand { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        public bool IsSLABreached { get; set; }
        public decimal? Latitude { get; set; }
        public decimal? Longitude { get; set; }
        public List<WorkOrderTimelineDto> Timeline { get; set; } = new();
        public List<ServiceImageItemDto> Images { get; set; } = new();
        public List<WorkOrderRepairDetailDto> RepairDetails { get; set; } = new();
    }

    public class WorkOrderRepairDetailDto
    {
        public int RepairRequestId { get; set; }
        public string PartName { get; set; } = string.Empty;
        public string? PartSerialNumber { get; set; }
        public string? Notes { get; set; }
        public string Status { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public int ImageCount { get; set; }
    }

    public class WorkOrderTimelineDto
    {
        public int AuditId { get; set; }
        public string Action { get; set; } = string.Empty;
        public string? Remarks { get; set; }
        public DateTime ChangedAt { get; set; }
        public string? ChangedByName { get; set; }
        public string? OldTechnicianName { get; set; }
        public string? NewTechnicianName { get; set; }
        public string? OldRole { get; set; }
        public string? NewRole { get; set; }
    }

    public class ServiceImageItemDto
    {
        public int ImageId { get; set; }
        public string ImageType { get; set; } = string.Empty;
        public string? ImagePath { get; set; }
        public string? ImageData { get; set; }  // base64
        public string? ImageName { get; set; }
        public string? ContentType { get; set; }
        public DateTime UploadedAt { get; set; }
    }

    public class ServiceImageSaveDto
    {
        public int ComplaintId { get; set; }
        public int TechnicianId { get; set; }
        public string ImageType { get; set; } = "Other";
        public string? ImagePath { get; set; }
        public string? ImageData { get; set; }  // base64
        public string? ImageName { get; set; }
        public string? ContentType { get; set; }
    }



    public class TrackingLogDto
    {
        public int TechnicianId { get; set; }
        public decimal Latitude { get; set; }
        public decimal Longitude { get; set; }
        public decimal? Accuracy { get; set; }
        public decimal? Speed { get; set; }
        public int? BatteryLevel { get; set; }
        public Guid? SessionId { get; set; }
    }


    public class CustomerComplaint
    {
        public int ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public string Description { get; set; } = null!;
        public int StatusId { get; set; }
        public int? PriorityId { get; set; }
        public DateTime CreatedDate { get; set; }
        public DateTime? ResolvedDate { get; set; }
        public DateTime? ClosedDate { get; set; }
        public bool IsWarranty { get; set; }
        public string TechnicianName { get; set; } = null!;
        public string TechnicianPhone { get; set; } = null!;
        public int TotalCount { get; set; }
    }

    public class ComplaintTrackingDetail
    {
        public int ComplaintId { get; set; }
        public string ComplaintNo { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public string Description { get; set; } = null!;
        public int StatusId { get; set; }
        public string CustomerName { get; set; } = null!;
        public string TechnicianName { get; set; } = null!;
        public DateTime CreatedDate { get; set; }
        public DateTime? AssignedDate { get; set; }
        public DateTime? ResolvedDate { get; set; }
        public List<StatusHistoryItem> StatusHistory { get; set; } = null!;
    }

    public class StatusHistoryItem
    {
        public int HistoryId { get; set; }
        public int OldStatusId { get; set; }
        public int NewStatusId { get; set; }
        public string ChangedByName { get; set; } = null!;
        public DateTime ChangedDate { get; set; }
        public string Remarks { get; set; } = null!;
    }



    public class ServiceRequestCreateDto
    {
        public int? ProductId { get; set; }
        public int RequestType { get; set; }
        public string Subject { get; set; } = null!;
        public string Description { get; set; } = null!;
        public DateTime? PreferredDate { get; set; }
        public string PreferredTimeSlot { get; set; } = null!;
    }



    public class ComplaintSummaryReport
    {
        public DateTime ReportDate { get; set; }
        public int StatusId { get; set; }
        public int PriorityId { get; set; }
        public int ComplaintCount { get; set; }
        public int WarrantyCount { get; set; }
        public int SLABreached { get; set; }
        public double? AvgResolutionHours { get; set; }
    }
    public class SlaComplianceDto
    {
        public string Priority { get; set; } = string.Empty;
        public int Total { get; set; }
        public int WithinSla { get; set; }
        public int Breached { get; set; }
        /// <summary>null = no complaints in the range (nothing to measure), not 0 %.</summary>
        public decimal? CompliancePercent { get; set; }
        public decimal AvgResolutionHours { get; set; }
        public int SlaTargetHours { get; set; }
    }
    public class TechPerformanceReport
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = null!;
        public string EmployeeCode { get; set; } = null!;
        public string Specialization { get; set; } = null!;
        public int TotalAssigned { get; set; }
        public int Resolved { get; set; }
        public int Closed { get; set; }
        public int SLABreached { get; set; }
        public double? AvgResolutionHours { get; set; }
        public decimal Rating { get; set; }
    }



    public class ReportFilterDto
    {
        public DateTime StartDate { get; set; }
        public DateTime EndDate { get; set; }
        public int? StatusId { get; set; }
        public int? PriorityId { get; set; }
        public int? TechnicianId { get; set; }
    }


    public class SystemSetting
    {
        public int SettingId { get; set; }
        public string SettingKey { get; set; } = null!;
        public string SettingValue { get; set; } = null!;
        public string SettingGroup { get; set; } = null!;
        public string DataType { get; set; } = null!;
        public string Description { get; set; } = null!;
        public bool IsEditable { get; set; }
        public DateTime ModifiedDate { get; set; }
    }



    public class SettingUpdateDto
    {
        public int SettingId { get; set; }
        public string SettingValue { get; set; } = null!;
    }

    public class BulkSettingsUpdateDto
    {
        public List<SettingUpdateDto> Settings { get; set; } = null!;
    }



    public class ApiResponse<T>
    {
        public bool Success { get; set; }
        public string Message { get; set; } = null!;
        public T Data { get; set; } = default!;
        public int? TotalCount { get; set; }

        public static ApiResponse<T> Ok(T? data, string? message = "Success", int? totalCount = null)
            => new() { Success = true, Message = message!, Data = data!, TotalCount = totalCount };

        public static ApiResponse<T> Fail(string? message)
            => new() { Success = false, Message = message! };
    }

    public class PagedResponse<T>
    {
        public List<T> Items { get; set; } = null!;
        public int TotalCount { get; set; }
        public int PageNumber { get; set; }
        public int PageSize { get; set; }
        public int TotalPages => (int)Math.Ceiling((double)TotalCount / PageSize);
    }

    public class UnAssignTechnicianRequest
    {
        public int AssignmentId { get; set; }
        public string? Reason { get; set; }
    }

    // ─── Response Model ──────────────────────────────────────────────────────────
    public class UnAssignTechnicianResponse
    {
        public int Result { get; set; }
        public string Message { get; set; } = string.Empty;

        // Derived helper — true only when SP returns Result = 1
        public bool Success => Result == 1;
    }
    public class ComplaintAutoCompleteDto
    {
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public string CustomerName { get; set; } = null!;
        public string CustomerPhone { get; set; } = null!;
        public string CustomerPlace { get; set; } = null!;
        public string Priority { get; set; } = null!;
        public int StatusId { get; set; }
    }

    public class ActiveAssignmentDto
    {
        public int AssignmentId { get; set; }
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = null!;
        public string ComplaintSubject { get; set; } = null!;
        public string TechnicianName { get; set; } = null!;
        public string AssignmentRole { get; set; } = null!;
        public string Status { get; set; } = null!;
        public DateTime AssignedAt { get; set; }
        public string CustomerName { get; set; } = null!;
        public string CustomerPhone { get; set; } = null!;
        public string? CustomerPlace { get; set; }
        public string? CustomerAddress { get; set; }
        public string? LocationName { get; set; }
        public string? LocationAddress { get; set; }
        public DateTime? ScheduledDate { get; set; }
        public string? StartTime { get; set; }
        public string? EndTime { get; set; }
        public string? Notes { get; set; }
        public string? Priority { get; set; }
        /// <summary>Service or Installation, from the ticket's nature of job; null when not known.</summary>
        public string? JobType { get; set; }
    }

    public class ProductMasterDto
    {
        public int ProductMasterId { get; set; }
        public string ProductName { get; set; } = null!;
        public string Brand { get; set; } = null!;
        public string Category { get; set; } = null!;
        public string Model { get; set; } = null!;
        public string Description { get; set; } = null!;
        public int WarrantyMonths { get; set; }
    }

    public class CustomerComplaintListDto
    {
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public string Description { get; set; } = null!;
        public string Priority { get; set; } = null!;
        public int StatusId { get; set; }
        public DateTime? SLADeadline { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime UpdatedAt { get; set; }
        public string ProductName { get; set; } = null!;
        public string SerialNumber { get; set; } = null!;
        public string Brand { get; set; } = null!;
        public string? NatureOfJob { get; set; }
        public bool IsWarranty { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        public string? WarrantyStatus { get; set; }
        public string TechnicianName { get; set; } = null!;
        public string TechnicianPhone { get; set; } = null!;
        public string AssignmentRole { get; set; } = null!;
        public string AssignmentStatus { get; set; } = null!;
        public string StatusName { get; set; } = string.Empty;
        public string? StatusColor { get; set; }
        public DateTime? AssignedAt { get; set; }
        public bool IsCustomerConfirmed { get; set; }
        public DateTime? ClosedAt { get; set; }
        public int TotalCount { get; set; }
        public int OpenCount { get; set; }
        public int ClosedCount { get; set; }
    }


    public class ComplaintUpdateDto
    {
        public string Subject { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public string Priority { get; set; } = string.Empty;
    }

    public class ComplaintDetailDto
    {
        public int ComplaintId { get; set; }
        public string ComplaintNumber { get; set; } = null!;
        public string Subject { get; set; } = null!;
        public string Description { get; set; } = null!;
        public string Priority { get; set; } = null!;
        public int StatusId { get; set; }
        public DateTime? SLADeadline { get; set; }
        public DateTime CreatedAt { get; set; }
        public bool IsCustomerConfirmed { get; set; }
        public string StatusName { get; set; } = null!;
        public string StatusColor { get; set; } = null!;
        public string ProductName { get; set; } = null!;
        public string SerialNumber { get; set; } = null!;
        public string Brand { get; set; } = null!;
        public string? NatureOfJob { get; set; }
        public bool IsWarranty { get; set; }
        public DateTime? WarrantyExpiryDate { get; set; }
        public string? WarrantyStatus { get; set; }
        public string CustomerName { get; set; } = null!;
        public string MobileNumber { get; set; } = null!;
        public string City { get; set; } = null!;
        public List<AssignedTechDto> Technicians { get; set; } = new();
        public List<TimelineItemDto> Timeline { get; set; } = new();
    }

    public class AssignedTechDto
    {
        public int AssignmentId { get; set; }
        public string AssignmentRole { get; set; } = null!;
        public string Status { get; set; } = null!;
        public DateTime AssignedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
        public string TechnicianName { get; set; } = null!;
        public string TechnicianPhone { get; set; } = null!;
        public string Specialization { get; set; } = null!;
        public decimal Rating { get; set; }
    }

    public class TimelineItemDto
    {
        // status-change shape read by the customer tracking screen
        public int TimelineId { get; set; }
        public string StatusName { get; set; } = null!;
        public string StatusColor { get; set; } = null!;
        public DateTime? ActionAt { get; set; }
        public string ActionByName { get; set; } = null!;

        public int AuditId { get; set; }
        public string Action { get; set; } = null!;
        public string Remarks { get; set; } = null!;
        public DateTime ChangedAt { get; set; }
        public string ChangedByName { get; set; } = null!;
        public string TechnicianName { get; set; } = null!;
        public string NewRole { get; set; } = null!;
    }

    public class ComplaintReplyDto
    {
        public string Message { get; set; } = null!;
    }
    // DTOs/CompanyDtos.cs
   
        public class SelfRegisterDto
        {
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string MobileNumber { get; set; } = null!;
            public string Password { get; set; } = null!;
            public string AadhaarNumber { get; set; } = null!;
            public string EmailOtpCode { get; set; } = string.Empty;
            /// <summary>The SMS code, read only while SMS verification is on; then it may stand in for the e-mail code.</summary>
            public string? MobileOtpCode { get; set; }
            public string? ReferralToken { get; set; }
            public string? InviterKey { get; set; }
        }

        /// <summary>"Continue with Google": the Google ID token (credential) from the Google button.</summary>
        public class GoogleSignInDto
        {
            public string Credential { get; set; } = string.Empty;
        }

        /// <summary>A Google account with an account here signs in (Login); one without gets what to fill in (SignUp).</summary>
        public class GoogleSignInResultDto
        {
            public ExtendedLoginResponseDto? Login { get; set; }
            public GoogleSignUpDto? SignUp { get; set; }
        }

        /// <summary>What Google tells about a new person: shown on Create Account, the e-mail already verified.</summary>
        public class GoogleSignUpDto
        {
            public string FullName { get; set; } = string.Empty;
            public string Email { get; set; } = string.Empty;
        }

        /// <summary>A new account from Google: the credential again, the name (may be edited), the mobile and its SMS code.</summary>
        public class GoogleRegisterDto
        {
            public string Credential { get; set; } = string.Empty;
            public string FullName { get; set; } = string.Empty;
            public string MobileNumber { get; set; } = string.Empty;
            public string? MobileOtpCode { get; set; }
            /// <summary>true = "Skip, verify later": no SMS code (only while GoogleSignUpVerifyLater is on).</summary>
            public bool VerifyLater { get; set; }
            public string? ReferralToken { get; set; }
            public string? InviterKey { get; set; }
        }

        public class CompanyResponseDto
        {
            public int CompanyId { get; set; }
            public string CompanyName { get; set; } = null!;
            public string CompanyCode { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string PhoneNumber { get; set; } = null!;
            public string RoleInCompany { get; set; } = null!;
            public bool IsLinked { get; set; }

            /// <summary>State of the company's database: None | Provisioning | Ready | Failed.</summary>
            public string ProvisionStatus { get; set; } = "None";

            /// <summary>The user created this company and may retry a failed set-up.</summary>
            public bool IsCreator { get; set; }

            public static string StatusFrom(object? value)
            {
                var text = value == null || value == DBNull.Value ? "" : value.ToString()!.Trim();
                return text.Length == 0 ? "None" : text;
            }
        }

    public class SelectCompanyRequestDto
    {
        public int UserId { get; set; }
        public int CompanyId { get; set; }
    }

    public class SelectCompanyResponseDto
        {
            public string Token { get; set; } = null!;
            public string Role { get; set; } = null!;
            public string RedirectUrl { get; set; } = null!;
        }

        public class InviteUserRequestDto
        {
            public string Email { get; set; } = null!;
            public string RoleInCompany { get; set; } = null!;
        public string Remarks { get; set; } = null!;
         public int projectID { get; set; }
    }
    public class AcceptInvitationRequestDto
    {
        public Guid Token { get; set; }
        public int UserId { get; set; }
        public int projectId { get; set; }
    }

    public class CompanyUserResponseDto
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = null!;
        public string Email { get; set; } = null!;
        public string MobileNumber { get; set; } = null!;
        public string RoleInCompany { get; set; } = null!;
        public DateTime AssignedAt { get; set; }
        public string AssignedByName { get; set; } = null!;
    }
    public class ExistingUserCompanyDto
    {
        public int CompanyUserId { get; set; }

        public int CompanyId { get; set; }

        public string CompanyName { get; set; } = string.Empty;

        public string RoleInCompany { get; set; } = string.Empty;
    }
    public class InsertCustomerForExistingUserDto
    {
        public int UserId { get; set; }

        /// <summary>Password of that existing user: proves the caller owns the account.</summary>
        public string? Password { get; set; }

        public int? CompanyId { get; set; }

        public string? Address { get; set; }

        public string? City { get; set; }

        public string? State { get; set; }

        public string? PinCode { get; set; }
    }
    public class InvitationResponseDto
        {
            public int InvitationId { get; set; }
        public int CompanyId { get; set; }
        public int ProjectId { get; set; }
        public string CompanyName { get; set; } = null!;
            public string RoleInCompany { get; set; } = null!;
            public Guid Token { get; set; }
            public DateTime ExpiresAt { get; set; }
            public string InvitedByName { get; set; } = null!;
        }

        public class CheckUserExistsResponseDto
        {
            public bool Exists { get; set; }
            public int? UserId { get; set; }
            public string FullName { get; set; } = null!;
        }

        public class CustomerRegisterDto
        {
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string MobileNumber { get; set; } = null!;
            public string Password { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string EmailOtpCode { get; set; } = string.Empty;
            /// <summary>The SMS code, read only while SMS verification is on; then it may stand in for the e-mail code.</summary>
            public string? MobileOtpCode { get; set; }
        }
    public class CustomerLoginRequestDto
    {
        public string Email { get; set; } = null!;
        public string Password { get; set; } = null!;
    }
    public class CustomerLoginResponseDto
        {
            public int CustomerPortalId { get; set; }
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string Token { get; set; } = null!;
            public string RedirectUrl { get; set; } = null!;
        }

        public class CustomerDashboardDto
        {
            public CustomerProfileDto Profile { get; set; } = null!;
            public List<CustomerMenuDto> Menus { get; set; } = null!;
        }

        public class CustomerProfileDto
        {
            public int CustomerPortalId { get; set; }
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string MobileNumber { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
        }

        public class CustomerMenuDto
        {
            public int MenuId { get; set; }
            public string MenuName { get; set; } = null!;
            public string MenuPath { get; set; } = null!;
            public string Icon { get; set; } = null!;
        }

        // Extended LoginResponseDto to include companies
        public class ExtendedLoginResponseDto : LoginResponseDto
        {
            public List<CompanyResponseDto> Companies { get; set; } = null!;
    }
    public class CreateCompanyDto
    {
        public string CompanyName { get; set; } = null!;
        public string CompanyCode { get; set; } = null!;
        public string Address { get; set; } = null!;
        public string City { get; set; } = null!;
        public string State { get; set; } = null!;
        public string PinCode { get; set; } = null!;
        public string PhoneNumber { get; set; } = null!;
        public string Email { get; set; } = null!;
    }
    public class CompanyUserDetailDto
    {
        public int CompanyUserId { get; set; }
        public int UserId { get; set; }
        public string FullName { get; set; } = null!;
        public string Email { get; set; } = null!;
        public string MobileNumber { get; set; } = null!;
        public string RoleInCompany { get; set; } = null!;
        public DateTime AssignedAt { get; set; }
        public string AssignedBy { get; set; } = null!;
        public bool IsActive { get; set; }
    }

    public class UpdateUserRoleDto
    {
        public int UserId { get; set; }
        public string NewRole { get; set; } = null!;
    }

    public class InvitationDetailDto
    {
        public int InvitationId { get; set; }
        public string Email { get; set; } = null!;
        public string RoleInCompany { get; set; } = null!;
        public string Status { get; set; } = null!;
        public DateTime ExpiresAt { get; set; }
        public DateTime CreatedAt { get; set; }
        public string CreatedByName { get; set; } = null!;
    }

    public class JoinRequestDto
    {
        public int RequestId { get; set; }
        public int UserId { get; set; }
        public string UserName { get; set; } = null!;
        public string UserEmail { get; set; } = null!;
        public string MobileNumber { get; set; } = null!;
        public string RequestedRole { get; set; } = null!;
        public string Remarks { get; set; } = null!;
        public DateTime RequestedAt { get; set; }
        public string Status { get; set; } = null!;
    }

    public class CreateJoinRequestDto
    {
        public int CompanyId { get; set; }
        public string RequestedRole { get; set; } = null!;
        public string Remarks { get; set; } = null!;
    }

    public class CompanyInfoDto
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = null!;
        public string CompanyCode { get; set; } = null!;
        public string City { get; set; } = null!;
        public string UserStatus { get; set; } = null!; // Member, Requested, Available
    }
    // DTOs/CompanyManagementDtos.cs - ADD THESE

    namespace EncryptzBL.DTO_s
    {
        // Existing DTOs...

        public class MyJoinRequestDto
        {
            public int RequestId { get; set; }
            public int CompanyId { get; set; }
            public string CompanyName { get; set; } = null!;
            public string RequestedRole { get; set; } = null!;
            public string Remarks { get; set; } = null!;
            public DateTime RequestedAt { get; set; }
            public string Status { get; set; } = null!;
        }

        public class UpdateUserRoleDto
        {
            public string NewRole { get; set; } = null!;
        }

        public class InviteUserRequestDto
        {
            public string Email { get; set; } = null!;
            public string RoleInCompany { get; set; } = null!;
            public string Remarks { get; set; } = null!;
        }

        public class CreateJoinRequestDto
        {
            public int CompanyId { get; set; }
            public string RequestedRole { get; set; } = null!;
            public string Remarks { get; set; } = null!;
        }

        public class CreateCompanyDto
        {
            public string CompanyName { get; set; } = null!;
            public string CompanyCode { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string State { get; set; } = null!;
            public string PinCode { get; set; } = null!;
            public string PhoneNumber { get; set; } = null!;
            public string Email { get; set; } = null!;
        }
        public class CustomerRegister_Dto
        {
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string MobileNumber { get; set; } = null!;
            public string PasswordHash { get; set; } = null!;
            public string EmailOtpCode { get; set; } = string.Empty;
            /// <summary>The SMS code, read only while SMS verification is on; then it may stand in for the e-mail code.</summary>
            public string? MobileOtpCode { get; set; }
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string State { get; set; } = null!;
            public string PinCode { get; set; } = null!;
            public int? CompanyId { get; set; }
        }

        public class CustomerLogin_Dto
        {
            public string Email { get; set; } = null!;
            public string Password { get; set; } = null!;
        }

        public class CustomerLoginResponse_Dto
        {
            public bool Success { get; set; }
            public string Message { get; set; } = null!;
            public Customer_DTO Customer { get; set; } = null!;
            public List<CustomerMenu_Dto> Menus { get; set; } = null!;
            public string Token { get; set; } = null!;
        }

        public class Customer_DTO
        {
            public int UserId { get; set; }
            public int CustomerId { get; set; }
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string MobileNumber { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string State { get; set; } = null!;
            public string PinCode { get; set; } = null!;
            public decimal? Latitude { get; set; }
            public decimal? Longitude { get; set; }
            public int RoleId { get; set; }
            public string RoleName { get; set; } = null!;
            public bool IsActive { get; set; }
            public int? CompanyId { get; set; }
            public DateTime CreatedAt { get; set; }
            public string PasswordHash { get; set; } = null!;
            public string? alternatePhone { get; set; }
            public string? landmark { get; set; }
        }

        public class CustomerMenu_Dto
        {
            public int MenuId { get; set; }
            public string MenuName { get; set; } = null!;
            public string MenuPath { get; set; } = null!;
            public string Icon { get; set; } = null!;
            public int? ParentMenuId { get; set; }
            public int SortOrder { get; set; }
            public bool CanView { get; set; }
            public bool CanCreate { get; set; }
            public bool CanEdit { get; set; }
            public bool CanDelete { get; set; }
        }

        public class CustomerProfileUpdate_Dto
        {
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string Address { get; set; } = null!;
            public string City { get; set; } = null!;
            public string State { get; set; } = null!;
            public string PinCode { get; set; } = null!;
            public decimal? Latitude { get; set; }
            public decimal? Longitude { get; set; }
            public string? alternatePhone { get; set; }
            public string? landmark { get; set; }
        }

        public class DashboardStats_Dto
        {
            public int TotalComplaints { get; set; }
            public int ActiveComplaints { get; set; }
            public int ResolvedComplaints { get; set; }
            public int TotalProducts { get; set; }
            public int ActiveWarrantyProducts { get; set; }
            public int ExpiredWarrantyProducts { get; set; }
        }

        public class DashboardResponse_Dto
        {
            public DashboardStats_Dto Stats { get; set; } = null!;
            public List<RecentComplaint_Dto> RecentComplaints { get; set; } = null!;
        }

        public class RecentComplaint_Dto
        {
            public int ComplaintId { get; set; }
            public string ComplaintNumber { get; set; } = null!;
            public string Subject { get; set; } = null!;
            public string Priority { get; set; } = null!;
            public int StatusId { get; set; }
            public string StatusName { get; set; } = null!;
            public string StatusColor { get; set; } = null!;
            public DateTime CreatedAt { get; set; }
            public int HoursSinceCreated { get; set; }
            public string AssignedTechnicianName { get; set; } = null!;
        }

        public class Product_Dto
        {
            public int ProductId { get; set; }
            public string ProductName { get; set; } = null!;
            public string SerialNumber { get; set; } = null!;
            public string ModelNumber { get; set; } = null!;
            public string Brand { get; set; } = null!;
            public string Category { get; set; } = null!;
            public DateTime? PurchaseDate { get; set; }
            public DateTime? WarrantyExpiryDate { get; set; }
            public bool IsUnderWarranty { get; set; }
            public bool IsActive { get; set; }
            public int TotalComplaints { get; set; }
        }

        public class ProductCreate_Dto
        {
            public string ProductName { get; set; } = null!;
            public string SerialNumber { get; set; } = null!;
            public string Brand { get; set; } = null!;
            public string Model { get; set; } = null!;
            public DateTime? PurchaseDate { get; set; }
            public DateTime? WarrantyExpiryDate { get; set; }
            public int? ProductMasterId { get; set; }
        }
        // DTO
        public class TechProductivityDto
        {
            public int TechnicianId { get; set; }
            public string TechnicianName { get; set; } = "";
            public string? Specialization { get; set; }
            public int TotalAssignments { get; set; }
            public int CompletedAssignments { get; set; }
            public int PendingAssignments { get; set; }
            public decimal CompletionRate { get; set; }
            public decimal TotalWorkHours { get; set; }
            public decimal AvgResolutionHours { get; set; }
            public decimal TotalDistanceKm { get; set; }
            public int SparePartsUsed { get; set; }
            public decimal CustomerRating { get; set; }
        }
        public class RegisterResponse_Dto
        {
            public bool Success { get; set; }
            public string Message { get; set; } = null!;
            public int? UserId { get; set; }
            public int? CustomerId { get; set; }
            /// <summary>The mobile is a customer already (CustomerClaimRules): what the register page shows; null otherwise.</summary>
            public string? State { get; set; }
            /// <summary>a•••@example.com, only after the SMS code of the mobile was right.</summary>
            public string? MaskedEmail { get; set; }
        }
        public class ProductMaster
        {
            public int ProductMasterId { get; set; }
            public string? ProductCode { get; set; }
            public string? ProductName { get; set; }
            public string? Brand { get; set; }
            public string? Category { get; set; }
            public string? SubCategory { get; set; }
            public string? Model { get; set; }
            public string? Description { get; set; }
            public decimal? MRP { get; set; }
            public string? Org { get; set; }
            public string? PriceChangeStatus { get; set; }
            public DateTime? PriceEffectiveDate { get; set; }
            public int? WarrantyMonths { get; set; }
            public bool IsActive { get; set; }
            public DateTime? CreatedDate { get; set; }
            public DateTime? UpdatedDate { get; set; }
            /// <summary>HSN / SAC code (35_Product_Hsn_Gst.sql); null when not set.</summary>
            public string? HsnSac { get; set; }
            /// <summary>GST rate in percent; null when not set.</summary>
            public decimal? GstPercent { get; set; }
            /// <summary>The rate a bill charges; null = the MRP. The MRP is still printed on the bill.</summary>
            public decimal? SalesRate { get; set; }
        }

        // ProductMasterRequestDto.cs
        public class ProductMasterRequestDto
        {
            public int? ProductMasterId { get; set; }
            public string? ProductCode { get; set; }
            public string? ProductName { get; set; }
            public string? Brand { get; set; }
            public string? Category { get; set; }
            public string? SubCategory { get; set; }
            public string? Model { get; set; }
            public string? Description { get; set; }
            public decimal? MRP { get; set; }
            public string? Org { get; set; }
            public string? PriceChangeStatus { get; set; }
            public DateTime? PriceEffectiveDate { get; set; }
            public int? WarrantyMonths { get; set; }
            public bool? IsActive { get; set; }
            /// <summary>HSN / SAC code: digits only; empty clears it.</summary>
            public string? HsnSac { get; set; }
            /// <summary>GST rate in percent (one of the GST rates in force: CrmRules.GstRates); null when not set.</summary>
            public decimal? GstPercent { get; set; }
            /// <summary>The rate a bill charges; null = the MRP.</summary>
            public decimal? SalesRate { get; set; }
            /// <summary>The product master screen also lists inactive products.</summary>
            public bool IncludeInactive { get; set; }
            public string? SearchTerm { get; set; }
            public int PageNumber { get; set; } = 1;
            public int PageSize { get; set; } = 20;
            public string? SortColumn { get; set; } = "ProductMasterId";
            public string? SortDirection { get; set; } = "DESC";
        }

        // DropdownItemDto.cs
        public class DropdownItemDto
        {
            public string? Value { get; set; }
            public string? Label { get; set; }
        }

        // DropdownDataDto.cs
        public class DropdownDataDto
        {
            public List<DropdownItemDto> Categories { get; set; } = new();
            public List<DropdownItemDto> SubCategories { get; set; } = new();
            public List<DropdownItemDto> Brands { get; set; } = new();
            public List<DropdownItemDto> Orgs { get; set; } = new();
        }

        // PaginatedResult.cs
        public class PaginatedResult<T>
        {
            public List<T> Items { get; set; } = new();
            public int TotalCount { get; set; }
            public int CurrentPage { get; set; }
            public int TotalPages { get; set; }
            public int PageSize { get; set; }
        }
        public class QuickComplaintRequest_Dto
        {
            public string Subject { get; set; } = null!;
            public string Category { get; set; } = null!;
            public string BrandName { get; set; } = null!;
            public string ModelNumber { get; set; } = null!;
            public string Description { get; set; } = null!;
            public decimal? Latitude { get; set; }
            public decimal? Longitude { get; set; }
            public string LocationName { get; set; } = null!;
            public string ImageBase64 { get; set; } = null!;  // Base64 string
            public string ImageName { get; set; } = null!;
            public string ContentType { get; set; } = null!;
        }

        public class PublicQuickComplaintRequest_Dto
        {
            public string MobileNumber { get; set; } = null!;
            public string FullName { get; set; } = null!;
            public string Email { get; set; } = null!;
            public string Subject { get; set; } = null!;
            public string Category { get; set; } = null!;
            public string BrandName { get; set; } = null!;
            public string ModelNumber { get; set; } = null!;
            public string Description { get; set; } = null!;
            public decimal? Latitude { get; set; }
            public decimal? Longitude { get; set; }
            public string LocationName { get; set; } = null!;
            public string ImageBase64 { get; set; } = null!;
            public string ImageName { get; set; } = null!;
            public string ContentType { get; set; } = null!;
            /// <summary>Public page, new customer only: the code sent by SMS (by e-mail when SMS codes are off).</summary>
            public string? Code { get; set; }
        }
        // Models/ComplaintDetailModels.cs - Fixed Version

            // ============================================
            // Request Models - ALL PROPERTIES OPTIONAL
            // ============================================

            public class ManageComplaintRequestModel
            {
                [Required]
                public string OperationType { get; set; } = null!;

                /// <summary>UPDATE_ASSIGNMENT: InProgress (Start) or Completed.</summary>
                public string? AssignmentStatus { get; set; }

                // Common
                public int? ComplaintId { get; set; }
                public int? UserId { get; set; }

                // Complaint fields (all nullable)
                public string Subject { get; set; } = null!;
                public string Description { get; set; } = null!;
                public string NatureOfJob { get; set; } = null!;
                public string Priority { get; set; } = null!;
                public string Category { get; set; } = null!;
                public string BrandName { get; set; } = null!;
                public string ModelNumber { get; set; } = null!;
                public DateTime? PreferredDate { get; set; }
                public string PreferredTimeSlot { get; set; } = null!;
                public decimal? Latitude { get; set; }
                public decimal? Longitude { get; set; }
                public string LocationAddress { get; set; } = null!;
                public string LocationName { get; set; } = null!;

                // Customer fields (all nullable)
                public int? CustomerId { get; set; }
                public string CustomerName { get; set; } = null!;
                public string CustomerEmail { get; set; } = null!;
                public string CustomerMobile { get; set; } = null!;
                public string AlternatePhone { get; set; } = null!;
                public string CustomerAddress { get; set; } = null!;
                public string City { get; set; } = null!;
                public string State { get; set; } = null!;
                public string PinCode { get; set; } = null!;
                public string Landmark { get; set; } = null!;
                public decimal? CustomerLatitude { get; set; }
                public decimal? CustomerLongitude { get; set; }

                // Product fields (all nullable)
                public int? ProductId { get; set; }
                public string ProductName { get; set; } = null!;
                public string SerialNumber { get; set; } = null!;
                public string ProductModelNumber { get; set; } = null!;
                public string ProductBrand { get; set; } = null!;
                public string ProductCategory { get; set; } = null!;
                public DateTime? PurchaseDate { get; set; }
                public DateTime? WarrantyExpiryDate { get; set; }

                // Assignment fields (all nullable)
                public int? AssignmentId { get; set; }
                public int? TechnicianId { get; set; }
                public string AssignmentRole { get; set; } = null!;
                public string AssignmentNotes { get; set; } = null!;
                public DateTime? ScheduledDate { get; set; }
                public string StartTime { get; set; } = null!;
                public string EndTime { get; set; } = null!;
                public int? EstimatedDuration { get; set; }
                public string WorkDone { get; set; } = null!;
                public string PartsUsed { get; set; } = null!;
                public string CompletionRemarks { get; set; } = null!;

                // Spare part fields (all nullable)
                public int? SpareRequestId { get; set; }
                public int? SparePartId { get; set; }
                public int? SpareQuantity { get; set; }
                public string SpareUrgency { get; set; } = null!;
                public string SpareRemarks { get; set; } = null!;
                public string SpareStatus { get; set; } = null!;

                // Comment fields (all nullable)
                public int? CommentId { get; set; }
                public string CommentText { get; set; } = null!;
                public bool? IsInternal { get; set; }
            }

            public class UpdateComplaintRequestModel
            {
                public string Subject { get; set; } = null!;
                public string Description { get; set; } = null!;
                public string NatureOfJob { get; set; } = null!;
                public string Priority { get; set; } = null!;
                public string Category { get; set; } = null!;
                public string BrandName { get; set; } = null!;
                public string ModelNumber { get; set; } = null!;
                public DateTime? PreferredDate { get; set; }
                public string PreferredTimeSlot { get; set; } = null!;
            }

            public class UpdateCustomerRequestModel
            {
                public string CustomerName { get; set; } = null!;
                public string CustomerEmail { get; set; } = null!;
                public string CustomerMobile { get; set; } = null!;
                public string AlternatePhone { get; set; } = null!;
                public string CustomerAddress { get; set; } = null!;
                public string City { get; set; } = null!;
                public string State { get; set; } = null!;
                public string PinCode { get; set; } = null!;
                public string Landmark { get; set; } = null!;
                public decimal? CustomerLatitude { get; set; }
                public decimal? CustomerLongitude { get; set; }
            }

            public class UpdateProductRequestModel
            {
                public string ProductName { get; set; } = null!;
                public string SerialNumber { get; set; } = null!;
                public string ProductModelNumber { get; set; } = null!;
                public string ProductBrand { get; set; } = null!;
                public string ProductCategory { get; set; } = null!;
                public DateTime? PurchaseDate { get; set; }
                public DateTime? WarrantyExpiryDate { get; set; }
            }

            public class UpdateLocationRequestModel
            {
                public decimal? Latitude { get; set; }
                public decimal? Longitude { get; set; }
                public string LocationAddress { get; set; } = null!;
                public string LocationName { get; set; } = null!;
            }

            public class AssignTechnicianRequestModel
            {
                [Required]
                public int ComplaintId { get; set; }
                [Required]
                public int TechnicianId { get; set; }
                public string AssignmentRole { get; set; } = null!;
                public string AssignmentNotes { get; set; } = null!;
                public DateTime? ScheduledDate { get; set; }
                public string StartTime { get; set; } = null!;
                public string EndTime { get; set; } = null!;
                public int? EstimatedDuration { get; set; }
                public string Priority { get; set; } = null!;
            }

        public class UpdateAssignmentRequestModel
        {
            public int? TechnicianId { get; set; }   // <-- ADD THIS LINE
            public string AssignmentRole { get; set; } = null!;
            public string AssignmentNotes { get; set; } = null!;
            public DateTime? ScheduledDate { get; set; }
            public string StartTime { get; set; } = null!;
            public string EndTime { get; set; } = null!;
            public int? EstimatedDuration { get; set; }
            public string Priority { get; set; } = null!;
            public string WorkDone { get; set; } = null!;
            public string PartsUsed { get; set; } = null!;
            public string CompletionRemarks { get; set; } = null!;
        }
        public class AddSparePartRequestModel
            {
                [Required]
                public int ComplaintId { get; set; }
                [Required]
                public int SparePartId { get; set; }
                [Required]
                public int TechnicianId { get; set; }
                public int? SpareQuantity { get; set; }
                public string SpareUrgency { get; set; } = null!;
                public string SpareRemarks { get; set; } = null!;
            }

            public class UpdateSparePartRequestModel
            {
                public int? SpareQuantity { get; set; }
                public string SpareUrgency { get; set; } = null!;
                public string SpareRemarks { get; set; } = null!;
                public string SpareStatus { get; set; } = null!;
            }

            public class AddCommentRequestModel
            {
                [Required]
                public int ComplaintId { get; set; }
                [Required]
                public string CommentText { get; set; } = null!;
                public bool? IsInternal { get; set; }
            }

            public class UpdateCommentRequestModel
            {
                [Required]
                public string CommentText { get; set; } = null!;
            }

            // ============================================
            // Response Models (No changes needed)
            // ============================================

            public class ComplaintDetailResponseModel
            {
                public ComplaintResponseModel Complaint { get; set; } = null!;
                public CustomerResponseModel Customer { get; set; } = null!;
                public ProductResponseModel Product { get; set; } = null!;
                public List<AssignmentResponseModel> Assignments { get; set; } = null!;
                public List<SparePartResponseModel> SpareParts { get; set; } = null!;
                public List<CommentResponseModel> Comments { get; set; } = null!;
                public List<SparePartDropdownModel> SparePartsDropdown { get; set; } = null!;
                public List<TechnicianDropdownModel> TechniciansDropdown { get; set; } = null!;
            }

            public class ComplaintResponseModel
            {
                public int ComplaintId { get; set; }
                public string ComplaintNumber { get; set; } = null!;
                public string Subject { get; set; } = null!;
                public string Description { get; set; } = null!;
                public string NatureOfJob { get; set; } = null!;
                public DateTime CreatedAt { get; set; }
                public DateTime? UpdatedAt { get; set; }
                public string Priority { get; set; } = null!;
                public int PriorityId { get; set; }
                public int StatusId { get; set; }
                public string StatusName { get; set; } = null!;
                public string StatusColor { get; set; } = null!;
                public bool IsSLABreached { get; set; }
                public DateTime? SLADeadline { get; set; }
                public string ContactNumber { get; set; } = null!;
                public DateTime? PreferredDate { get; set; }
                public string PreferredTimeSlot { get; set; } = null!;
                public string Category { get; set; } = null!;
                public string BrandName { get; set; } = null!;
                public string ModelNumber { get; set; } = null!;
                public string LocationName { get; set; } = null!;
                public string LocationAddress { get; set; } = null!;
                public decimal? Latitude { get; set; }
                public decimal? Longitude { get; set; }
                public DateTime? ClosedAt { get; set; }
                /// <summary>The login that registered the ticket; empty on tickets made before 60_Complaint_Audit.sql.</summary>
                public string? CreatedByName { get; set; }
                public string? CreatedByRole { get; set; }
            }

            public class CustomerResponseModel
            {
                public int CustomerId { get; set; }
                public string CustomerName { get; set; } = null!;
                public string Email { get; set; } = null!;
                public string MobileNumber { get; set; } = null!;
                public string AlternatePhone { get; set; } = null!;
                public string Address { get; set; } = null!;
                public string City { get; set; } = null!;
                public string State { get; set; } = null!;
                public string PinCode { get; set; } = null!;
                public string Landmark { get; set; } = null!;
                public decimal? Latitude { get; set; }
                public decimal? Longitude { get; set; }
                public DateTime CreatedAt { get; set; }
                public DateTime? UpdatedAt { get; set; }
            }

            public class ProductResponseModel
            {
                public int ProductId { get; set; }
                public string ProductName { get; set; } = null!;
                public string SerialNumber { get; set; } = null!;
                public string ModelNumber { get; set; } = null!;
                public string Brand { get; set; } = null!;
                public string ProductCategory { get; set; } = null!;
                public DateTime? PurchaseDate { get; set; }
                public DateTime? WarrantyExpiryDate { get; set; }
                public string WarrantyStatus { get; set; } = null!;
                public DateTime CreatedAt { get; set; }
                public DateTime? UpdatedAt { get; set; }
            }

            public class AssignmentResponseModel
            {
                public int AssignmentId { get; set; }
                public int TechnicianId { get; set; }
                public string TechnicianName { get; set; } = null!;
                public string TechnicianPhone { get; set; } = null!;
                public string Specialization { get; set; } = null!;
                public string EmployeeCode { get; set; } = null!;
                public string Role { get; set; } = null!;
                public string Status { get; set; } = null!;
                public DateTime AssignedAt { get; set; }
                public DateTime? CompletedAt { get; set; }
                public DateTime? ScheduledDate { get; set; }
                public string StartTime { get; set; } = null!;
                public string EndTime { get; set; } = null!;
                public int? EstimatedDuration { get; set; }
                public string Notes { get; set; } = null!;
                public string Priority { get; set; } = null!;
                public string WorkDone { get; set; } = null!;
                public string PartsUsed { get; set; } = null!;
                public string CompletionRemarks { get; set; } = null!;
                public string AssignedByName { get; set; } = null!;
            }

            public class SparePartResponseModel
            {
                public int RequestId { get; set; }
                public int? SparePartId { get; set; }
                public string PartName { get; set; } = null!;
                public string PartNumber { get; set; } = null!;
                public decimal? UnitPrice { get; set; }
                public int Quantity { get; set; }
                public string Status { get; set; } = null!;
                public string UrgencyLevel { get; set; } = null!;
                public DateTime RequestedAt { get; set; }
                public DateTime? ApprovedAt { get; set; }
                public string Remarks { get; set; } = null!;
                public string TechnicianName { get; set; } = null!;
                public int TechnicianId { get; set; }
                public string ApprovedByName { get; set; } = null!;
            }

            public class CommentResponseModel
            {
                public int CommentId { get; set; }
                public string Comment { get; set; } = null!;
                public string PostedByRole { get; set; } = null!;
                public string PostedBy { get; set; } = null!;
                public DateTime PostedAt { get; set; }
                public bool IsInternal { get; set; }
                /// <summary>The status the ticket moved to with this entry; null for a plain comment.</summary>
                public string? StatusName { get; set; }
            }

            public class SparePartDropdownModel
            {
                public int SparePartId { get; set; }
                public string PartName { get; set; } = null!;
                public string PartNumber { get; set; } = null!;
                public int StockQuantity { get; set; }
                public decimal? UnitPrice { get; set; }
            }

            public class TechnicianDropdownModel
            {
                public int TechnicianId { get; set; }
                public string TechnicianName { get; set; } = null!;
                public string Specialization { get; set; } = null!;
                public int AvailabilityStatus { get; set; }
                public string EmployeeCode { get; set; } = null!;
        }

        public class OperationResultModel
        {
            public bool Success { get; set; }
            public string Message { get; set; } = null!;
            public int? AssignmentId { get; set; }
            public int? CommentId { get; set; }
            public int? RequestId { get; set; }
        }
        public class SparePart_Model
        {
            public int SparePartId { get; set; }
            public string PartName { get; set; } = null!;
            public string PartNumber { get; set; } = null!;
            public int StockQuantity { get; set; }
            public decimal? UnitPrice { get; set; }
            public bool IsActive { get; set; }
            public int? CompanyId { get; set; }
            /// <summary>HSN / SAC code; null when none, or before 44_Spare_Part_Hsn_Mrp.sql.</summary>
            public string? HsnSac { get; set; }
            /// <summary>GST rate %; null = not set.</summary>
            public decimal? GstPercent { get; set; }
            /// <summary>Maximum retail price; null = not set.</summary>
            public decimal? MRP { get; set; }
            /// <summary>Selling rate; null = sell at the MRP.</summary>
            public decimal? SalesRate { get; set; }
        }

        public class SparePartListResponse
        {
            public List<SparePart_Model> Items { get; set; } = null!;
            public int TotalCount { get; set; }
            public int CurrentPage { get; set; }
            public int TotalPages { get; set; }
            public int PageSize { get; set; }
        }

        public class SparePartRequest_Model
        {
            public int? SparePartId { get; set; }
            public string PartName { get; set; } = null!;
            public string PartNumber { get; set; } = null!;
            public int? StockQuantity { get; set; }
            public decimal? UnitPrice { get; set; }
            public bool? IsActive { get; set; }
            public int? CompanyId { get; set; }
            /// <summary>HSN / SAC code, 2 to 8 digits; empty = none.</summary>
            public string? HsnSac { get; set; }
            /// <summary>GST rate % (one of the GST rates in force: CrmRules.GstRates); null = not set.</summary>
            public decimal? GstPercent { get; set; }
            /// <summary>Maximum retail price; null = not set.</summary>
            public decimal? MRP { get; set; }
            /// <summary>Selling rate; null = sell at the MRP.</summary>
            public decimal? SalesRate { get; set; }
        }

        public class SparePartFilter_Model
        {
            public string SearchTerm { get; set; } = null!;
            public bool? IsActive { get; set; }
            public int PageNumber { get; set; } = 1;
            public int PageSize { get; set; } = 20;
            public string SortBy { get; set; } = "SparePartId";
            public string SortOrder { get; set; } = "DESC";
        }

        public class SparePartDropdown_Model
        {
            public int SparePartId { get; set; }
            public string PartName { get; set; } = null!;
            public string PartNumber { get; set; } = null!;
            public int StockQuantity { get; set; }
            public string? HsnSac { get; set; }
            public decimal? GstPercent { get; set; }
            public decimal? MRP { get; set; }
            public decimal? SalesRate { get; set; }
        }
        public class RepairPartRequestCreateDto
        {
            public int ComplaintId { get; set; }
            public int AssignmentId { get; set; }
            public int TechnicianId { get; set; }
            public int? CustomerId { get; set; }
            public int? ProductId { get; set; }
            public string PartName { get; set; } = null!;
            public string PartSerialNumber { get; set; } = null!;
            public string Notes { get; set; } = null!;
        }

        public class RepairPartFilterDto
        {
            public string? Status { get; set; }
            public int? ComplaintId { get; set; }
            public int? TechnicianId { get; set; }
            public int PageNumber { get; set; } = 1;
            public int PageSize { get; set; } = 30;
        }

        public class RepairPartListDto
        {
            public int RepairRequestId { get; set; }
            public int ComplaintId { get; set; }
            public string ComplaintNumber { get; set; } = string.Empty;
            public int AssignmentId { get; set; }
            public string PartName { get; set; } = string.Empty;
            public string? PartSerialNumber { get; set; }
            public string? Notes { get; set; }
            public string Status { get; set; } = string.Empty;
            public string? StatusNotes { get; set; }
            public string TechnicianName { get; set; } = string.Empty;
            public string? CustomerName { get; set; }
            public string? ProductName { get; set; }
            public DateTime CreatedAt { get; set; }
            public DateTime? UpdatedAt { get; set; }
            public int ImageCount { get; set; }
            public int TotalCount { get; set; }
        }

        public class RepairPartByComplaintDto
        {
            public int RepairRequestId { get; set; }
            public string PartName { get; set; } = string.Empty;
            public string? PartSerialNumber { get; set; }
            public string? Notes { get; set; }
            public string Status { get; set; } = string.Empty;
            public string? StatusNotes { get; set; }
            public string TechnicianName { get; set; } = string.Empty;
            public DateTime CreatedAt { get; set; }
            public DateTime? UpdatedAt { get; set; }
            public int ImageCount { get; set; }
        }
    }
}


