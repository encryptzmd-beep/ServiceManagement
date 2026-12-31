/** Finance › Audit › Voucher Number Gaps (page 58). */
export interface GapVoucher { voucherId: number; voucherNo: string; date: string; withItems: boolean; }
/** missing, or later: the automatic number has not come so far. */
export interface NumberGap {
  from: number; to: number; fromNo: string; toNo: string; count: number; kind: 'missing' | 'later'; before: GapVoucher | null; after: GapVoucher | null;
  reason: string | null; writtenBy: string | null; writtenAt: string | null;
}
export interface CancelledNo { voucherId: number; voucherNo: string; voucherDate: string; cancelReason: string | null; cancelledAt: string | null; cancelledBy: string | null; withItems: boolean; }
/** A series in one period. used counts the cancelled ones too; stem = the text before the number, in a series typed by hand. */
export interface GapSeries {
  seriesId: number; periodKey: string; stem: string; voucherTypeId: number; typeName: string; seriesName: string; locationId: number; branchName: string | null; firstNo: string | null; lastNo: string | null;
  used: number; cancelled: number; missing: number; toCome: number; gaps: NumberGap[]; cancelledNos: CancelledNo[]; others: string[]; otherCount: number;
}
export interface NumberGaps { year: number; from: string; to: string; locationId: number; years: number[]; branches: { locationId: number; name: string }[]; rows: GapSeries[]; cut: boolean; }
export interface GapReasonSave { year: number; seriesId: number; periodKey: string; stem: string; from: number; to: number; reason: string; }
