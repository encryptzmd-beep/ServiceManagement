using EncryptzBL.Common.Security;
using EncryptzBL.Common;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Service;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using System;
using System.Collections.Generic;
using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;


namespace EncryptzBL.Infrastructure.Customer.Modules
{
    public class CustomerService : BaseRepository, ICustomerService
    {
        private readonly IConfiguration _configuration;
        private readonly IEmailService _emailService;
        private readonly IAccountEmailOtpService _accountEmailOtp;

        private readonly IAccountMobileOtpService _accountMobileOtp;

        public CustomerService(DbHelper db, IConfiguration configuration, IEmailService emailService, IAccountEmailOtpService accountEmailOtp, IAccountMobileOtpService accountMobileOtp) : base(db)
        {
            _configuration = configuration;
            _emailService = emailService;
            _accountEmailOtp = accountEmailOtp;
            _accountMobileOtp = accountMobileOtp;
        }

        public async Task<string?> GetPortalLogo()
        {
            try
            {
                var dt = await GetDataTableByQueryAsync(
                    "SELECT SettingValue FROM dbo.SystemSettings WHERE SettingKey = @Key",
                    new[] { SqlParameterHelper.Input("@Key", "Print.CompanyLogo") });
                var logo = dt.Rows.Count > 0 && dt.Rows[0]["SettingValue"] != DBNull.Value ? dt.Rows[0]["SettingValue"].ToString() : null;
                // only an image Print Settings accepted is shown (PrintSettingRules)
                return PrintSettingRules.Problem("Print.CompanyLogo", logo, "image") == null && !string.IsNullOrEmpty(logo) ? logo : null;
            }
            catch (Microsoft.Data.SqlClient.SqlException)
            {
                return null;   // a company database without print settings: the page shows the initial
            }
        }

