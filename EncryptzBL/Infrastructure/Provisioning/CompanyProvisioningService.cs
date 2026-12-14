using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Provisioning
{
    /// <summary>
    /// A user creates a company: the company is written at once (status Provisioning)
    /// and its database is built by the background worker.
    /// </summary>
    public class CompanyProvisioningService : BaseRepository, ICompanyProvisioningService
    {
        private readonly IProvisioningQueue _queue;
        private readonly ILogger<CompanyProvisioningService> _logger;
        private readonly ISupportTicketService _support;

        public CompanyProvisioningService(MainDbHelper db, IProvisioningQueue queue, ILogger<CompanyProvisioningService> logger, ISupportTicketService support) : base(db)
        {
            _queue = queue;
            _logger = logger;
            _support = support;
        }

        /// <summary>
        /// Runs a call that needs the procedures of script 20. While the script has not been
        /// run in the main database (SQL error 2812, procedure not found) the caller gets the
        /// "not available" answer instead of an HTTP 500, and the log one warning without a
        /// stack trace. Every other error keeps propagating.
        /// </summary>
        internal static async Task<T> WhenInstalledAsync<T>(Func<Task<T>> call, Func<T> notInstalled, ILogger logger, string procedure)
        {
            try
            {
                return await call();
            }
            catch (Exception ex) when (CompanyCreateRules.IsNotInstalled(ex))
            {
                logger.LogWarning("Company creation is not available: {Procedure} was not found in the main database. Run 20_Company_Provisioning.sql.", procedure);
                return notInstalled();
            }
        }

        private static CreateCompanyRequest WithUppercaseName(CreateCompanyRequest req)
        {
            if (req?.CompanyName != null) req.CompanyName = req.CompanyName.Trim().ToUpperInvariant();
            return req!;
        }

        public Task<ApiResponse<CompanyCreatedDto>> CreateCompany(CreateCompanyRequest req, int userId, bool isPlatformAdmin)
            => WhenInstalledAsync(
                () => CreateCompanyCore(WithUppercaseName(req), userId, isPlatformAdmin),
                () => ApiResponse<CompanyCreatedDto>.Fail(CompanyCreateRules.NotAvailableMessage),
                _logger, "sp_Company_Create");

        private async Task<ApiResponse<CompanyCreatedDto>> CreateCompanyCore(CreateCompanyRequest req, int userId, bool isPlatformAdmin)
        {
            if (userId <= 0)
                return ApiResponse<CompanyCreatedDto>.Fail("Please log in again");

            var (company, error) = CompanyCreateRules.Normalize(
                req?.CompanyName, req?.CompanyCode, req?.FirstBranchName, req?.Address, req?.City, req?.PhoneNumber);

            // MainDB 84: the new steps send the chosen applications and plans. The database decides by the
            // SignupChoosePlans switch whether they are used, and checks every plan and price again.
            var chosen = req?.Products;
            string Words(string text) => chosen != null ? SignupPlanRules.InBusinessWords(text) : text;

            if (company == null)
                return ApiResponse<CompanyCreatedDto>.Fail(Words(error ?? "Check the company details"));

            if (chosen != null && (SignupPlanRules.Problem(chosen) ?? SignupPlanRules.MissingDetails(company)) is { } problem)
                return ApiResponse<CompanyCreatedDto>.Fail(problem);

            var parameters = new List<SqlParameter>
            {
                SqlParameterHelper.Input("@CompanyName", company.CompanyName),
                SqlParameterHelper.Input("@CompanyCode", company.CompanyCode),
                SqlParameterHelper.Input("@Address", (object?)company.Address ?? DBNull.Value),
                SqlParameterHelper.Input("@City", (object?)company.City ?? DBNull.Value),
                SqlParameterHelper.Input("@PhoneNumber", (object?)company.PhoneNumber ?? DBNull.Value),
                SqlParameterHelper.Input("@FirstBranchName", company.FirstBranchName),
                SqlParameterHelper.Input("@CreatedBy", userId),
                SqlParameterHelper.Input("@IsPlatformAdmin", isPlatformAdmin)
            };
            if (chosen != null)
            {
                parameters.Add(SqlParameterHelper.Input("@ProductsJson", SignupPlanRules.Json(chosen)));
                parameters.Add(SqlParameterHelper.Input("@ReferralCode", EncryptzBL.Common.Platform.SubscriptionRules.CleanReferral(req?.ReferralCode)));
            }

            var dt = await GetDataTableAsync("sp_Company_Create", parameters.ToArray());

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<CompanyCreatedDto>.Fail(Words("The company could not be created. Please try again."));

            var row = dt.Rows[0];
            var message = Words(row["Message"]?.ToString() ?? "");

            if (Convert.ToInt32(row["Success"]) != 1)
            {
                // the database error is for the log only, never for the caller
                var errorNumber = dt.Columns.Contains("ErrorNumber") && row["ErrorNumber"] != DBNull.Value
                    ? Convert.ToInt32(row["ErrorNumber"]) : 0;
                if (errorNumber != 0)
                {
                    var detail = dt.Columns.Contains("ErrorDetail") && row["ErrorDetail"] != DBNull.Value
                        ? row["ErrorDetail"].ToString() : "";
                    _logger.LogWarning("Creating a company for user {UserId} failed in the database: error {ErrorNumber}: {ErrorDetail}",
                        userId, errorNumber, detail);
                }

                return ApiResponse<CompanyCreatedDto>.Fail(message);
            }

            var companyId = Convert.ToInt32(row["CompanyId"]);
            _logger.LogInformation("Company {CompanyId} created by user {UserId}; database set-up queued", companyId, userId);

            _queue.Enqueue(companyId);

            // does nothing when the plans were chosen: they were written with the company
            await ApplySignupPlans(companyId, userId, req?.ReferralCode);

            return ApiResponse<CompanyCreatedDto>.Ok(new CompanyCreatedDto { CompanyId = companyId }, message);
        }

        /// <summary>
        /// The partner of the referral link, and each application on its default trial plan, otherwise
        /// its Free plan (MainDB 47; always since MainDB 73, so every new tenant starts on plans). Never fails the creation:
        /// a main database without script 47 simply leaves the company Unassigned with Direct.
        /// </summary>
        private async Task ApplySignupPlans(int companyId, int userId, string? referralCode)
        {
            try
            {
                await ExecuteAsync("sp_Company_ApplySignupPlans", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ReferralCode", EncryptzBL.Common.Platform.SubscriptionRules.CleanReferral(referralCode)),
                    SqlParameterHelper.Input("@UserId", userId)
                });
            }
            catch (Exception ex)
            {
                _logger.LogWarning("The sign-up plans of company {CompanyId} were not applied ({ExceptionType})", companyId, ex.GetType().Name);
            }
        }

        public Task<ApiResponse<bool>> RetryProvision(int companyId, int userId, bool isPlatformAdmin)
            => WhenInstalledAsync(
                () => RetryProvisionCore(companyId, userId, isPlatformAdmin),
                () => ApiResponse<bool>.Fail(CompanyCreateRules.NotAvailableMessage),
                _logger, "sp_Provision_Retry");

        private async Task<ApiResponse<bool>> RetryProvisionCore(int companyId, int userId, bool isPlatformAdmin)
        {
            if (companyId <= 0 || userId <= 0)
                return ApiResponse<bool>.Fail("Company not found");

            var dt = await GetDataTableAsync("sp_Provision_Retry", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@IsPlatformAdmin", isPlatformAdmin)
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<bool>.Fail("Please try again");

            var message = dt.Rows[0]["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<bool>.Fail(message);

            _logger.LogInformation("Database set-up of company {CompanyId} queued again by user {UserId}", companyId, userId);
            _queue.Enqueue(companyId);

            return ApiResponse<bool>.Ok(true, message);
        }

        public Task<ApiResponse<CompanyCreationStateDto>> GetCreationState(int userId, bool isPlatformAdmin)
            => WhenInstalledAsync(
                () => GetCreationStateCore(userId, isPlatformAdmin),
                () => ApiResponse<CompanyCreationStateDto>.Ok(new CompanyCreationStateDto { CanCreate = false, Message = CompanyCreateRules.NotAvailableMessage }),
                _logger, "sp_Company_GetCreationState");

        private async Task<ApiResponse<CompanyCreationStateDto>> GetCreationStateCore(int userId, bool isPlatformAdmin)
        {
            var dt = await GetDataTableAsync("sp_Company_GetCreationState", new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            });

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<CompanyCreationStateDto>.Ok(new CompanyCreationStateDto { Message = CompanyCreateRules.NotAvailableMessage });

            var row = dt.Rows[0];
            var created = Convert.ToInt32(row["Created"]);
            var limit = Convert.ToInt32(row["Limit"]);
            var serverAvailable = Convert.ToBoolean(row["ServerAvailable"]);
            var pendingRetry = dt.Columns.Contains("PendingRetry")
                && row["PendingRetry"] != DBNull.Value && Convert.ToBoolean(row["PendingRetry"]);

            var reason = CompanyCreateRules.CreationBlockedReason(serverAvailable, pendingRetry, created, limit, isPlatformAdmin);
            var choosePlans = dt.Columns.Contains("ChoosePlans")
                && row["ChoosePlans"] != DBNull.Value && Convert.ToBoolean(row["ChoosePlans"]);
            if (choosePlans && reason != null) reason = SignupPlanRules.InBusinessWords(reason);

            return ApiResponse<CompanyCreationStateDto>.Ok(new CompanyCreationStateDto
            {
                CanCreate = reason == null,
                Created = created,
                Limit = limit,
                Message = reason ?? "",
                ChoosePlans = choosePlans
            });
        }

        /// <summary>The applications and plans on sale (MainDB 84); empty while that script has not been run.</summary>
        public Task<ApiResponse<List<SignupApplication>>> SignupCatalogue()
            => WhenInstalledAsync(
                async () =>
                {
                    var ds = await GetDataSetAsync("sp_Signup_Catalogue", Array.Empty<SqlParameter>());
                    DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
                    return ApiResponse<List<SignupApplication>>.Ok(SignupPlanRules.Catalogue(
                        T(0).ToList<SignupApplication>(), T(1).ToList<SignupPlan>(), T(2).ToList<SignupPrice>(),
                        T(3).ToList<SignupPlanMenu>(), T(4).ToList<SignupPlanFeature>()));
                },
                () => ApiResponse<List<SignupApplication>>.Ok(new List<SignupApplication>()),
                _logger, "sp_Signup_Catalogue");

        /// <summary>
        /// "Ask for help" on a set-up that did not finish: one support ticket for the platform team, by the person who
        /// created the business, only while it has failed. Asking again answers the open ticket.
        /// </summary>
        public Task<ApiResponse<bool>> SetupHelp(int companyId, int userId)
            => WhenInstalledAsync(
                async () =>
                {
                    if (companyId <= 0 || userId <= 0) return ApiResponse<bool>.Fail("Business not found");
                    var dt = await GetDataTableAsync("sp_Company_SetupHelp", new[]
                    {
                        SqlParameterHelper.Input("@CompanyId", companyId),
                        SqlParameterHelper.Input("@UserId", userId),
                        SqlParameterHelper.Input("@Subject", SignupPlanRules.HelpSubject)
                    });
                    if (dt == null || dt.Rows.Count == 0) return ApiResponse<bool>.Fail("This business is not waiting for help");
                    var ticket = dt.Rows[0]["OpenTicketNo"]?.ToString() ?? "";
                    if (ticket.Length > 0) return ApiResponse<bool>.Ok(true, $"We already have your request ({ticket}). We will contact you.");

                    var made = await _support.Create(new SupportCaller(companyId, userId, true),
                        dt.Rows[0]["ModuleId"] is int moduleId ? moduleId : null, SignupPlanRules.HelpSubject,
                        "The set-up of my business did not finish. Please help.", Array.Empty<SupportUpload>());
                    return made.Success ? ApiResponse<bool>.Ok(true, "We have your request. We will contact you.") : ApiResponse<bool>.Fail(made.Message);
                },
                () => ApiResponse<bool>.Fail("Please try again later"),
                _logger, "sp_Company_SetupHelp");
    }
}
