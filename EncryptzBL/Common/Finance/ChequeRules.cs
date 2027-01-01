using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of the Cheque Register (page 57) that need no database: what became of a cheque, and the opposite voucher of one that
    /// bounced. The voucher of the cheque is never changed.
    /// </summary>
    public static class ChequeRules
    {
        public const int MaxRows = 5000, MaxNote = 100;
        /// <summary>A bank does not pay a cheque older than this.</summary>
        public const int ValidMonths = 3;

        public static readonly IReadOnlyDictionary<int, string> Reasons = new Dictionary<int, string>
        {
            [1] = "Funds insufficient", [2] = "Signature differs", [3] = "Payment stopped", [4] = "Account closed",
            [5] = "Date of the cheque", [6] = "Amount in words and figures differ", [9] = "Other",
        };

        public static string StatusOf(ChequeDto c, DateTime today)
            => c.BounceId != null ? "bounced" : c.ClearDate != null ? "cleared" : c.ChequeDate.Date > today.Date ? "later"
             : c.ChequeDate.Date.AddMonths(ValidMonths) < today.Date ? "old" : "open";

        /// <summary>The voucher that takes a cheque back: a Payment for a Receipt and the other way round; Journal and Contra stay what they are.</summary>
        public static int OppositeType(int type) => type switch { VoucherRules.Receipt => VoucherRules.Payment, VoucherRules.Payment => VoucherRules.Receipt, _ => type };

        /// <summary>Why the cheque of this line cannot be marked; null when it can.</summary>
        public static string? Problem(ChequeVoucherRow? v, IReadOnlyList<ChequeLineRow> lines, int lineNum)
        {
            if (v == null || !v.MayOpen) return "That cheque is not in a branch you may open.";
            if (v.Status == VoucherRules.StatusCancelled) return $"{v.VoucherNo} was cancelled. Reload the register.";
            if (v.BounceVoucherId != null) return $"This cheque is marked as bounced already ({v.BounceVoucherNo}).";
            if (v.TakesBack) return $"{v.VoucherNo} takes a bounced cheque back: it has no cheque of its own.";
            var line = lines.FirstOrDefault(l => l.LineNum == lineNum);
            if (line == null || line.InstrumentType != 1 || line.LedgerKind != 2) return "That line is no cheque.";
            if (v.VoucherTypeId is not (VoucherRules.Receipt or VoucherRules.Payment or VoucherRules.Journal or VoucherRules.Contra)) return $"The cheque of {v.VoucherNo} cannot be marked here.";
            if (lines.Any(l => l.LineNum != lineNum && l.DrCr == line.DrCr))
                return $"{v.VoucherNo} has other lines beside this cheque ({line.Amount:0.00} of {lines.Where(l => l.DrCr == line.DrCr).Sum(l => l.Amount):0.00}). Enter the return of this cheque as a Journal.";
            return null;
        }

        /// <summary>INV/0412 → INV/0412/B1; when that is taken B2; a bill that came back before (INV/0412/B1) → INV/0412/B2.</summary>
        public static string BackNo(string refNo, ICollection<string> taken)
        {
            var root = Regex.Replace(refNo, @"/B\d+$", "");
            for (var n = 1; ; n++)
            {
                var end = $"/B{n}";
                var no = (root.Length + end.Length > 40 ? root[..(40 - end.Length)] : root) + end;
                if (!taken.Any(t => string.Equals(t, no, StringComparison.OrdinalIgnoreCase)) && !string.Equals(no, refNo, StringComparison.OrdinalIgnoreCase)) return no;
            }
        }

        public sealed record Origin(int LedgerId, string RefNo, int VoucherId);
        public sealed record Opposite(VoucherDto Voucher, List<ChequePlanBillDto> Bills, List<Origin> Origins);

        /// <summary>
        /// Every line on the other side. A bill the cheque settled is owed again as a new reference with the due date of the bill. A
        /// reference or advance the cheque made is closed; what later vouchers used of it is owed again.
        /// </summary>
        public static Opposite Turn(ChequeVoucherRow v, IReadOnlyList<ChequeLineRow> lines, IReadOnlyList<ChequeBillRow> bills, IEnumerable<ChequeRefRow> taken, DateTime date)
        {
            var used = taken.GroupBy(t => t.LedgerId).ToDictionary(g => g.Key, g => g.Select(x => x.RefNo).ToList());
            var shown = new List<ChequePlanBillDto>();
            var origins = new List<Origin>();
            var d = new VoucherDto { VoucherTypeId = OppositeType(v.VoucherTypeId), VoucherDate = date, Reference = v.VoucherNo, Lines = new() };
            foreach (var l in lines.OrderBy(l => l.LineNum))
            {
                var bank = l.LedgerKind == 2;
                var line = new VoucherLineDto
                {
                    LedgerId = l.LedgerId, DrCr = l.DrCr == "D" ? "C" : "D", Amount = l.Amount, CostCentreId = l.CostCentreId, FinProjectId = l.FinProjectId,
                    InstrumentType = bank ? l.InstrumentType : null, InstrumentNo = bank ? l.InstrumentNo : null, InstrumentDate = bank ? l.InstrumentDate : null, Allocations = new(),
                };
                if (l.IsBillWise)
                    foreach (var b in bills.Where(b => b.LineNum == l.LineNum))
                    {
                        var names = used.TryGetValue(l.LedgerId, out var n) ? n : used[l.LedgerId] = new();
                        void Back(decimal amount, DateTime? due, bool advance)
                        {
                            var no = BackNo(b.RefNo ?? v.VoucherNo, names);
                            names.Add(no);
                            line.Allocations.Add(new BillAllocationDto { AllocType = advance ? VoucherRules.Advance : VoucherRules.NewRef, RefNo = no, DueDate = advance ? null : due ?? date, Amount = amount });
                            shown.Add(new ChequePlanBillDto { Party = l.LedgerName, Bill = b.RefNo, BackAs = no, DueDate = advance ? null : due ?? date, Amount = amount });
                            if (b.OriginVoucherId is int o && !advance) origins.Add(new Origin(l.LedgerId, no, o));
                        }
                        if (b.AllocType == VoucherRules.AgainstRef) Back(b.Amount, b.DueDate, b.OfAdvance);
                        else if (b.AllocType == VoucherRules.OnAccount)
                        {
                            line.Allocations.Add(new BillAllocationDto { AllocType = VoucherRules.OnAccount, Amount = b.Amount });
                            shown.Add(new ChequePlanBillDto { Party = l.LedgerName, Amount = b.Amount, Kind = "account" });
                        }
                        else
                        {
                            var left = b.Amount - b.Used;
                            if (left > 0)
                            {
                                line.Allocations.Add(new BillAllocationDto { AllocType = VoucherRules.AgainstRef, AgainstAllocationId = b.AllocationId, Amount = left });
                                shown.Add(new ChequePlanBillDto { Party = l.LedgerName, Bill = b.RefNo, Amount = left, Kind = "closed" });
                            }
                            if (b.Used > 0) Back(b.Used, null, false);
                        }
                    }
                d.Lines.Add(line);
            }
            return new Opposite(d, shown, origins);
        }

        public static string Narration(string? chequeNo, int reason, string? note)
            => $"Cheque {(string.IsNullOrWhiteSpace(chequeNo) ? "" : chequeNo.Trim() + " ")}came back: {Reasons[reason]}.{(note == null ? "" : " " + note)}";

        /// <summary>Trims it; null when it may be saved, else why not.</summary>
        public static string? Check(ChequeBounceDto d, DateTime voucherDate, string voucherNo, DateTime today)
        {
            d.Note = string.IsNullOrWhiteSpace(d.Note) ? null : d.Note.Trim();
            d.ManualNo = string.IsNullOrWhiteSpace(d.ManualNo) ? null : d.ManualNo.Trim();
            if (d.Date == null) return "Enter the date the cheque came back.";
            if (d.Date.Value.Date < voucherDate.Date) return $"The cheque cannot come back before {voucherDate:dd-MM-yyyy}, the date of {voucherNo}.";
            if (d.Date.Value.Date > today.Date) return "The date is after today.";
            if (!Reasons.ContainsKey(d.Reason)) return "Choose the reason.";
            if (d.Reason == 9 && d.Note == null) return "Type the reason in the note.";
            return d.Note?.Length > MaxNote ? $"The note is at most {MaxNote} characters." : null;
        }

        /// <summary>What fin.sp_Cheque_BounceLink reads.</summary>
        public static string LinkJson(ChequeBounceDto d, IEnumerable<Origin> origins)
            => JsonSerializer.Serialize(new { voucherId = d.VoucherId, version = d.Version, lineNum = d.LineNum, reason = d.Reason, note = d.Note, origins = origins.Select(o => new { ledgerId = o.LedgerId, refNo = o.RefNo, voucherId = o.VoucherId }) });
    }
}