        public async Task<ApiResponse<string>> RequestCustomerPasswordReset(string email)
        {
            var dt = await GetDataTableAsync("sp_Customer_ForgotPassword", Scoped(
                SqlParameterHelper.Input("@Email", email.Trim())));

            if (dt == null || dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<string>.Fail("Could not process the password reset request");

            var otpCode = dt.Rows[0]["OtpCode"]?.ToString();
            if (!string.IsNullOrWhiteSpace(otpCode))
            {
                var body = $@"<h3>Customer password reset</h3>
                    <p>Use this code to reset your customer portal password:</p>
                    <p style='font-size:24px;font-weight:bold'>{otpCode}</p>
                    <p>This code expires in 10 minutes. If you did not request a reset, ignore this email.</p>";

                try
                {
                    await _emailService.SendEmailAsync(email, "Customer password reset code", body);
                }
                catch
                {
                    return ApiResponse<string>.Fail("Could not send the reset code. Please try again later.");
                }
            }

            return ApiResponse<string>.Ok(null, "If a customer account exists for that email, a reset code has been sent.");
        }

        public async Task<ApiResponse<string>> ResetCustomerPassword(string email, string otpCode, string newPassword)
        {
            if (string.IsNullOrWhiteSpace(newPassword) || newPassword.Length < 6)
                return ApiResponse<string>.Fail("Password must be at least 6 characters");

            var passwordHash = BCrypt.Net.BCrypt.HashPassword(newPassword);
            var dt = await GetDataTableAsync("sp_Customer_ResetPassword", Scoped(
                SqlParameterHelper.Input("@Email", email.Trim()),
                SqlParameterHelper.Input("@OtpCode", otpCode.Trim()),
                SqlParameterHelper.Input("@NewPasswordHash", passwordHash)));

            if (dt == null || dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<string>.Fail(dt?.Rows.Count > 0
                    ? dt.Rows[0]["Message"]?.ToString() ?? "Invalid or expired reset code"
                    : "Invalid or expired reset code");

            return ApiResponse<string>.Ok(null, dt.Rows[0]["Message"]?.ToString() ?? "Password reset successfully");
        }

        public async Task<ApiResponse<Customer_DTO>> GetProfile_Customer(int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_Customer_GetProfile", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<Customer_DTO>.Fail("Customer not found");

            var data = dt.ToList<Customer_DTO>().FirstOrDefault();

            return ApiResponse<Customer_DTO>.Ok(data, "Success");
        }
        public async Task<ApiResponse<DashboardResponse_Dto>> GetDashboardStats(int customerId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var ds = await GetDataSetAsync("sp_Customer_GetDashboardStats", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
                return ApiResponse<DashboardResponse_Dto>.Fail("No data found");

            var stats = ds.Tables[0].ToList<DashboardStats_Dto>().FirstOrDefault();

            var recentComplaints = new List<RecentComplaint_Dto>();
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
            {
                recentComplaints = ds.Tables[1].ToList<RecentComplaint_Dto>();
            }

            var response = new DashboardResponse_Dto
            {
                Stats = stats!,
                RecentComplaints = recentComplaints ?? new List<RecentComplaint_Dto>()
            };

            return ApiResponse<DashboardResponse_Dto>.Ok(response, "Success");
        }

        public async Task<ApiResponse<List<CustomerMenu_Dto>>> GetMenus(int customerId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var dt = await GetDataTableAsync("sp_Customer_GetMenu", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<CustomerMenu_Dto>>.Ok(new List<CustomerMenu_Dto>(), "No menus found");

            var menus = dt.ToList<CustomerMenu_Dto>();

            return ApiResponse<List<CustomerMenu_Dto>>.Ok(menus, "Success", menus.Count);
        }

        // ============================================
        // PRODUCTS
        // ============================================

        public async Task<ApiResponse<List<Product_Dto>>> GetProducts_Customer(int userId)
        {
            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<List<Product_Dto>>.Fail("Customer not found");

            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var dt = await GetDataTableAsync("sp_Customer_GetProducts", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<List<Product_Dto>>.Ok(new List<Product_Dto>(), "No products found");

            var products = dt.ToList<Product_Dto>();

            return ApiResponse<List<Product_Dto>>.Ok(products, "Success", products.Count);
        }

        public async Task<ApiResponse<int>> AddProduct(int userId, ProductCreate_Dto dto)
        {
            var invalid = InputSanitizer.Validate(
                ("Product name", dto.ProductName), ("Serial number", dto.SerialNumber),
                ("Brand", dto.Brand), ("Model", dto.Model));
            if (invalid != null)
                return ApiResponse<int>.Fail(invalid);

            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<int>.Fail("Customer not found");

            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId),
                SqlParameterHelper.Input("@ProductName", dto.ProductName),
                SqlParameterHelper.Input("@SerialNumber", dto.SerialNumber),
                SqlParameterHelper.Input("@Brand", dto.Brand),
                SqlParameterHelper.Input("@Model", dto.Model),
                SqlParameterHelper.Input("@PurchaseDate", dto.PurchaseDate),
                SqlParameterHelper.Input("@WarrantyExpiryDate", dto.WarrantyExpiryDate),
                SqlParameterHelper.Input("@ProductMasterId", dto.ProductMasterId)
            };

            var dt = await GetDataTableAsync("sp_Product_Create", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Failed to add product");

            var productId = Convert.ToInt32(dt.Rows[0]["ProductId"]);
            var message = dt.Rows[0]["Message"]?.ToString();

            if (productId == -1)
                return ApiResponse<int>.Fail(message ?? "Failed to add product");

            return ApiResponse<int>.Ok(productId, message ?? "Product added successfully");
        }

        public async Task<ApiResponse<Customer_DTO>> UpdateProfile(int userId, CustomerProfileUpdate_Dto dto)
        {
            var invalid = InputSanitizer.Validate(
                ("Full name", dto.FullName), ("Address", dto.Address), ("City", dto.City),
                ("State", dto.State), ("Landmark", dto.landmark));
            if (invalid != null)
                return ApiResponse<Customer_DTO>.Fail(invalid);

            try
            {
                var parameters = new[]
                {
            SqlParameterHelper.Input("@UserId", userId),
            SqlParameterHelper.Input("@FullName", dto.FullName),
            SqlParameterHelper.Input("@Email", dto.Email),
            SqlParameterHelper.Input("@Address", dto.Address),
            SqlParameterHelper.Input("@City", dto.City),
            SqlParameterHelper.Input("@State", dto.State),
            SqlParameterHelper.Input("@PinCode", dto.PinCode),
            SqlParameterHelper.Input("@Latitude", dto.Latitude),
            SqlParameterHelper.Input("@Longitude", dto.Longitude),
             SqlParameterHelper.Input("@alternatePhone", dto.alternatePhone),
            SqlParameterHelper.Input("@landmark", dto.landmark)
        };

                var dt = await GetDataTableAsync("sp_Customer_UpdateProfile", parameters);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"].ToString();

                    if (success)
                    {
                        var updatedProfile = dt.ToList<Customer_DTO>().FirstOrDefault();
                        return ApiResponse<Customer_DTO>.Ok(updatedProfile, message);
                    }
                    else
                    {
                        return ApiResponse<Customer_DTO>.Fail(message);
                    }
                }

                return ApiResponse<Customer_DTO>.Fail("Failed to update profile");
            }
            catch (Exception ex)
            {
                return ApiResponse<Customer_DTO>.Fail($"Error updating profile: {ex.Message}");
            }
        }
        public async Task<ApiResponse<CustomerLoginResponse_Dto>> Login(CustomerLogin_Dto dto)
        {
            // Validate input
            if (string.IsNullOrEmpty(dto.Email) || string.IsNullOrEmpty(dto.Password))
                return ApiResponse<CustomerLoginResponse_Dto>.Fail("Email and password are required");

            // Get customer by email only (no password in SP)
            var parameters = new[]
            {
        SqlParameterHelper.Input("@Email", dto.Email)
    };

            var ds = await GetDataSetAsync("sp_Customer_Login", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
                return ApiResponse<CustomerLoginResponse_Dto>.Fail("Invalid email or password");

            var customer = ds.Tables[0].ToList<Customer_DTO>().FirstOrDefault();

            // Verify password in C# with BCrypt. An account without a portal password (staff) gets the same answer.
            if (customer == null || string.IsNullOrEmpty(customer.PasswordHash) || !BCrypt.Net.BCrypt.Verify(dto.Password, customer.PasswordHash))
                return ApiResponse<CustomerLoginResponse_Dto>.Fail("Invalid email or password");

            // Remove PasswordHash before sending to client
            customer.PasswordHash = null!;

            // Get menus
            var menus = new List<CustomerMenu_Dto>();
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
                menus = ds.Tables[1].ToList<CustomerMenu_Dto>();

            var token = GenerateJwtToken(customer);

            var response = new CustomerLoginResponse_Dto
            {
                Success = true,
                Message = "Login successful",
                Customer = customer,
                Menus = menus,
                Token = token
            };

            return ApiResponse<CustomerLoginResponse_Dto>.Ok(response, "Login successful");
        }

        public async Task<ApiResponse<RegisterResponse_Dto>> Register_Customer(CustomerRegister_Dto dto)
        {
            dto.Email = dto.Email?.Trim() ?? string.Empty;
            if (!RegistrationRules.IsEmail(dto.Email))
                return ApiResponse<RegisterResponse_Dto>.Fail("Enter a valid e-mail address");

            var invalid = InputSanitizer.Validate(
                ("Full name", dto.FullName), ("Address", dto.Address),
                ("City", dto.City), ("State", dto.State));
            if (invalid != null)
                return ApiResponse<RegisterResponse_Dto>.Fail(invalid);

            var claim = await ClaimAccount(dto);
            if (claim != null) return claim;

            var existingUser = await GetDataTableByQueryAsync(
                @"SELECT TOP 1 UserId FROM dbo.Users
                  WHERE Email = @Email OR MobileNumber = @MobileNumber",
                Scoped(
                    SqlParameterHelper.Input("@Email", dto.Email.Trim()),
                    SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber.Trim())));

            if (existingUser == null || existingUser.Rows.Count == 0)
            {
                // the e-mail code; with SMS verification on, the e-mail OR the mobile code is enough
                var codes = await RegistrationVerification.Check(_accountEmailOtp, _accountMobileOtp,
                    dto.Email, dto.EmailOtpCode, dto.MobileNumber, dto.MobileOtpCode);
                if (codes.Error != null)
                    return ApiResponse<RegisterResponse_Dto>.Fail(codes.Error);

                if (codes.EmailOtpId != null && !await _accountEmailOtp.ConsumeRegistrationCode(codes.EmailOtpId.Value, dto.Email))
                    return ApiResponse<RegisterResponse_Dto>.Fail("The verification code is invalid, expired, or already used");
                if (codes.MobileOtpId != null && !await _accountMobileOtp.ConsumeRegistrationCode(codes.MobileOtpId.Value, codes.MobileE164!))
                    return ApiResponse<RegisterResponse_Dto>.Fail("The mobile verification code is invalid, expired, or already used");
            }

            var parameters = new[]
            {
                SqlParameterHelper.Input("@FullName", dto.FullName),
                SqlParameterHelper.Input("@Email", dto.Email),
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber),
                SqlParameterHelper.Input("@PasswordHash",BCrypt.Net.BCrypt.HashPassword(dto.PasswordHash)),
                SqlParameterHelper.Input("@Address", dto.Address),
                SqlParameterHelper.Input("@City", dto.City),
                SqlParameterHelper.Input("@State", dto.State),
                SqlParameterHelper.Input("@PinCode", dto.PinCode),
                // the company is the one of the project the request is routed to (scope), not a client value
                SqlParameterHelper.Input("@CompanyId", DBNull.Value)
            };

            var dt = await GetDataTableAsync("sp_Customer_Register", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<RegisterResponse_Dto>.Fail("Registration failed");

            var result = dt.ToList<RegisterResponse_Dto>().FirstOrDefault();

            if (result != null && result.Success)
                return ApiResponse<RegisterResponse_Dto>.Ok(result, result.Message);

            return ApiResponse<RegisterResponse_Dto>.Fail(result?.Message ?? "Registration failed");
        }
        /// <summary>
        /// The mobile is a customer the office added: with the SMS code of that mobile, the e-mail and the password are
        /// saved on that customer. Null = no such customer, register as usual. Nothing about the customer is told before the code was right.
        /// </summary>
        private async Task<ApiResponse<RegisterResponse_Dto>?> ClaimAccount(CustomerRegister_Dto dto)
        {
            string found;
            try { found = (await ReadClaim(dto, null)).State; }
            catch (Exception ex) when (CompanyCreateRules.IsNotInstalled(ex)) { return null; }   // a tenant database without script 127
            if (found == CustomerClaimRules.None) return null;

            if (dto.PasswordHash is null || dto.PasswordHash.Length < 6)
                return ApiResponse<RegisterResponse_Dto>.Fail("Password must be at least 6 characters");

            var codes = await RegistrationVerification.Check(_accountEmailOtp, _accountMobileOtp,
                dto.Email, dto.EmailOtpCode, dto.MobileNumber, dto.MobileOtpCode);
            if (codes.Error != null)
                return ApiResponse<RegisterResponse_Dto>.Fail(codes.Error);

            var proved = codes.MobileOtpId != null;
            var state = CustomerClaimRules.StateFor(found, proved || await _accountMobileOtp.IsRequired(), proved);
            string? masked = null;
            if (state == CustomerClaimRules.Ready)
            {
                if (!await _accountMobileOtp.ConsumeRegistrationCode(codes.MobileOtpId!.Value, codes.MobileE164!))
                    return ApiResponse<RegisterResponse_Dto>.Fail("The mobile verification code is invalid, expired, or already used");
                if (codes.EmailOtpId != null)
                    await _accountEmailOtp.ConsumeRegistrationCode(codes.EmailOtpId.Value, dto.Email);
                state = (await ReadClaim(dto, BCrypt.Net.BCrypt.HashPassword(dto.PasswordHash))).State;
            }
            if (state == CustomerClaimRules.HasAccount)
                masked = CustomerClaimRules.MaskEmail((await ReadClaim(dto, null)).Email);

            var message = CustomerClaimRules.MessageOf(state);
            return new ApiResponse<RegisterResponse_Dto>
            {
                Success = state == CustomerClaimRules.Ready,
                Message = message,
                Data = new RegisterResponse_Dto { Success = state == CustomerClaimRules.Ready, Message = message, State = state, MaskedEmail = masked }
            };
        }

        /// <summary>The state of the customer with this mobile; with a password hash the account is saved on it (sp_Customer_ClaimAccount).</summary>
        private async Task<(string State, string? Email)> ReadClaim(CustomerRegister_Dto dto, string? passwordHash)
        {
            var dt = await GetDataTableAsync("sp_Customer_ClaimAccount", new[]
            {
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber?.Trim()),
                SqlParameterHelper.Input("@Email", dto.Email),
                SqlParameterHelper.Input("@PasswordHash", (object?)passwordHash ?? DBNull.Value),
                SqlParameterHelper.Input("@Apply", passwordHash != null)
            });
            return dt.Rows.Count == 0 ? (CustomerClaimRules.None, null) : (dt.Rows[0]["State"].ToString()!, dt.Rows[0]["Email"] as string);
        }

        /// <summary>
        /// A customer added with a ticket (Register Complaint of the office, or the Quick Complaint page after its
        /// code was right): the e-mail is optional (saved as NULL when blank) and no portal account is made.
        /// The procedure refuses a mobile or e-mail that already belongs to a user (UserAlreadyExists).
        /// </summary>
        private async Task<ApiResponse<RegisterResponse_Dto>> RegisterCustomerOfTicket(CustomerRegister_Dto dto)
        {
            var email = dto.Email?.Trim();
            if (string.IsNullOrEmpty(email)) email = null;
            else if (!RegistrationRules.IsEmail(email))
                return ApiResponse<RegisterResponse_Dto>.Fail("Enter a valid e-mail address, or leave it empty");

            var invalid = InputSanitizer.Validate(("Full name", dto.FullName));
            if (invalid != null)
                return ApiResponse<RegisterResponse_Dto>.Fail(invalid);

            var dt = await GetDataTableAsync("sp_Customer_Register", new[]
            {
                SqlParameterHelper.Input("@FullName", dto.FullName),
                SqlParameterHelper.Input("@Email", (object?)email ?? DBNull.Value),
                SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber),
                SqlParameterHelper.Input("@PasswordHash", BCrypt.Net.BCrypt.HashPassword(dto.PasswordHash)),
                SqlParameterHelper.Input("@CompanyId", DBNull.Value)
            });
            var result = dt?.ToList<RegisterResponse_Dto>().FirstOrDefault();
            if (result != null && result.Success)
                return ApiResponse<RegisterResponse_Dto>.Ok(result, result.Message);
            return ApiResponse<RegisterResponse_Dto>.Fail(result?.Message ?? "Registration failed");
        }

        /// <summary>Lifetime of a customer session token (Jwt:CustomerTokenHours, default 12).</summary>
        private int CustomerTokenHours =>
            int.TryParse(_configuration["Jwt:CustomerTokenHours"], out var hours) && hours > 0 ? hours : 12;

        private string GenerateJwtToken(Customer_DTO customer)
        {
            return CustomerToken.Create(_configuration, DateTime.UtcNow.AddHours(CustomerTokenHours), new[]
            {
                new Claim(ClaimTypes.NameIdentifier, customer.UserId.ToString()),
                new Claim(ClaimTypes.Email, customer.Email),
                new Claim(ClaimTypes.Role, "Customer"),
                new Claim("CustomerId", customer.CustomerId.ToString()),
                // Route every later customer request to the company the customer logged in to.
                // ProjectKey is the old name of the same value (see TenantClaims).
                new Claim(TenantClaims.TenantKey, ProjectKey),
                new Claim(TenantClaims.LegacyProjectKey, ProjectKey),
                new Claim("CompanyId", CompanyId.ToString()),
                new Claim("ProjectId", ProjectId.ToString()),
                new Claim("LocationId", LocationId.ToString())
            });
        }


        // 🔹 Reusable: Get CustomerId from UserId
        private async Task<int?> GetCustomerId(int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_GetCustomerIdByUserId", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return null;

            return Convert.ToInt32(dt.Rows[0]["CustomerId"]);
        }

        // 🔥 GET PROFILE (Aligned with new ApiResponse<T>)
        public async Task<ApiResponse<CustomerDto>> GetProfile(int userId)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId)
            };

