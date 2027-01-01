/** Finance › Audit › Audit Trail: the vouchers (ProjectDB 136). */

/** M changed and cancelled, C entered, U changed, E approved / sent back / closed, X cancelled, A all. */
export type TrailKind = 'M' | 'C' | 'U' | 'E' | 'X' | 'A';
export interface VoucherTrailChange { field: string; /** The item of an item line. */ sub?: string | null; /** A value may have more than one line. */ old: string; new: string; }
export interface VoucherTrailRow {
  auditId: number; voucherId: number; version: number; action: 'C' | 'U' | 'E' | 'X'; actionText: string;
  userId?: number | null; userName?: string | null; at: string; ip?: string | null;
  voucherNo: string; voucherDate: string; voucherTypeId: number; typeName: string; locationId: number; branchName?: string | null; party?: string | null;
  /** The amount before, only when it is another one. */
  oldAmount?: number | null;
  /** None: a voucher without an amount (stock). */
  amount?: number | null;
  summary: string;
  /** Days after the voucher was entered. */
  daysLater: number; withItems: boolean; transferId?: number | null; changes: VoucherTrailChange[];
}
export interface VoucherTrailPage { rows: VoucherTrailRow[]; hasMore: boolean; }
export interface VoucherTrailSummary { changed: number; changedVouchers: number; amountChanged: number; amountVouchers: number; cancelled: number; laterDay: number; }
export interface TrailChoice { id: number; name: string; }
export interface VoucherTrailFilters { /** The branch the person is working in. */ locationId: number; branches: TrailChoice[]; types: TrailChoice[]; users: TrailChoice[]; }
export interface VoucherTrailQuery { from: string; to: string; type?: number | null; branch?: number | null; userId?: number | null; kind?: TrailKind; search?: string | null; beforeId?: number | null; take?: number; }
