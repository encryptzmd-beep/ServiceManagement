// Finance › Vouchers › Purchase Order (ProjectDB 94, MainDB 115). Dates come as yyyy-MM-ddT00:00:00.

import { GstRateLine, GstRatePick } from './PurchaseModels';

/** One item line of an order; the GST is the engine's estimate. */
export interface OrderItem extends GstRateLine {
  /** The HSN has more than one GST rate and none is chosen: the estimate has no GST for the line. */
  needsRate?: boolean;
  voucherItemId: number; lineNum?: number; itemId: number; itemName?: string | null; itemCode?: string | null; hsnCode?: string | null;
  /** Null = the order's deliver-to godown. */
  godownId?: number | null; godownName?: string | null;
  qty: number; freeQty?: number; unitId: number; unitSymbol?: string | null; decimals?: number;
  /** Base units in one of this unit. */
  factor: number; rate: number; discountPct: number;
  taxable: number; gstRate: number; cgst: number; sgst: number; igst: number; cess: number; amount: number;
  /** Null = the order's due date. */
  dueDate?: string | null; lineNote?: string | null;
  closedQty?: number; received?: number; pending?: number;
}

/** 1 Open, 2 Waiting for approval, 3 Cancelled, 4 Closed, 5 Received, 6 Partly received. */
export const ORDER_STATE = { open: 1, waiting: 2, cancelled: 3, closed: 4, received: 5, partly: 6 } as const;

export interface Order {
  voucherId: number; locationId?: number; locationName?: string | null; voucherTypeId?: number;
  seriesId?: number | null; seriesName?: string | null; voucherNo?: string | null; manualNo?: string | null;
  voucherDate: string | null; reference?: string | null; narration?: string | null; amount: number;
  /** 1 approved / active, 2 waiting, 3 cancelled. */
  status: number; version?: number | null; cancelReason?: string | null;
  partyLedgerId: number | null; partyName?: string | null; partyGstin?: string | null; partyState?: string | null;
  partyRefNo?: string | null; dueDate: string | null; godownId?: number | null; godownName?: string | null; creditDays?: number | null;
  approvalRoleId?: number | null; approvalRoleName?: string | null; approvedByName?: string | null; approvedAt?: string | null; sentBackReason?: string | null;
  closedByName?: string | null; closedAt?: string | null; closedReason?: string | null; createdByName?: string | null;
  state: number; previousId?: number | null; nextId?: number | null; canApprove?: boolean;
  items: OrderItem[];
}

export interface OrderRow {
  voucherId: number; voucherNo: string | null; voucherDate: string; dueDate: string | null; amount: number; status: number;
  partyLedgerId: number | null; partyName: string | null; partyRefNo: string | null; narration: string | null; state: number;
  ordered: number; received: number; pending: number; nextDue: string | null; daysLate: number;
}

export interface OrderCounts { openCount: number; approvalCount: number; overdueCount: number; closedCount: number; allCount: number; }
export interface OrderPage { counts: OrderCounts; rows: OrderRow[]; hasMore: boolean; }
/** Chip 0 Open, 1 Waiting for approval, 2 Overdue, 3 Closed, 4 All. */
export interface OrderListQuery { chip: number; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface OrderSaved { voucherId: number; voucherNo: string | null; status: number; }
export interface OrderAction { version?: number | null; reason?: string | null; }

/** The GST engine's estimate (POST api/finance/gst/preview), the parts the order uses. */
export interface GstPreviewLine { key?: string; itemId: number; qty: number; rate: number; discountPercent?: number | null; gstRateChoice?: number | null; }
export interface GstPreview { locationId: number; partyLedgerId?: number | null; date: string; side: 1 | 2; lines: GstPreviewLine[]; }
export interface GstResultLine { key?: string | null; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number; charged: boolean; gstRates?: GstRatePick[]; gstRateAuto?: number | null; gstRateAutoBy?: string | null; needsRate?: boolean; }
export interface GstResult { taxMode: string; placeOfSupply?: string | null; lines: GstResultLine[]; taxable: number; tax: number; total: number; }

/** Stock of an item (GET api/finance/items/{id}/stock). */
export interface ItemStock { total: number; /** The reorder level of this branch; null = the item's. */ branchLevel?: number | null; rows: { locationId: number; godownName: string; qty: number }[]; }