            var dt = await GetDataTableAsync("sp_Customer_GetProfile", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<CustomerDto>.Fail("Customer not found");

            var data = dt.ToList<CustomerDto>().FirstOrDefault();

            return ApiResponse<CustomerDto>.Ok(data, "Success");
        }

        // 🔥 UPDATE PROFILE
        public async Task<ApiResponse> UpdateProfile(int userId, CustomerCreateDto dto)
        {
            var parameters = new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CustomerName", dto.CustomerName),
                SqlParameterHelper.Input("@Address", dto.Address),
                SqlParameterHelper.Input("@City", dto.City),
                SqlParameterHelper.Input("@State", dto.State),
                SqlParameterHelper.Input("@PinCode", dto.PinCode),
                SqlParameterHelper.Input("@AlternatePhone", dto.AlternatePhone)
            };

            var rows = await ExecuteAsync("sp_Customer_UpdateProfile", parameters);

            return rows > 0
                ? new ApiResponse(true, "Profile updated")
                : new ApiResponse(false, "Customer not found");
        }

        // 🔥 GET PRODUCTS (Safe + Enterprise)
        public async Task<ApiResponse<List<ProductDto>>> GetProducts(int userId)
        {
            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<List<ProductDto>>.Fail("Customer not found");

            var parameters = new[]
            {
                SqlParameterHelper.Input("@CustomerId", customerId)
            };

            var ds = await GetDataSetAsync("sp_Product_GetByCustomer", parameters);

            if (ds == null || ds.Tables.Count == 0)
                return ApiResponse<List<ProductDto>>.Ok(new List<ProductDto>(), "No products found");

            var products = ds.Tables[0].Rows.Count > 0
                ? ds.Tables[0].ToList<ProductDto>()
                : new List<ProductDto>();

            // Map Images (if exists)
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0)
            {
                var images = ds.Tables[1].ToList<ProductImageDto>();

                foreach (var product in products)
                {
                    product.Images = images
                        .Where(i => i.ProductId == product.ProductId)
                        .ToList();
                }
            }

            return ApiResponse<List<ProductDto>>.Ok(products, "Success", products.Count);
        }

        // 🔥 ADD PRODUCT (Output Param Safe)
        public async Task<ApiResponse<int>> AddProduct(int userId, ProductCreateDto dto)
        {
            var invalid = InputSanitizer.Validate(
                ("Product name", dto.ProductName), ("Serial number", dto.SerialNumber),
                ("Brand", dto.Brand), ("Model", dto.Model));
            if (invalid != null)
                return ApiResponse<int>.Fail(invalid);

            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<int>.Fail("Customer not found");

            var outputId = SqlParameterHelper.Output("@NewProductId", SqlDbType.Int);

            var parameters = new[]
            {
        SqlParameterHelper.Input("@CustomerId", customerId),
        SqlParameterHelper.Input("@ProductName", dto.ProductName),
        SqlParameterHelper.Input("@SerialNumber", dto.SerialNumber),
        SqlParameterHelper.Input("@Brand", dto.Brand),
        SqlParameterHelper.Input("@Model", dto.Model),
        SqlParameterHelper.Input("@PurchaseDate", dto.PurchaseDate),
        SqlParameterHelper.Input("@WarrantyExpiryDate", dto.WarrantyExpiryDate),
        outputId
    };

            var dt = await GetDataTableAsync("sp_Product_Create", parameters);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Failed to register product");

            var productId = Convert.ToInt32(dt.Rows[0]["ProductId"]);
            var message = dt.Rows[0]["Message"].ToString();

            if (productId == -1)
                return ApiResponse<int>.Fail(message);

            return ApiResponse<int>.Ok(productId, message);
        }

        // 🔥 UPLOAD PRODUCT IMAGE (SECURE VERSION)
        public async Task<ApiResponse<string>> UploadProductImage(int userId, int productId, string imagePath, string imageType)
        {
            // Validate ownership (VERY IMPORTANT SECURITY)
            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<string>.Fail("Customer not found");

            var parameters = new[]
            {
                SqlParameterHelper.Input("@ProductId", productId),
                SqlParameterHelper.Input("@ImageType", imageType),
                SqlParameterHelper.Input("@ImagePath", imagePath),
                SqlParameterHelper.Input("@CustomerId", customerId) // enforce ownership in SP
            };

            var rows = await ExecuteAsync("sp_ProductImage_Create", parameters);

            return rows > 0
                ? ApiResponse<string>.Ok(imagePath, "Image uploaded")
                : ApiResponse<string>.Fail("Upload failed or unauthorized product");
        }


        public async Task<ApiResponse<List<ProductMasterDto>>> GetProductMaster(string? searchTerm = null, string? category = null)
        {
            var p = new[]
            {
        SqlParameterHelper.Input("@SearchTerm", string.IsNullOrEmpty(searchTerm) ? (object)DBNull.Value : searchTerm),
        SqlParameterHelper.Input("@Category", string.IsNullOrEmpty(category) ? (object)DBNull.Value : category)
    };

            var data = await GetListAsync<ProductMasterDto>("sp_ProductMaster_GetAll", p);

            return ApiResponse<List<ProductMasterDto>>.Ok(data, "Success", data.Count);
        }

        public async Task<ApiResponse<List<string>>> GetComplaintCategories()
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT CategoryName FROM dbo.ComplaintCategories WHERE IsActive = 1 ORDER BY SortOrder, CategoryName");
            var categories = dt.Rows.Cast<DataRow>()
                .Select(row => row["CategoryName"]?.ToString())
                .Where(category => !string.IsNullOrWhiteSpace(category))
                .Select(category => category!)
                .ToList();

            return ApiResponse<List<string>>.Ok(categories, "Success", categories.Count);
        }

        /// <summary>
        /// These endpoints are anonymous and name a user by id, so the caller must prove the
        /// account is theirs with its password. Staff logins (mirrored from MainDB) have no
        /// password here and cannot be turned into customer accounts.
        /// </summary>
        private async Task<string?> VerifyExistingUser(int userId, string? password)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT PasswordHash, MainUserId FROM dbo.Users WHERE UserId = @UserId AND IsActive = 1",
                new[] { SqlParameterHelper.Input("@UserId", userId) });

            if (dt == null || dt.Rows.Count == 0)
                return "User not found";

            var hash = dt.Rows[0]["PasswordHash"]?.ToString();

            if (string.IsNullOrEmpty(hash))
                return "This email or mobile number belongs to a staff login. Please register with a different email and mobile number.";

            if (string.IsNullOrEmpty(password) || !BCrypt.Net.BCrypt.Verify(password, hash))
                return "This email or mobile number is already registered. Enter the password of that account to continue.";

            return null;
        }

        public async Task<ApiResponse<List<ExistingUserCompanyDto>>> GetExistingUserCompanies(int userId, string? password)
        {
            var denied = await VerifyExistingUser(userId, password);
            if (denied != null)
                return ApiResponse<List<ExistingUserCompanyDto>>.Fail(denied);

            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", userId)
    };

            var dt = await GetDataTableAsync("sp_GetExistingUserCompanies", parameters);

            if (dt == null || dt.Rows.Count == 0)
            {
                return ApiResponse<List<ExistingUserCompanyDto>>
                    .Ok(new List<ExistingUserCompanyDto>(), "No companies found");
            }

            var companies = dt.Rows.Cast<DataRow>().Select(r => new ExistingUserCompanyDto
            {
                CompanyUserId = Convert.ToInt32(r["CompanyUserId"]),
                CompanyId = Convert.ToInt32(r["CompanyId"]),
                CompanyName = r["CompanyName"]?.ToString() ?? "",
                RoleInCompany = r["RoleInCompany"]?.ToString() ?? ""
            }).ToList();

            return ApiResponse<List<ExistingUserCompanyDto>>
                .Ok(companies, "Success");
        }

        public async Task<ApiResponse<bool>> InsertCustomerForExistingUser(InsertCustomerForExistingUserDto dto)
        {
            var denied = await VerifyExistingUser(dto.UserId, dto.Password);
            if (denied != null)
                return ApiResponse<bool>.Fail(denied);

            var parameters = new[]
            {
        SqlParameterHelper.Input("@UserId", dto.UserId),
        SqlParameterHelper.Input("@CompanyId", (object?)dto.CompanyId ?? DBNull.Value),
        SqlParameterHelper.Input("@Address", (object?)dto.Address ?? DBNull.Value),
        SqlParameterHelper.Input("@City", (object?)dto.City ?? DBNull.Value),
        SqlParameterHelper.Input("@State", (object?)dto.State ?? DBNull.Value),
        SqlParameterHelper.Input("@PinCode", (object?)dto.PinCode ?? DBNull.Value)
    };

            var ds = await GetDataSetAsync("sp_InsertCustomerForExistingUser", parameters);

            if (ds == null || ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
            {
                return ApiResponse<bool>.Fail("Unable to create customer");
            }

            var row = ds.Tables[0].Rows[0];
            var success = Convert.ToInt32(row["Success"]) == 1;

            if (!success)
            {
                return ApiResponse<bool>.Fail(row["Message"]?.ToString());
            }

            return ApiResponse<bool>.Ok(true, row["Message"]?.ToString());
        }
        public async Task<ApiResponse<CustomerDto>> GetOrCreateProfile(int userId)
        {
            var p = new[] { SqlParameterHelper.Input("@UserId", userId) };
            var dt = await GetDataTableAsync("sp_Customer_GetOrCreate", p);
            if (dt == null || dt.Rows.Count == 0) return ApiResponse<CustomerDto>.Fail("Failed");
            return ApiResponse<CustomerDto>.Ok(dt.ToList<CustomerDto>().FirstOrDefault());
        }

        public async Task<ApiResponse<CustomerDto>> CheckByMobile(string mobile)
        {
            var p = new[] { SqlParameterHelper.Input("@MobileNumber", mobile) };
            var dt = await GetDataTableAsync("sp_Customer_CheckByMobile", p);
            if (dt == null || dt.Rows.Count == 0) return ApiResponse<CustomerDto>.Fail("No customer found");
            return ApiResponse<CustomerDto>.Ok(dt.ToList<CustomerDto>().FirstOrDefault());
        }

        public async Task<ApiResponse<dynamic>> CreateComplaint(int userId, ComplaintCreateDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Subject))
                return ApiResponse<dynamic>.Fail("Subject is required");
            if (dto.ProductId <= 0)
                return ApiResponse<dynamic>.Fail("Please select a product");

            var invalid = InputSanitizer.Validate(
                ("Subject", dto.Subject), ("Description", dto.Description),
                ("Location address", dto.LocationAddress), ("Location", dto.PickedLocation));
            if (invalid != null)
                return ApiResponse<dynamic>.Fail(invalid);

            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<dynamic>.Fail("Customer not found");

            var p = new[]
            {


    SqlParameterHelper.Input("@CustomerId", customerId),
    SqlParameterHelper.Input("@ProductId", dto.ProductId),
    SqlParameterHelper.Input("@Subject", dto.Subject.Trim()),
    SqlParameterHelper.Input("@Description", dto.Description ?? (object)DBNull.Value),
    SqlParameterHelper.Input("@Priority", string.IsNullOrWhiteSpace(dto.Priority) ? "Medium" : dto.Priority),

    // ✅ new params
    SqlParameterHelper.Input("@Latitude", dto.Latitude ?? (object)DBNull.Value),
    SqlParameterHelper.Input("@Longitude", dto.Longitude ?? (object)DBNull.Value),
    SqlParameterHelper.Input("@LocationAddress", dto.LocationAddress ?? (object)DBNull.Value),
    SqlParameterHelper.Input("@PickedLocation", dto.PickedLocation ?? (object)DBNull.Value)

        };

            var dt = await GetDataTableAsync("sp_Complaint_Create", p);

            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<dynamic>.Fail("Failed to create complaint");

            // the proc answers ComplaintId 0 + a message when it refuses the complaint
            var row = dt.Rows[0];
            var id = row["ComplaintId"] == DBNull.Value ? 0 : Convert.ToInt32(row["ComplaintId"]);
            if (id <= 0)
                return ApiResponse<dynamic>.Fail(row["Message"]?.ToString() ?? "Failed to create complaint");

            return ApiResponse<dynamic>.Ok(new
            {
                ComplaintId = id,
                ComplaintNumber = row["ComplaintNumber"]?.ToString()
            }, "Complaint created");
        }

        public async Task<ApiResponse<MyComplaintsPage>> GetMyComplaints(
      int userId, int? statusFilter, int page, int size)
        {
            // bounded here too, for callers that do not come through the controller
            page = Math.Max(page, 1);
            size = Math.Clamp(size, 1, 100);

            var customerId = await GetCustomerId(userId);
            if (customerId == null)
                return ApiResponse<MyComplaintsPage>.Fail("Customer not found");

            var p = new[]
            {
        SqlParameterHelper.Input("@CustomerId", customerId),
        SqlParameterHelper.Input("@StatusFilter", statusFilter ?? (object)DBNull.Value),
        SqlParameterHelper.Input("@PageNumber", page),
        SqlParameterHelper.Input("@PageSize", size)
    };

            var list = await GetListAsync<CustomerComplaintListDto>("sp_Customer_GetMyComplaints", p);

            return ApiResponse<MyComplaintsPage>.Ok(new MyComplaintsPage(list, page, size));
        }
        public async Task<ApiResponse> UpdateComplaint(int userId, int complaintId, ComplaintUpdateDto dto)
        {
            var invalid = InputSanitizer.Validate(("Subject", dto.Subject), ("Description", dto.Description));
            if (invalid != null)
                return new ApiResponse(false, invalid);

            try
            {
                var p = new[]
                {
            SqlParameterHelper.Input("@UserId", userId),
            SqlParameterHelper.Input("@ComplaintId", complaintId),
            SqlParameterHelper.Input("@Subject", dto.Subject ?? (object)DBNull.Value),
            SqlParameterHelper.Input("@Description", dto.Description ?? (object)DBNull.Value),
            SqlParameterHelper.Input("@Priority", dto.Priority ?? (object)DBNull.Value)
        };

                var dt = await GetDataTableAsync("sp_Customer_UpdateComplaint", p);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"]?.ToString();

                    return new ApiResponse(success, message);
                }

                return new ApiResponse(false, "Operation failed");
            }
            catch (Exception ex)
            {
                return new ApiResponse(false, ex.Message);
            }
        }
        public async Task<ApiResponse> DeleteComplaint(int userId, int complaintId)
        {
            try
            {
                var p = new[]
                {
            SqlParameterHelper.Input("@UserId", userId),
            SqlParameterHelper.Input("@ComplaintId", complaintId)
        };

                var dt = await GetDataTableAsync("sp_Customer_DeleteComplaint", p);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"]?.ToString();

                    return new ApiResponse(success, message);
                }

                return new ApiResponse(false, "Operation failed");
            }
            catch (Exception ex)
            {
                return new ApiResponse(false, ex.Message);
            }
        }

        public async Task<ApiResponse> ConfirmClosure(int userId, int complaintId)
        {
            try
            {
                var customerId = await GetCustomerId(userId);
                if (customerId == null)
                    return new ApiResponse(false, "Customer not found");

                var p = new[]
                {
            SqlParameterHelper.Input("@UserId", userId),
            SqlParameterHelper.Input("@ComplaintId", complaintId)
        };

                var dt = await GetDataTableAsync("sp_Customer_ConfirmClosure", p);

                if (dt != null && dt.Rows.Count > 0)
                {
                    var success = Convert.ToBoolean(dt.Rows[0]["Success"]);
                    var message = dt.Rows[0]["Message"]?.ToString();

                    return new ApiResponse(success, message);
                }

                return new ApiResponse(false, "Operation failed");
            }
            catch (Exception ex)
            {
                return new ApiResponse(false, ex.Message);
            }
        }

        public async Task<ApiResponse<ComplaintDetailDto>> GetComplaintDetail(int complaintId, int userId)
        {
            var customerId = await GetCustomerId(userId);
            if (customerId == null) return ApiResponse<ComplaintDetailDto>.Fail("Not found");

            var p = new[] {
        SqlParameterHelper.Input("@ComplaintId", complaintId),
        SqlParameterHelper.Input("@CustomerId", customerId)
    };
            var ds = await GetDataSetAsync("sp_Customer_GetComplaintDetail", p);
            if (ds == null || ds.Tables[0].Rows.Count == 0)
                return ApiResponse<ComplaintDetailDto>.Fail("Complaint not found");

            var detail = ds.Tables[0].ToList<ComplaintDetailDto>().FirstOrDefault();
            if (detail != null)
            {
                detail.Technicians = ds.Tables.Count > 1 ? ds.Tables[1].ToList<AssignedTechDto>() : new();
                detail.Timeline = ds.Tables.Count > 2 ? ds.Tables[2].ToList<TimelineItemDto>() : new();
            }
            return ApiResponse<ComplaintDetailDto>.Ok(detail);
        }

        // Services/QuickComplaintService.cs
       
            public async Task<ApiResponse<dynamic>> CreateQuickComplaint(int userId, QuickComplaintRequest_Dto request)
            {
                var invalid = InputSanitizer.Validate(
                    ("Subject", request.Subject), ("Description", request.Description),
                    ("Category", request.Category), ("Brand", request.BrandName),
                    ("Model number", request.ModelNumber), ("Location", request.LocationName));
                if (invalid != null)
                    return ApiResponse<dynamic>.Fail(invalid);

                try
                {
                    // First get customer ID from user ID
                    var customerId = await GetCustomerId(userId);
                    if (customerId == null)
                    {
                        return ApiResponse<dynamic>.Fail("Customer not found");
                    }

                    var parameters = new[]
                    {
                SqlParameterHelper.Input("@CustomerId", customerId.Value),
                SqlParameterHelper.Input("@Subject", request.Subject),
                SqlParameterHelper.Input("@Description", request.Description ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@Category", request.Category ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@BrandName", request.BrandName ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@ModelNumber", request.ModelNumber ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@Latitude", request.Latitude ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@Longitude", request.Longitude ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@LocationName", request.LocationName ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@ImageBase64", request.ImageBase64 ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@ImageName", request.ImageName ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@ContentType", request.ContentType ?? (object)DBNull.Value)
            };

                    var dt = await GetDataTableAsync("sp_QuickComplaint_Create", parameters);

                    if (dt != null && dt.Rows.Count > 0)
                    {
                        var row = dt.Rows[0];
                        var complaintId = Convert.ToInt32(row["ComplaintId"]);
                        var complaintNumber = row["ComplaintNumber"].ToString();
                        var message = row["Message"].ToString();

                        if (complaintId > 0)
                        {
                            return ApiResponse<dynamic>.Ok(new
                            {
                                ComplaintId = complaintId,
                                ComplaintNumber = complaintNumber
                            }, message);
                        }

                        return ApiResponse<dynamic>.Fail(message ?? "Failed to create complaint");
                    }

                    return ApiResponse<dynamic>.Fail("Failed to create complaint");
                }
                catch (Exception ex)
                {
                  
                    return ApiResponse<dynamic>.Fail(ex.Message);
                }
            }

        //    private async Task<int?> GetCustomerIdByUserId(int userId)
        //    {
        //        var parameters = new[]
        //        {
        //    SqlParameterHelper.Input("@UserId", userId)
        //};

        //        var dt = await GetDataTableAsync("sp_GetCustomerIdByUserId", parameters);

        //        if (dt != null && dt.Rows.Count > 0)
        //        {
        //            return Convert.ToInt32(dt.Rows[0]["CustomerId"]);
        //        }

        //        return null;
        //    }


        public async Task<ApiResponse<dynamic>> CreatePublicQuickComplaint(PublicQuickComplaintRequest_Dto dto, bool enteredByStaff = false, int? createdBy = null)
        {
            var invalid = InputSanitizer.Validate(
                ("Full name", dto.FullName), ("Subject", dto.Subject), ("Description", dto.Description),
                ("Category", dto.Category), ("Brand", dto.BrandName),
                ("Model number", dto.ModelNumber), ("Location", dto.LocationName));
            if (invalid != null)
                return ApiResponse<dynamic>.Fail(invalid);

            try
            {
                int customerId;

                // 1. Check if mobile already exists
                var mobileCheck = await CheckByMobile(dto.MobileNumber);
                if (mobileCheck.Success && mobileCheck.Data != null)
                {
                    customerId = mobileCheck.Data.CustomerId;
                }
                else
                {
                    // 2. New customer: on the public page the mobile is proved with a code first
                    if (!enteredByStaff)
                    {
                        var refused = await ProveNewCustomer(dto);
                        if (refused != null) return ApiResponse<dynamic>.Fail(refused);
                    }

                    // with a password nobody knows: they register on the portal with the same mobile, or use Forgot password
                    var registerDto = new CustomerRegister_Dto
                    {
                        FullName = dto.FullName,
                        Email = dto.Email,
                        MobileNumber = dto.MobileNumber,
                        PasswordHash = CustomerClaimRules.UnknownPassword()
                    };
                    var regResult = await RegisterCustomerOfTicket(registerDto);
                    if (!regResult.Success || regResult.Data == null)
                        return ApiResponse<dynamic>.Fail(regResult.Message ?? "Registration failed");

                    if (regResult.Data.CustomerId == null || regResult.Data.CustomerId == 0)
                        return ApiResponse<dynamic>.Fail("Could not create customer account");

                    customerId = regResult.Data.CustomerId.Value;
                }

                // 3. Create quick complaint using the customerId directly
                var parameters = new[]
                {
                    SqlParameterHelper.Input("@CustomerId", customerId),
                    SqlParameterHelper.Input("@Subject", dto.Subject),
                    SqlParameterHelper.Input("@Description", dto.Description ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@Category", dto.Category ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@BrandName", dto.BrandName ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@ModelNumber", dto.ModelNumber ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@Latitude", dto.Latitude ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@Longitude", dto.Longitude ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@LocationName", dto.LocationName ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@ImageBase64", dto.ImageBase64 ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@ImageName", dto.ImageName ?? (object)DBNull.Value),
                    SqlParameterHelper.Input("@ContentType", dto.ContentType ?? (object)DBNull.Value)
                }.ToList();
                // the office login that registers it (Created by); without one the ticket is the customer's own
                if (createdBy is > 0)
                    parameters.Add(SqlParameterHelper.Input("@CreatedBy", createdBy.Value));

                var dt = await GetDataTableAsync("sp_QuickComplaint_Create", parameters.ToArray());
                if (dt != null && dt.Rows.Count > 0)
                {
                    var row = dt.Rows[0];
                    var complaintId = Convert.ToInt32(row["ComplaintId"]);
                    var complaintNumber = row["ComplaintNumber"].ToString();
                    var message = row["Message"].ToString();

                    if (complaintId > 0)
                        return ApiResponse<dynamic>.Ok(new { ComplaintId = complaintId, ComplaintNumber = complaintNumber }, message);

                    return ApiResponse<dynamic>.Fail(message ?? "Failed to create complaint");
                }

                return ApiResponse<dynamic>.Fail("Failed to create complaint");
            }
            catch (Exception ex)
            {
                return ApiResponse<dynamic>.Fail(ex.Message);
            }
        }

        /// <summary>
        /// The public page: the code of a mobile that is not a customer yet is checked and used up. Null = go on, else
        /// why not. Whether the mobile or e-mail is on another login is told only after the code was right.
        /// </summary>
        private async Task<string?> ProveNewCustomer(PublicQuickComplaintRequest_Dto dto)
        {
            var smsOn = await _accountMobileOtp.IsRequired();
            var problem = QuickComplaintRules.Problem(dto, smsOn);
            if (problem != null) return problem;

            dto.MobileNumber = StaffComplaintRules.NormaliseMobile(dto.MobileNumber)!;
            var email = dto.Email?.Trim() ?? string.Empty;

            int otpId;
            var e164 = string.Empty;
            if (smsOn)
            {
                var verified = await _accountMobileOtp.VerifyRegistrationCode(dto.MobileNumber, dto.Code!);
                if (!verified.Success) return QuickComplaintRules.WrongCode;
                (otpId, e164) = verified.Data;
            }
            else
            {
                var verified = await _accountEmailOtp.VerifyRegistrationCode(email, dto.Code!);
                if (!verified.Success) return QuickComplaintRules.WrongCode;
                otpId = verified.Data;
            }

            // before the code is used up, so the same code still works after the e-mail is corrected
            var taken = await GetDataTableByQueryAsync(
                "SELECT TOP 1 CASE WHEN MobileNumber = @MobileNumber THEN 1 ELSE 0 END AS ByMobile FROM dbo.Users WHERE MobileNumber = @MobileNumber OR Email = @Email ORDER BY ByMobile DESC",
                Scoped(
                    SqlParameterHelper.Input("@MobileNumber", dto.MobileNumber),
                    SqlParameterHelper.Input("@Email", email.Length == 0 ? DBNull.Value : email)));
            if (taken != null && taken.Rows.Count > 0)
                return Convert.ToInt32(taken.Rows[0]["ByMobile"]) == 1 ? QuickComplaintRules.MobileTaken
                    : smsOn ? QuickComplaintRules.EmailTaken : QuickComplaintRules.EmailTakenNoSms;

            var used = smsOn
                ? await _accountMobileOtp.ConsumeRegistrationCode(otpId, e164)
                : await _accountEmailOtp.ConsumeRegistrationCode(otpId, email);
            return used ? null : QuickComplaintRules.WrongCode;
        }

        public async Task<ApiResponse<string>> UploadComplaintImage(
      int complaintId,
      string imagePath,
      string imageType,
      int userId,
      string base64,
      string fileName,
      string contentType)
        {
            var parameters = new[]
            {
        SqlParameterHelper.Input("@ComplaintId", complaintId),
        SqlParameterHelper.Input("@ImagePath", imagePath),
        SqlParameterHelper.Input("@ImageType", imageType),
        SqlParameterHelper.Input("@UploadedBy", userId),
        SqlParameterHelper.Input("@ImageData", base64),
        SqlParameterHelper.Input("@ImageName", fileName),
        SqlParameterHelper.Input("@ContentType", contentType)
    };

            var dt = await GetDataTableAsync("sp_Complaint_UploadImage", parameters);

            return ApiResponse<string>.Ok("Uploaded", "Image uploaded successfully");
        }

    }
}
