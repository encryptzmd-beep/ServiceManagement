using EncryptzBL.Common.Tenant;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.RepairPart.Modules;
using EncryptzBL.Infrastructure.Technician.modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using System.IO;
using System.Linq;
using System;

namespace EncryptzAPI.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    [AppModule("SERVICE")]
    public class RepairPartController : ControllerBase
    {
        private readonly IRepairPartService _service;
        private readonly IWebHostEnvironment _env;
        private readonly ITechnicianService _technicians;

        public RepairPartController(IRepairPartService service, IWebHostEnvironment env, ITechnicianService technicians)
        {
            _service = service;
            _env = env;
            _technicians = technicians;
        }

        [MenuRight("/technicians/repair-parts", MenuRightKind.Create, AllowTechnician = true)]
        [HttpPost("create")]
        public async Task<IActionResult> Create([FromBody] RepairPartRequestCreateDto dto)
        {
            if (User.IsTechnicianScoped())
            {
                dto.TechnicianId = User.GetTechnicianId();   // never the id from the body
                if (!await _technicians.IsComplaintAssignedTo(dto.ComplaintId, dto.TechnicianId))
                    return this.Forbidden("This ticket is not assigned to you");
            }

            var result = await _service.CreateRequest(dto);
            return Ok(result);
        }

        [MenuRight("/technicians/repair-parts", MenuRightKind.Edit, AllowTechnician = true)]
        [HttpPost("upload-image")]
        [RequestSizeLimit(10 * 1024 * 1024)]
        public async Task<IActionResult> UploadImage(
            [FromForm] IFormFile file,
            [FromForm] int repairRequestId,
            [FromForm] string imageType = "Other")
        {
            if (file == null || file.Length == 0)
                return BadRequest(new { success = false, message = "No file provided" });

            var allowed = new[] { ".jpg", ".jpeg", ".png", ".webp" };
            var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            if (!allowed.Contains(ext))
                return BadRequest(new { success = false, message = "Only JPG, PNG, and WEBP files are allowed" });

            string base64String;
            using (var ms = new MemoryStream())
            {
                await file.CopyToAsync(ms);
                var bytes = ms.ToArray();
                var contentType = file.ContentType;
                base64String = $"data:{contentType};base64,{Convert.ToBase64String(bytes)}";
            }

            var result = await _service.SaveImage(repairRequestId, base64String, imageType);

            if (!result.Success)
                return BadRequest(new { success = false, message = result.Message });

            return Ok(new
            {
                success = true,
                message = result.Message,
                imageId = result.Data
            });
        }

        [HttpGet("request/{repairRequestId}/images")]
        public async Task<IActionResult> GetImages(int repairRequestId)
        {
            var result = await _service.GetImagesByRequest(repairRequestId);
            return Ok(result);
        }

        [HttpGet("image/{imageId}")]
        public async Task<IActionResult> GetImageBase64(int imageId)
        {
            var result = await _service.GetImageBase64(imageId);
            return Ok(result);
        }

        [MenuRight("/technicians/repair-parts", MenuRightKind.Edit, AllowTechnician = true)]
        [HttpPatch("request/{id}/status")]
        public async Task<IActionResult> UpdateStatus(int id, [FromBody] UpdateRepairStatusDto dto)
        {
            if (User.IsTechnicianScoped())
            {
                if (!new[] { "Delivered", "Resolved" }.Contains(dto.Status, StringComparer.OrdinalIgnoreCase))
                    return this.Forbidden();

                var assignmentId = await _service.GetRequestAssignmentId(id);
                if (assignmentId == null)
                    return NotFound(new { success = false, message = "Repair request not found" });

                var assignedTechnicianId = await _technicians.GetAssignmentTechnicianId(assignmentId.Value);
                if (assignedTechnicianId != User.GetTechnicianId())
                    return this.Forbidden("This repair request is not assigned to you");
            }

            var result = await _service.UpdateStatus(id, dto.Status, dto.Notes);
            return Ok(result);
        }

        [HttpGet]
        [Authorize(Roles = "Admin,CompanyAdmin,ServiceManager,Manager")]
        public async Task<IActionResult> GetAll(
            [FromQuery] string? status,
            [FromQuery] int? complaintId,
            [FromQuery] int? technicianId,
            [FromQuery] int pageNumber = 1,
            [FromQuery] int pageSize = 30)
        {
            var filter = new RepairPartFilterDto
            {
                Status       = status,
                ComplaintId  = complaintId,
                TechnicianId = technicianId,
                PageNumber   = pageNumber,
                PageSize     = pageSize
            };
            var result = await _service.GetAll(filter);
            return Ok(result);
        }

        [AppModule("SERVICE", "SUPPLYCHAIN")]
        [HttpGet("by-complaint/{complaintId}")]
        public async Task<IActionResult> GetByComplaint(int complaintId)
        {
            var result = await _service.GetByComplaint(complaintId);
            return Ok(result);
        }
    }

    public class UpdateRepairStatusDto
    {
        public string Status { get; set; } = string.Empty;
        public string? Notes { get; set; }
    }
}
