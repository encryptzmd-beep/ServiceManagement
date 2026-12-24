/** Finance › Reports › Sales Register / Purchase Register (page 36, ProjectDB 101). Returns are minus; totals are net, saved only. */
export type GstSide = 'sales' | 'purchase';

export interface GstRegisterTotals {
  invoices: number; returns: number; cancelled: number;
  taxable: number; cgst: number; sgst: number; igst: number; cess: number; total: number; gst: number;
}
export interface GstRegisterMonth extends GstRegisterTotals { ym: number; from: string; to: string; }
export interface GstRegisterSeries { seriesId: number; name: string; }
export interface GstRegisterMonths { side: string; from: string; to: string; months: GstRegisterMonth[]; totals: GstRegisterTotals; series: GstRegisterSeries[]; }
export interface GstRegisterRow {
  voucherId: number; voucherTypeId: number; voucherNo: string | null; voucherDate: string; status: number; isReturn: boolean;
  partyLedgerId: number | null; partyName: string | null; gstin: string | null; placeOfSupply: string | null;
  partyRefNo: string | null; partyRefDate: string | null; isReverseCharge: boolean; against: string | null;
  taxable: number; cgst: number; sgst: number; igst: number; cess: number; total: number;
}
export interface GstRegisterRows { side: string; from: string; to: string; allCount: number; totals: GstRegisterTotals; rows: GstRegisterRow[]; hasMore: boolean; }
export interface GstRegisterQuery { from: string; to: string; seriesId?: number | null; returns?: boolean; cancelled?: boolean; search?: string | null; skip?: number; take?: number; }
