// Finance › Vouchers › Goods Received (GRV, ProjectDB 95, MainDB 116). Dates come as yyyy-MM-ddT00:00:00.

/** One line of a GRV: quantity and rate in the line's unit; no tax. */
export interface GrvItem {
  voucherItemId: number; lineNum?: number; itemId: number; itemName?: string | null; itemCode?: string | null;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; maintainStock?: boolean;
  /** Null = the GRV's receive-into godown. */
  godownId?: number | null; godownName?: string | null;
  qty: number; unitId: number; unitSymbol?: string | null; decimals?: number; factor: number;
  rate: number; discountPct: number; taxable: number; amount: number;
  lineNote?: string | null; batchNo?: string | null; expiryDate?: string | null; serials: string[];
  /** The order line it was picked from (null = without an order). */
  sourceItemId?: number | null; orderId?: number | null; orderNo?: string | null;
  /** What the order line still waits for besides this GRV (in the order line's unit). */
  pending?: number | null;
  billed?: number;
}

/** 1 Not billed, 3 Cancelled, 5 Billed, 6 Partly billed. */
export const GRV_STATE = { notBilled: 1, cancelled: 3, billed: 5, partly: 6 } as const;

export interface Grv {
  voucherId: number; locationId?: number; locationName?: string | null; voucherTypeId?: number;
  seriesId?: number | null; seriesName?: string | null; voucherNo?: string | null; manualNo?: string | null;
  voucherDate: string | null;
  /** The vehicle / LR number. */
  reference?: string | null; narration?: string | null; amount: number;
  status: number; version?: number | null; cancelReason?: string | null;
  partyLedgerId: number | null; partyName?: string | null; partyGstin?: string | null;
  /** The supplier's challan / DC number and date. */
  partyRefNo?: string | null; partyRefDate?: string | null;
  /** Receive into. */
  godownId: number | null; godownName?: string | null; createdByName?: string | null;
  state: number; previousId?: number | null; nextId?: number | null;
  items: GrvItem[];
  /** The purchases made from it. */
  bills?: { voucherId: number; voucherNo: string | null; voucherDate: string }[];
}

export interface GrvRow {
  voucherId: number; voucherNo: string | null; voucherDate: string; amount: number; status: number;
  partyLedgerId: number | null; partyName: string | null; partyRefNo: string | null; narration: string | null;
  state: number; qty: number; orders: string | null;
}
export interface GrvCounts { notBilledCount: number; billedCount: number; allCount: number; }
export interface GrvPage { counts: GrvCounts; rows: GrvRow[]; hasMore: boolean; }
/** chip 0 Not billed, 1 Billed, 2 All. */
export interface GrvListQuery { chip: number; showCancelled?: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface GrvSaved { voucherId: number; voucherNo: string | null; warnings: string[]; }

/** An open line of an approved order (sp_Order_PendingLines). */
export interface OrderLine {
  voucherId: number; voucherNo: string | null; voucherDate: string; partyLedgerId: number | null; partyName: string | null;
  voucherItemId: number; lineNum: number; itemId: number; itemName: string | null; unitId: number; unitSymbol: string | null;
  factor: number; rate: number; discountPct: number; godownId: number | null; dueDate: string | null;
  qty: number; received: number; pending: number;
}
