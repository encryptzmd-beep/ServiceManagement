using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Jobs;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Verification (api/platform/verification) in the platform console: certificates, job postings
    /// and people checked by platform staff. The service takes a user id only to know someone is
    /// signed in; the decision stores the reviewer's name, here the platform user's.
    /// </summary>
    [ApiController]
    [Route("api/sa/admin/verification")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("verification.review")]
    public class PlatformConsoleVerificationController : ControllerBase
    {
        private readonly IVerificationService _verification;
        private readonly IPlatformAuditService _audit;

        public PlatformConsoleVerificationController(IVerificationService verification, IPlatformAuditService audit)
        {
            _verification = verification;
            _audit = audit;
        }

        private int Me() => HttpContext.Principal()!.PlatformUserId;
        private string MyName() => HttpContext.Principal()!.FullName;

        [HttpGet]
        public async Task<IActionResult> GetQueue()
            => Ok(await _verification.GetVerificationQueue(Me()));

        [HttpGet("certificates/{id:int}/file")]
        public async Task<IActionResult> GetCertificateFile(int id)
        {
            var result = await _verification.GetCertificateFileForReview(Me(), id);
            if (!result.Success || result.Data == null)
                return NotFound(ApiResponse<string>.Fail(result.Message ?? "Not found"));

            Response.Headers["X-Content-Type-Options"] = "nosniff";
            Response.Headers["Cache-Control"] = "private, no-store";
            return File(result.Data.Content, JobsRules.ContentTypeFor(result.Data.FileName), result.Data.FileName);
        }

        [HttpPost("certificates/{id:int}")]
        public async Task<IActionResult> DecideCertificate(int id, [FromBody] VerificationDecisionRequest? req)
        {
            var result = await _verification.DecideCertificate(Me(), id, req?.Approve ?? false, req?.Note, MyName());
            if (result.Success)
                await Audit(req?.Approve == true ? "verification.certificate.approve" : "verification.certificate.reject", "Certificate", id.ToString(), req);
            return Ok(result);
        }

        [HttpPost("postings/{id:int}")]
        public async Task<IActionResult> DecidePosting(int id, [FromBody] VerificationDecisionRequest? req)
        {
            var result = await _verification.DecidePosting(Me(), id, req?.Approve ?? false, req?.Note, MyName());
            if (result.Success)
                await Audit(req?.Approve == true ? "verification.posting.approve" : "verification.posting.return", "JobPosting", id.ToString(), req);
            return Ok(result);
        }

        [HttpGet("people")]
        public async Task<IActionResult> GetPeople([FromQuery] string? q, [FromQuery] string? show, [FromQuery] int? page)
            => Ok(await _verification.GetPeopleForReview(Me(), q, show, page));

        [HttpGet("rejections")]
        public async Task<IActionResult> GetRejections([FromQuery] string? q, [FromQuery] int? page)
            => Ok(await _verification.GetRejections(Me(), q, page));

        [HttpPost("people/{key:guid}")]
        public async Task<IActionResult> DecidePerson(Guid key, [FromBody] VerificationDecisionRequest? req)
        {
            var result = await _verification.DecidePerson(Me(), key, req?.Approve ?? false, req?.Note, MyName());
            if (result.Success)
                await Audit(req?.Approve == true ? "verification.person.verify" : "verification.person.untick", "Person", key.ToString(), req);
            return Ok(result);
        }

        private Task Audit(string action, string entityType, string entityId, object? after)
            => _audit.Write(HttpContext.Caller(), action, entityType, entityId, null, after);
    }
}
