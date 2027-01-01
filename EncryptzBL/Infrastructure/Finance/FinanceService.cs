using System.Data;
using System.Globalization;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance Settings on the company database (ProjectDB/62_Finance_Foundation.sql).</summary>
    public sealed class FinanceService : BaseRepository, IFinanceService
    {
        /// <summary>Said when the company database has no fin tables yet (ProjectDB/62 was not run).</summary>
        public const string NotSetUp = "Finance is not set up in your company's database yet. Ask Encryptz to finish it";

        public FinanceService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(NotSetUp); }
        }

        private static (bool Ok, string Message, int Id) Answer(DataTable dt)
        {
            if (dt.Rows.Count == 0) return (false, "Could not save. Please try again", 0);
            var r = dt.Rows[0];
            return (Convert.ToInt32(r["Success"]) == 1, r["Message"]?.ToString() ?? "", r["Id"] == DBNull.Value ? 0 : Convert.ToInt32(r["Id"]));
        }

        private Task Audit(int companyId, string entity, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", entity), In("@EntityId", id), In("@Action", action.ToString()),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });

        public async Task EnsureDefaults(int companyId, int userId)
        {
            try { await ExecuteAsync("fin.sp_EnsureDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { /* answered as NotSetUp by the reads */ }
        }

        // ── settings ──────────────────────────────────────────────────────────

        public Task<ApiResponse<FinanceSettingsDto>> GetSettings(int companyId) => Guard(async () =>
        {
            var dto = new FinanceSettingsDto();
            var dt = await GetDataTableAsync("fin.sp_Settings_Get", new[] { In("@CompanyId", companyId), In("@LocationId", 0) });
            DateTime? last = null;
            foreach (DataRow r in dt.Rows)
            {
                dto.Values[r["SettingKey"].ToString()!] = r["SettingValue"]?.ToString() ?? "";
                var at = r["ModifiedAt"] == DBNull.Value ? (DateTime?)null : Convert.ToDateTime(r["ModifiedAt"]);
                if (r["ModifiedBy"] != DBNull.Value && at != null && (last == null || at > last))
                {
                    last = at;
                    dto.LastChangedBy = r["ModifiedByName"]?.ToString();
                }
            }
            dto.LastChangedAt = last;
            dto.Years = await GetListAsync<FinancialYearDto>("fin.sp_FinancialYear_List", new[] { In("@CompanyId", companyId) });
            return ApiResponse<FinanceSettingsDto>.Ok(dto);
        });

        public Task<ApiResponse<FinanceSettingsDto>> SaveSettings(int companyId, int userId, string? ip, FinanceSettingsSaveDto dto) => Guard(async () =>
        {
            if (dto?.Values == null || dto.Values.Count == 0) return ApiResponse<FinanceSettingsDto>.Fail("Nothing to save.");
            foreach (var (key, value) in dto.Values)
            {
                var problem = FinanceRules.SettingProblem(key, value);
                if (problem != null) return ApiResponse<FinanceSettingsDto>.Fail(problem);
            }
            // switching Finance on is done by the switch-on wizard (openings must balance first)
            if (dto.Values.TryGetValue("Finance.Enabled", out var on) && on == "1")
                return ApiResponse<FinanceSettingsDto>.Fail("Finance is switched on with the switch-on wizard.");

            foreach (var (key, raw) in dto.Values)
            {
                var value = raw.Trim();
                if (key == "Books.StartDate")
                    await GetDataTableAsync("fin.sp_BooksStart_Save", new[]
                    {
                        In("@CompanyId", companyId), In("@StartDate", DateTime.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture)),
                        In("@UserId", userId), In("@Ip", ip),
                    });
                else
                    await GetDataTableAsync("fin.sp_Setting_Save", new[]
                    {
                        In("@CompanyId", companyId), In("@LocationId", 0), In("@SettingKey", key), In("@Value", value),
                        In("@UserId", userId), In("@Ip", ip),
                    });
            }
            var fresh = await GetSettings(companyId);
            return fresh.Success ? ApiResponse<FinanceSettingsDto>.Ok(fresh.Data!, "Saved.") : fresh;
        });

        // ── branches, cost centres, projects ─────────────────────────────────

        public Task<ApiResponse<FinanceStructureDto>> GetStructure(int companyId, bool includeInactive) => Guard(async () =>
        {
            var dto = new FinanceStructureDto
            {
                Branches = await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }),
            };
            await FillLuts(companyId, dto.Branches);
            var ds = await GetDataSetAsync("fin.sp_Structure_List", new[] { In("@CompanyId", companyId), In("@IncludeInactive", includeInactive) });
            dto.CostCentres = ds.Tables[0].ToList<CostCentreDto>();
            dto.Projects = ds.Tables[1].ToList<FinProjectDto>();
            return ApiResponse<FinanceStructureDto>.Ok(dto);
        });

        /// <summary>The LUT of each branch (script 92): the one valid today, else the latest; none while 92 has not run.</summary>
        private async Task FillLuts(int companyId, List<FinanceBranchDto> branches)
        {
            List<BranchLutDto> all;
            try { all = await GetListAsync<BranchLutDto>("fin.sp_BranchLut_List", new[] { In("@CompanyId", companyId) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return; }
            var today = DateTime.UtcNow.AddMinutes(330).Date;
            foreach (var b in branches)
                if (BranchLutRules.Current(all.Where(l => l.LocationId == b.LocationId), today) is { } lut)
                { b.LutArn = lut.Arn; b.LutFrom = lut.ValidFrom; b.LutTo = lut.ValidTo; }
        }

        public async Task<PrintBranchDto?> GetPrintBranch(int companyId, int locationId)
        {
            if (locationId <= 0) return null;
            var t = await GetDataTableByQueryAsync(
                "SELECT LocationName, IsHeadOffice, LegalName, GSTIN, GstRegType, InvoiceAddress, InvoicePin, Address, City " +
                "FROM dbo.Locations WHERE CompanyId = @CompanyId AND LocationId = @LocationId",
                new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return t.ToList<PrintBranchDto>().FirstOrDefault();
        }

        public Task<ApiResponse<int>> SaveBranch(int companyId, int userId, string? ip, FinanceBranchDto dto) => Guard(async () =>
        {
            if (dto == null || dto.LocationId <= 0) return ApiResponse<int>.Fail("Choose a branch.");
            var gstin = string.IsNullOrWhiteSpace(dto.GSTIN) ? null : dto.GSTIN.Trim().ToUpperInvariant();
            var regType = dto.GstRegType ?? (gstin == null ? 3 : 1);
            if (regType is < 1 or > 3) return ApiResponse<int>.Fail("Choose the GST registration type.");
            if (regType != 3 && gstin == null) return ApiResponse<int>.Fail("Enter the GSTIN of a registered branch.");
            if (regType == 3) gstin = null;
            if (gstin != null && FinanceRules.GstinProblem(gstin) is { } bad) return ApiResponse<int>.Fail(bad);

            var code = string.IsNullOrWhiteSpace(dto.LocationCode) ? null : dto.LocationCode.Trim().ToUpperInvariant();
            if (code != null && !System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Z0-9]{1,5}$"))
                return ApiResponse<int>.Fail("The branch code is 1 to 5 letters or digits (used in voucher numbers).");
            var state = FinanceRules.StateOfGstin(gstin) ?? (string.IsNullOrWhiteSpace(dto.StateCode) ? null : dto.StateCode.Trim());
            if (state != null && !FinanceRules.States.ContainsKey(state)) return ApiResponse<int>.Fail("Choose the state.");
            if ((dto.LegalName ?? "").Length > 200 || (dto.TradeName ?? "").Length > 200 || (dto.InvoiceAddress ?? "").Length > 500)
                return ApiResponse<int>.Fail("A name or the address is too long.");
            var pin = string.IsNullOrWhiteSpace(dto.InvoicePin) ? null : dto.InvoicePin.Trim();
            if (pin != null && !System.Text.RegularExpressions.Regex.IsMatch(pin, "^[1-9][0-9]{5}$")) return ApiResponse<int>.Fail("The PIN code has 6 digits.");

            var old = (await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }))
                .FirstOrDefault(b => b.LocationId == dto.LocationId);
            if (old == null) return ApiResponse<int>.Fail("Branch not found.");
            if (BranchLutRules.Problem(dto.LutArn, dto.LutFrom, dto.LutTo, regType == 1) is { } lutProblem) return ApiResponse<int>.Fail(lutProblem);
            await FillLuts(companyId, new List<FinanceBranchDto> { old });
            var lutArn = BranchLutRules.Clean(dto.LutArn);
            var lutChanged = lutArn != null && (lutArn != old.LutArn || dto.LutFrom?.Date != old.LutFrom?.Date || dto.LutTo?.Date != old.LutTo?.Date);

            // the LUT first: a refused LUT (dates of another one) leaves the branch as it was
            if (lutChanged)
            {
                var l = Answer(await GetDataTableAsync("fin.sp_BranchLut_Save", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", dto.LocationId), In("@Arn", lutArn), In("@ValidFrom", dto.LutFrom!.Value.Date),
                    In("@ValidTo", dto.LutTo!.Value.Date), In("@UserId", userId),
                }));
                if (!l.Ok) return ApiResponse<int>.Fail(l.Message);
            }
            var a = Answer(await GetDataTableAsync("fin.sp_Branch_SaveGst", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", dto.LocationId), In("@LocationCode", code), In("@GSTIN", gstin),
                In("@GstRegType", regType), In("@LegalName", Clean(dto.LegalName)), In("@TradeName", Clean(dto.TradeName)),
                In("@StateCode", state), In("@InvoiceAddress", Clean(dto.InvoiceAddress)), In("@InvoicePin", pin),
                In("@IsHeadOffice", dto.IsHeadOffice),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            await Audit(companyId, "Branch", dto.LocationId, 'U', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("LUT", BranchLutRules.Text(old.LutArn, old.LutFrom, old.LutTo), lutChanged ? BranchLutRules.Text(lutArn, dto.LutFrom, dto.LutTo) : BranchLutRules.Text(old.LutArn, old.LutFrom, old.LutTo)),
                ("Code", old.LocationCode, code), ("GSTIN", old.GSTIN?.Trim(), gstin), ("Registration", old.GstRegType, regType),
                ("Legal name", old.LegalName, Clean(dto.LegalName)), ("Trade name", old.TradeName, Clean(dto.TradeName)),
                ("State", old.StateCode, state), ("Invoice address", old.InvoiceAddress, Clean(dto.InvoiceAddress)),
                ("PIN", old.InvoicePin, pin), ("Head office", old.IsHeadOffice, dto.IsHeadOffice || old.IsHeadOffice),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        public Task<ApiResponse<int>> SaveCostCentre(int companyId, int userId, string? ip, CostCentreDto dto) => Guard(async () =>
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Name)) return ApiResponse<int>.Fail("Enter the cost centre name.");
            if (dto.Name.Trim().Length > 100 || (dto.Code ?? "").Length > 20) return ApiResponse<int>.Fail("The name or code is too long.");
            var old = dto.CostCentreId > 0
                ? (await GetStructure(companyId, true)).Data?.CostCentres.FirstOrDefault(c => c.CostCentreId == dto.CostCentreId)
                : null;
            var a = Answer(await GetDataTableAsync("fin.sp_CostCentre_Save", new[]
            {
                In("@CompanyId", companyId), In("@CostCentreId", dto.CostCentreId), In("@LocationId", dto.LocationId),
                In("@Code", Clean(dto.Code)), In("@Name", dto.Name.Trim()), In("@IsActive", dto.IsActive), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            await Audit(companyId, "CostCentre", a.Id, old == null ? 'C' : dto.IsActive ? 'U' : 'D', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Name", old?.Name, dto.Name.Trim()), ("Code", old?.Code, Clean(dto.Code)), ("Active", old?.IsActive, dto.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        public Task<ApiResponse<int>> SaveProject(int companyId, int userId, string? ip, FinProjectDto dto) => Guard(async () =>
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Name)) return ApiResponse<int>.Fail("Enter the project name.");
            if (dto.Name.Trim().Length > 150 || (dto.Code ?? "").Length > 20) return ApiResponse<int>.Fail("The name or code is too long.");
            if (dto.Status is not (1 or 2)) return ApiResponse<int>.Fail("Choose Active or Closed.");
            var old = dto.FinProjectId > 0
                ? (await GetStructure(companyId, true)).Data?.Projects.FirstOrDefault(p => p.FinProjectId == dto.FinProjectId)
                : null;
            var a = Answer(await GetDataTableAsync("fin.sp_Project_Save", new[]
            {
                In("@CompanyId", companyId), In("@FinProjectId", dto.FinProjectId), In("@CostCentreId", dto.CostCentreId),
                In("@Code", Clean(dto.Code)), In("@Name", dto.Name.Trim()), In("@CustomerLedgerId", dto.CustomerLedgerId is > 0 ? dto.CustomerLedgerId : null),
                In("@StartDate", dto.StartDate?.Date), In("@EndDate", dto.EndDate?.Date), In("@Status", dto.Status),
                In("@IsActive", dto.IsActive), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            // History shows the customer by name, as the saved row reads it
            var customer = dto.CustomerLedgerId is > 0
                ? (await GetStructure(companyId, true)).Data?.Projects.FirstOrDefault(p => p.FinProjectId == a.Id)?.CustomerName
                : null;
            await Audit(companyId, "Project", a.Id, old == null ? 'C' : dto.IsActive ? 'U' : 'D', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Name", old?.Name, dto.Name.Trim()), ("Code", old?.Code, Clean(dto.Code)), ("Cost centre", old?.CostCentreId, dto.CostCentreId),
                ("Customer", old?.CustomerName, customer),
                ("Start", old?.StartDate, dto.StartDate?.Date), ("End", old?.EndDate, dto.EndDate?.Date),
                ("Status", old?.Status, dto.Status), ("Active", old?.IsActive, dto.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        // ── numbering ────────────────────────────────────────────────────────

        private static NumberFormat FormatOf(VoucherSeriesDto s) => new()
        {
            PrefixText = s.PrefixText, SuffixText = s.SuffixText, Separator = s.Separator, IncludeBranch = s.IncludeBranch,
            BranchCode = s.LocationCode, FyFormat = s.FyFormat, IncludeMonth = s.IncludeMonth, PartOrder = s.PartOrder, Digits = s.Digits,
        };

        public SeriesPreviewDto PreviewSeries(VoucherSeriesDto dto, DateTime today)
        {
            var f = VoucherRules.InPeriod(FormatOf(dto), dto.RestartOn, dto.PlainOn, today);
            var next = FinanceRules.FormatNumber(f, Math.Max(dto.LastNo + 1, dto.StartNo), today);
            return new SeriesPreviewDto
            {
                NextNumber = next,
                Length = next.Length,
                LongestLength = FinanceRules.LongestNumberLength(f),
                MaxLength = FinanceRules.GstNumberMaxLength,
                Problem = FinanceRules.SeriesProblem(f),
            };
        }

        public Task<ApiResponse<VoucherSeriesListDto>> GetSeries(int companyId) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_Series_List", new[] { In("@CompanyId", companyId) });
            var list = new VoucherSeriesListDto
            {
                Series = ds.Tables[0].ToList<VoucherSeriesDto>(),
                UserDefaults = ds.Tables[1].ToList<UserSeriesDefaultDto>(),
                Users = ds.Tables.Count > 2 ? ds.Tables[2].ToList<FinanceUserDto>() : new(),
                Roles = ds.Tables.Count > 3 ? ds.Tables[3].ToList<FinanceRoleDto>() : new(),
            };
            var today = TimeHelper.IndianNow;
            // the counter goes on; the start number is for a year (month) that has no number yet
            foreach (var s in list.Series)
                s.NextNumber = FinanceRules.FormatNumber(VoucherRules.InPeriod(FormatOf(s), s.RestartOn, s.PlainOn, today), s.LastNo > 0 ? s.LastNo + 1 : s.StartNo, today);
            list.Types = list.Series.GroupBy(s => s.VoucherTypeId)
                .Select(g => new VoucherTypeDto { VoucherTypeId = g.Key, Name = g.First().VoucherTypeName })
                .OrderBy(t => t.VoucherTypeId).ToList();
            return ApiResponse<VoucherSeriesListDto>.Ok(list);
        });

        public Task<ApiResponse<int>> SaveSeries(int companyId, int userId, string? ip, VoucherSeriesDto dto) => Guard(async () =>
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Name)) return ApiResponse<int>.Fail("Enter the series name.");
            if (dto.Name.Trim().Length > 60) return ApiResponse<int>.Fail("The series name is too long.");
            if (dto.StartNo < 1) return ApiResponse<int>.Fail("The start number is 1 or more.");
            if (dto.RestartOn is < 0 or > 2 || dto.Method is < 1 or > 3) return ApiResponse<int>.Fail("Choose the restart and the method.");
            if (dto.AllowedRoleIds is { Length: > 0 } roles && !System.Text.RegularExpressions.Regex.IsMatch(roles, "^[0-9]+(,[0-9]+)*$"))
                return ApiResponse<int>.Fail("Choose the roles again.");

            var list = (await GetSeries(companyId)).Data;
            var branch = (await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }))
                .FirstOrDefault(b => b.LocationId == dto.LocationId);
            if (branch == null) return ApiResponse<int>.Fail("Branch not found.");
            dto.LocationCode = branch.LocationCode;
            if (dto.IncludeBranch && string.IsNullOrWhiteSpace(branch.LocationCode))
                return ApiResponse<int>.Fail($"Give {branch.LocationName} a branch code first (Branches & GST).");
            var problem = FinanceRules.SeriesProblem(FormatOf(dto));
            if (problem != null) return ApiResponse<int>.Fail(problem);

            var old = list?.Series.FirstOrDefault(s => s.SeriesId == dto.SeriesId);
            var a = Answer(await GetDataTableAsync("fin.sp_Series_Save", new[]
            {
                In("@CompanyId", companyId), In("@SeriesId", dto.SeriesId), In("@VoucherTypeId", dto.VoucherTypeId), In("@LocationId", dto.LocationId),
                In("@Name", dto.Name.Trim()), In("@PrefixText", Clean(dto.PrefixText)), In("@SuffixText", Clean(dto.SuffixText)),
                In("@Separator", string.IsNullOrEmpty(dto.Separator) ? null : dto.Separator), In("@IncludeBranch", dto.IncludeBranch),
                In("@FyFormat", dto.FyFormat), In("@IncludeMonth", dto.IncludeMonth), In("@PartOrder", dto.PartOrder),
                In("@Digits", dto.Digits), In("@StartNo", dto.StartNo), In("@RestartOn", dto.RestartOn), In("@Method", dto.Method),
                In("@RenumberOn", dto.RenumberOn), In("@PreventDuplicate", dto.PreventDuplicate), In("@AllowedRoleIds", Clean(dto.AllowedRoleIds)),
                In("@IsDefault", dto.IsDefault), In("@IsActive", dto.IsActive), In("@UserId", userId),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            await Audit(companyId, "VoucherSeries", a.Id, old == null ? 'C' : 'U', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Name", old?.Name, dto.Name.Trim()), ("Prefix", old?.PrefixText, Clean(dto.PrefixText)), ("Suffix", old?.SuffixText, Clean(dto.SuffixText)),
                ("Separator", old?.Separator, dto.Separator), ("Branch code", old?.IncludeBranch, dto.IncludeBranch), ("Year format", old?.FyFormat, dto.FyFormat),
                ("Month", old?.IncludeMonth, dto.IncludeMonth), ("Part order", old?.PartOrder, dto.PartOrder), ("Digits", old?.Digits, dto.Digits),
                ("Start number", old?.StartNo, dto.StartNo), ("Restart", old?.RestartOn, dto.RestartOn), ("Method", old?.Method, dto.Method),
                ("Renumbering", old?.RenumberOn, dto.RenumberOn), ("Prevent duplicates", old?.PreventDuplicate, dto.PreventDuplicate),
                ("Roles", old?.AllowedRoleIds, Clean(dto.AllowedRoleIds)), ("Default", old?.IsDefault, dto.IsDefault), ("Active", old?.IsActive, dto.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        public Task<ApiResponse<int>> SaveUserSeriesDefault(int companyId, UserSeriesDefaultDto dto) => Guard(async () =>
        {
            if (dto == null || dto.UserId <= 0) return ApiResponse<int>.Fail("Choose the user.");
            var a = Answer(await GetDataTableAsync("fin.sp_UserSeriesDefault_Save", new[]
            {
                In("@CompanyId", companyId), In("@UserId", dto.UserId), In("@VoucherTypeId", dto.VoucherTypeId),
                In("@LocationId", dto.LocationId), In("@SeriesId", dto.SeriesId),
            }));
            return a.Ok ? ApiResponse<int>.Ok(a.Id, a.Message) : ApiResponse<int>.Fail(a.Message);
        });

        // ── approvals, audit ─────────────────────────────────────────────────

        public Task<ApiResponse<List<ApprovalRuleDto>>> GetApprovalRules(int companyId) => Guard(async () =>
            ApiResponse<List<ApprovalRuleDto>>.Ok(await GetListAsync<ApprovalRuleDto>("fin.sp_ApprovalRule_List", new[] { In("@CompanyId", companyId) })));

        public Task<ApiResponse<int>> SaveApprovalRule(int companyId, int userId, string? ip, ApprovalRuleDto dto) => Guard(async () =>
        {
            if (dto == null || dto.VoucherTypeId <= 0) return ApiResponse<int>.Fail("Choose the voucher type.");
            // an old rule of another type may be taken away, not made: no save would look at it
            if (dto.IsActive && !ApprovalRules.Types.Contains(dto.VoucherTypeId)) return ApiResponse<int>.Fail("Approvals are for Purchase Order, Purchase, Payment and Journal.");
            if (dto.MinAmount < 0) return ApiResponse<int>.Fail("The amount cannot be negative.");
            if (dto.ApproverRoleId <= 0) return ApiResponse<int>.Fail("Choose who approves.");
            var a = Answer(await GetDataTableAsync("fin.sp_ApprovalRule_Save", new[]
            {
                In("@CompanyId", companyId), In("@ApprovalRuleId", dto.ApprovalRuleId), In("@VoucherTypeId", dto.VoucherTypeId),
                In("@LocationId", dto.LocationId), In("@MinAmount", dto.MinAmount), In("@ApproverRoleId", dto.ApproverRoleId), In("@IsActive", dto.IsActive),
            }));
            if (!a.Ok) return ApiResponse<int>.Fail(a.Message);
            await Audit(companyId, "ApprovalRule", a.Id, dto.ApprovalRuleId == 0 ? 'C' : 'U', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Voucher type", null, dto.VoucherTypeId), ("Branch", null, dto.LocationId), ("Above amount", null, dto.MinAmount),
                ("Approver role", null, dto.ApproverRoleId), ("Active", null, dto.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(a.Id, a.Message);
        });

        private static readonly HashSet<string> AuditEntities = new(AuditTrailRules.Entities, StringComparer.Ordinal);

        public Task<ApiResponse<List<FinanceAuditDto>>> GetAudit(int companyId, string entityName, int? entityId) => Guard(async () =>
        {
            if (!AuditEntities.Contains(entityName ?? "")) return ApiResponse<List<FinanceAuditDto>>.Fail("Unknown history.");
            return ApiResponse<List<FinanceAuditDto>>.Ok(await GetListAsync<FinanceAuditDto>("fin.sp_MasterAudit_List", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", entityName), In("@EntityId", entityId), In("@Top", 200),
            }));
        });
    }
}
