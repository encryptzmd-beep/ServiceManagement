// Finance › Vouchers › Purchase (purchase invoice, ProjectDB 96, MainDB 117). Dates come as yyyy-MM-ddT00:00:00.

/** A GST rate of an HSN with more than one, with what the notification says. */
export interface GstRatePick { rate: number; text: string; isVerified: boolean; }
/** What a voucher line knows of its GST rate (gst-rate.ts). */
export interface GstRateLine {
  itemName?: string | null; hsnCode?: string | null; gstRate?: number | null;
  /** Chosen on the line; null = the item's, or by the value per unit. */
  gstRateChoice?: number | null;
  /** From the server: the rates to choose from (empty = one rate), and the one taken when none is chosen, with why ("item" or "value"). */
  gstRates?: GstRatePick[]; gstRateAuto?: number | null; gstRateAutoBy?: string | null;
  /** The choice is the rate the voucher was saved with, not yet compared with the one taken by itself. */
  gstRateKept?: boolean;
}

/** One item line of a bill: quantity and rate in the line's unit. */
export interface PurchaseItem extends GstRateLine {
  voucherItemId: number; lineNum?: number; itemId: number; itemName?: string | null; itemCode?: string | null; itemKind?: number; hsnCode?: string | null;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; maintainStock?: boolean;
  /** Null = the bill's godown. */
  godownId?: number | null; godownName?: string | null;
  qty: number; freeQty: number; unitId: number; unitSymbol?: string | null; decimals?: number; factor: number;
  rate: number; discountPct: number;
  /** Worked out by the server: charge share, taxable (with it), GST, amount, stock value. */
  chargeShare?: number; taxable: number; gstRate?: number | null; cgst?: number; sgst?: number; igst?: number; cess?: number; amount: number; stockValue?: number | null;
  lineNote?: string | null; batchNo?: string | null; expiryDate?: string | null; serials: string[];
  /** The GRV (12) or order (10) line it was picked from; null = a direct line. */
  sourceItemId?: number | null; sourceId?: number | null; sourceNo?: string | null; sourceType?: number | null;
  /** What that line still has besides this bill (in its unit). */
  openQty?: number | null;
}

export interface PurchaseCharge { lineNum?: number; ledgerId: number; ledgerName?: string | null; amount: number; addToCost: boolean; }
export interface PurchasePosting { lineNum: number; ledgerId: number; ledgerName: string | null; drCr: 'D' | 'C'; amount: number; }
export interface HsnRow { hsnCode: string; gstRate: number; cessPercent: number; qty: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number; reverseCharge: boolean; }

export interface Purchase {
  voucherId: number; locationId?: number; locationName?: string | null; voucherTypeId?: number;
  seriesId?: number | null; seriesName?: string | null; voucherNo?: string | null; manualNo?: string | null;
  voucherDate: string | null; reference?: string | null; narration?: string | null;
  /** The bill amount. */
  amount: number; status: number; version?: number | null; cancelReason?: string | null;
  partyLedgerId: number | null; partyName?: string | null; partyGstin?: string | null;
  /** The supplier's bill number and date. */
  partyRefNo?: string | null; partyRefDate?: string | null; dueDate?: string | null;
  /** The project its services are for; the goods go into stock. */
  finProjectId?: number | null; projectName?: string | null;
  godownId: number | null; godownName?: string | null; itemLedgerId?: number | null; itemLedgerName?: string | null;
  placeOfSupply?: string | null; isReverseCharge: boolean; createdByName?: string | null;
  billRef?: string | null; settled?: number; previousId?: number | null; nextId?: number | null;
  confirmDuplicate?: boolean;
  /** Save: the waiting request (Approvals) this corrects, and its copy that was opened. */
  approvalId?: number | null; approvalVersion?: number | null;
  items: PurchaseItem[]; charges: PurchaseCharge[]; postings?: PurchasePosting[]; hsn?: HsnRow[];
  /** The purchase returns (Debit Notes with items) of this bill: it is not changed or cancelled while there are any. */
  returns?: GrvBill[];
}

/** The bill worked out by the server (POST compute): nothing saved. */
export interface PurchaseComputed {
  items: PurchaseItem[]; gross: number; discount: number; charges: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number;
  reverseChargeTax: number; roundOff: number; total: number; taxMode: string; placeOfSupply: string | null; interState: boolean; dueDate: string | null;
  hsn: HsnRow[]; postings: PurchasePosting[]; warnings: string[]; problems: string[];
}

export interface PurchaseRow {
  voucherId: number; voucherNo: string | null; voucherDate: string; amount: number; status: number; partyLedgerId: number | null; partyName: string | null;
  partyRefNo: string | null; partyRefDate: string | null; narration: string | null; isReverseCharge: boolean; taxable: number; gst: number; sources: string | null;
}
export interface PurchasePage { allCount: number; total: number; rows: PurchaseRow[]; hasMore: boolean; }
export interface PurchaseListQuery { showCancelled?: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface PurchaseSaved { voucherId: number; voucherNo: string | null; needsConfirm: boolean; warnings: string[]; /** It waits for approval and is not in the books. */ approvalId?: number | null; }

/** A line a bill can pick: kind 12 goods received not billed, 10 an order line not received. */
export interface PurchaseOpenLine {
  kind: number; voucherId: number; voucherNo: string | null; voucherDate: string; voucherItemId: number; lineNum: number;
  itemId: number; itemName: string | null; itemCode: string | null; itemKind: number; hsnCode: string | null;
  trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean;
  unitId: number; unitSymbol: string | null; decimals: number; factor: number; rate: number; discountPct: number;
  godownId: number | null; godownName: string | null; batchNo: string | null; expiryDate: string | null; qty: number; used: number; openQty: number;
}

/** A bill made from a GRV. */
export interface GrvBill { voucherId: number; voucherNo: string | null; voucherDate: string; }
