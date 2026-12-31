using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.ChequeRules;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceChequeService
    {
        Task<ApiResponse<ChequeRegisterDto>> Register(Gstr1Caller who, ChequeQueryDto q);
        /// <summary>What marking the cheque enters. mayMake: the voucher types this person has Create on.</summary>
        Task<ApiResponse<ChequePlanDto>> Plan(Gstr1Caller who, int userId, IReadOnlyCollection<int> mayMake, int voucherId, int lineNum);
        Task<ApiResponse<VoucherSavedDto>> Bounce(Gstr1Caller who, int userId, string? ip, IReadOnlyCollection<int> mayMake, ChequeBounceDto dto);
        /// <summary>Cancels the opposite voucher of the cheque's voucher. mayCancel: the types this person may cancel.</summary>
        Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, IReadOnlyCollection<int> mayCancel, ChequeUndoDto dto);
    }

    /// <summary>Cheque Register (page 57) on the tenant database (ProjectDB/132_Finance_Cheque_Register.sql): of the branches the person may open.</summary>
    public sealed class FinanceChequeService : BaseRepository, IFinanceChequeService
    {
        private readonly IFinanceVoucherService _vouchers;
        public FinanceChequeService(DbHelper db, IFinanceVoucherService vouchers) : base(db) => _vouchers = vouchers;

        private static readonly IReadOnlyDictionary<int, string> Pages = new Dictionary<int, string> { [VoucherRules.Receipt] = "Receipt", [VoucherRules.Payment] = "Payment", [VoucherRules.Journal] = "Journal", [VoucherRules.Contra] = "Contra" };

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        public Task<ApiResponse<ChequeRegisterDto>> Register(Gstr1Caller who, ChequeQueryDto q) => Guard(async () =>
        {
            if (who.LocationId <= 0) return ApiResponse<ChequeRegisterDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new();
            var today = Today();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, today);
            if (problem != null) return ApiResponse<ChequeRegisterDto>.Fail(problem);
            var ds = await GetDataSetAsync("fin.sp_Cheque_Register", new[]
            {
                In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin), In("@Issued", q.Issued), In("@From", from), In("@To", to),
                In("@LedgerId", q.LedgerId is > 0 ? q.LedgerId : null), In("@LocationId", q.LocationId is > 0 ? q.LocationId : null), In("@Take", R.MaxRows + 1),
            });
            var rows = ds.Tables[2].ToList<ChequeDto>();
            var d = new ChequeRegisterDto
            {
                From = from, To = to, Today = today, LocationId = who.LocationId, Cut = rows.Count > R.MaxRows, Rows = rows.Take(R.MaxRows).ToList(),
                Branches = Names(ds.Tables[0], "LocationId"), Banks = Names(ds.Tables[1], "LedgerId"),
            };
            foreach (var c in d.Rows) c.Status = R.StatusOf(c, today);
            return ApiResponse<ChequeRegisterDto>.Ok(d);
        });

        private static List<ChequeNameDto> Names(System.Data.DataTable t, string id) => t.Rows.Cast<System.Data.DataRow>().Select(r => new ChequeNameDto { Id = Convert.ToInt32(r[id]), Name = r["Name"]?.ToString() ?? "" }).ToList();

        private sealed record Data(ChequeVoucherRow? Voucher, List<ChequeLineRow> Lines, List<ChequeBillRow> Bills, List<ChequeRefRow> Taken);
        private async Task<Data> Read(Gstr1Caller who, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_Cheque_BouncePlan", new[] { In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin), In("@VoucherId", voucherId) });
            return new Data(ds.Tables[0].ToList<ChequeVoucherRow>().FirstOrDefault(), ds.Tables[1].ToList<ChequeLineRow>(), ds.Tables[2].ToList<ChequeBillRow>(), ds.Tables[3].ToList<ChequeRefRow>());
        }

        /// <summary>The voucher, when its cheque may be marked by this person.</summary>
        private async Task<(Data Data, string? Problem)> Open(Gstr1Caller who, IReadOnlyCollection<int> mayMake, int voucherId, int lineNum)
        {
            var d = await Read(who, voucherId);
            if (R.Problem(d.Voucher, d.Lines, lineNum) is { } why) return (d, why);
            var type = R.OppositeType(d.Voucher!.VoucherTypeId);
            return (d, mayMake.Contains(type) ? null : $"This enters a {Pages[type]} voucher: you need Create on Finance › {Pages[type]}. Ask the owner to tick it in Users & Roles.");
        }

        public Task<ApiResponse<ChequePlanDto>> Plan(Gstr1Caller who, int userId, IReadOnlyCollection<int> mayMake, int voucherId, int lineNum) => Guard(async () =>
        {
            var (d, problem) = await Open(who, mayMake, voucherId, lineNum);
            if (problem != null) return ApiResponse<ChequePlanDto>.Fail(problem);
            var v = d.Voucher!;
            var o = R.Turn(v, d.Lines, d.Bills, d.Taken, Today());
            var made = await _vouchers.NewVoucher(who.CompanyId, v.LocationId, userId, o.Voucher.VoucherTypeId, Today());
            if (!made.Success) return ApiResponse<ChequePlanDto>.Fail(made.Message);
            var series = made.Data!.Series.FirstOrDefault(s => s.SeriesId == made.Data.SeriesId);
            var line = d.Lines.First(l => l.LineNum == lineNum);
            return ApiResponse<ChequePlanDto>.Ok(new ChequePlanDto
            {
                VoucherId = v.VoucherId, LineNum = lineNum, VoucherNo = v.VoucherNo, VoucherDate = v.VoucherDate, Version = v.Version, ChequeNo = line.InstrumentNo, Amount = line.Amount,
                NewTypeId = o.Voucher.VoucherTypeId, NextNo = series?.NextNo, NumberByHand = series?.Method == 3, Bills = o.Bills,
                Lines = o.Voucher.Lines.Select((l, i) => new ChequePlanLineDto { Name = d.Lines.OrderBy(x => x.LineNum).ElementAt(i).LedgerName, DrCr = l.DrCr, Amount = l.Amount }).OrderBy(l => l.DrCr == "D" ? 0 : 1).ToList(),
            });
        });

        public Task<ApiResponse<VoucherSavedDto>> Bounce(Gstr1Caller who, int userId, string? ip, IReadOnlyCollection<int> mayMake, ChequeBounceDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<VoucherSavedDto>.Fail("Nothing to save.");
            var (d, problem) = await Open(who, mayMake, dto.VoucherId, dto.LineNum);
            problem ??= R.Check(dto, d.Voucher!.VoucherDate, d.Voucher.VoucherNo, Today());
            if (problem != null) return ApiResponse<VoucherSavedDto>.Fail(problem);
            var v = d.Voucher!;
            var o = R.Turn(v, d.Lines, d.Bills, d.Taken, dto.Date!.Value.Date);
            var made = await _vouchers.NewVoucher(who.CompanyId, v.LocationId, userId, o.Voucher.VoucherTypeId, dto.Date);
            if (!made.Success) return ApiResponse<VoucherSavedDto>.Fail(made.Message);
            o.Voucher.SeriesId = made.Data!.SeriesId ?? 0;
            // only a series numbered by hand takes a number
            o.Voucher.ManualNo = made.Data.Series.FirstOrDefault(s => s.SeriesId == made.Data.SeriesId)?.Method == 3 ? dto.ManualNo : null;
            o.Voucher.Narration = R.Narration(d.Lines.First(l => l.LineNum == dto.LineNum).InstrumentNo, dto.Reason, dto.Note);
            return await _vouchers.SaveBounce(who.CompanyId, v.LocationId, userId, ip, o.Voucher, R.LinkJson(dto, o.Origins));
        });

        public Task<ApiResponse<int>> Undo(Gstr1Caller who, int userId, string? ip, IReadOnlyCollection<int> mayCancel, ChequeUndoDto dto) => Guard(async () =>
        {
            if (string.IsNullOrWhiteSpace(dto?.Reason)) return ApiResponse<int>.Fail("Type why the bounce is undone.");
            var v = (await Read(who, dto.VoucherId)).Voucher;
            if (v == null || !v.MayOpen) return ApiResponse<int>.Fail("That cheque is not in a branch you may open.");
            if (v.BounceVoucherId is not int id || v.BounceVoucherTypeId is not int type) return ApiResponse<int>.Fail("The bounce was undone already. Reload the register.");
            if (!mayCancel.Contains(type)) return ApiResponse<int>.Fail($"This cancels {v.BounceVoucherNo}: you need Cancel on Finance › {Pages[type]}. Ask the owner to tick it in Users & Roles.");
            var back = await _vouchers.GetAny(who.CompanyId, v.LocationId, id);
            if (!back.Success) return ApiResponse<int>.Fail(back.Message);
            return await _vouchers.Cancel(who.CompanyId, v.LocationId, userId, ip, type, id, new VoucherCancelDto { Version = back.Data!.Version, Reason = dto.Reason });
        });
    }
}
