/** Filed Returns (page 53, ProjectDB 121): which GSTR-1 and GSTR-3B were filed, and what was changed after that. */
export interface GstFiledMark {
  filedId: number; /** 1 GSTR-1, 3 GSTR-3B. */ returnType: number; fromDate: string; toDate: string; isQuarter: boolean; filedOn: string; arn: string | null; note: string | null;
  documents: number; taxable: number; tax: number; credit: number | null; cash: number | null; markedAt: string; markedByName: string | null; touched: boolean; changes: number;
}
export interface GstFiledFigures { documents: number; taxable: number; tax: number; credit: number | null; cash: number | null; musts: number; }
export interface GstFiledStatus { gstin: string; ym: number; quarter: boolean; from: string; to: string; due: string; over: boolean; filed: GstFiledMark | null; now: GstFiledFigures | null; }
export interface GstFiledPeriod { ym: number; from: string; to: string; over: boolean; due1: string; due3: string; gstr1: GstFiledMark | null; gstr3b: GstFiledMark | null; }
export interface GstFiledChange {
  key: string; returns: number[]; fromDate: string; toDate: string; isQuarter: boolean; voucherId: number; voucherTypeId: number; transferId: number | null; locationId: number; branchName: string | null;
  voucherNo: string; voucherDate: string; partyName: string | null; /** 1 added later, 2 changed, 3 no longer in the return. */ what: number; cancelled: boolean; text: string; taxable: number; tax: number; purchase: boolean;
  goes: string; byName: string | null; at: string | null; /** yyyymm of the return it was reported in; null = to report. */ reportedYm: number | null; note: string | null; canUndo: boolean;
}
export interface GstFiledYear {
  gstins: { gstin: string; state: string; branches: string[] }[]; gstin: string; locationId: number; /** The year the financial year starts in. */ fy: number; quarter: boolean;
  periods: GstFiledPeriod[]; changes: GstFiledChange[]; reported: GstFiledChange[]; lastDay: string;
}
export interface GstFiledReport { gstin: string; key: string; reportedYm: number; note: string; }
