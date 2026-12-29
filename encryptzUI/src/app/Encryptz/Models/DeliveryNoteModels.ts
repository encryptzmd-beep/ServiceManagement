// Finance › Vouchers › Delivery Note (DC, ProjectDB 99, MainDB 120). Dates come as yyyy-MM-ddT00:00:00.
import { VoucherNewDto } from './FinanceModels';
import { GrvItem } from './GrvModels';

/** One line of a DC: goods only, quantity and rate in the line's unit; no GST is worked out on a DC. */
export interface DcItem extends GrvItem {
  itemKind?: number; hsnCode?: string | null;
  /** Taken by invoices made from this line (in the line's unit). */
  invoiced?: number;
  /** The rate includes GST (null on older DCs: without GST); the invoice made from the line keeps it. */
  rateIncludesGst?: boolean | null;
  /** Where the rate came from when the item was picked: Party, Default, Item. */
  rateSource?: string | null;
}

/** 1 Not invoiced, 3 Cancelled, 5 Invoiced, 6 Part invoiced. */
export const DC_STATE = { notInvoiced: 1, cancelled: 3, invoiced: 5, part: 6 } as const;

export interface DeliveryNote {
  voucherId: number; locationId?: number; locationName?: string | null; voucherTypeId?: number;
  seriesId?: number | null; seriesName?: string | null; voucherNo?: string | null; manualNo?: string | null;
  voucherDate: string | null;
  /** The vehicle number. */
  reference?: string | null;
  /** The transporter / LR number. */
  transportRef?: string | null;
  narration?: string | null; amount: number;
  status: number; version?: number | null; cancelReason?: string | null;
  partyLedgerId: number | null; partyName?: string | null; partyGstin?: string | null; partyAddress?: string | null; partyPin?: string | null;
  /** The customer's order number and date. */
  partyRefNo?: string | null; partyRefDate?: string | null;
  /** Despatch from. */
  godownId: number | null; godownName?: string | null;
  salesmanId?: number | null; salesmanName?: string | null; shipToAddressId?: number | null; shipTo?: string | null;
  /** Read: the DC took the stock out; false = a challan only (the invoice takes it out). */
  stockOut?: boolean;
  createdByName?: string | null;
  state: number; previousId?: number | null; nextId?: number | null;
  items: DcItem[];
  invoices?: { voucherId: number; voucherNo: string | null; voucherDate: string }[];
}

export interface DeliveryNoteNew extends VoucherNewDto { stockOut: boolean; }

export interface DeliveryNoteRow {
  voucherId: number; voucherNo: string | null; voucherDate: string; amount: number; status: number;
  partyLedgerId: number | null; partyName: string | null; partyRefNo: string | null; reference: string | null; narration: string | null;
  stockOut: boolean; state: number; qty: number;
}
export interface DeliveryNoteCounts { notInvoicedCount: number; partCount: number; invoicedCount: number; allCount: number; }
export interface DeliveryNotePage { counts: DeliveryNoteCounts; rows: DeliveryNoteRow[]; hasMore: boolean; }
/** chip 0 Not invoiced, 1 Part invoiced, 2 Invoiced, 3 All. */
export interface DeliveryNoteListQuery { chip: number; showCancelled?: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface DeliveryNoteSaved { voucherId: number; voucherNo: string | null; stockOut: boolean; warnings: string[]; }

/** A DC line an invoice can pick (Sales Invoice Alt+O): what is left on it and its serial numbers not invoiced yet. */
export interface DcOpenLine {
  voucherItemId: number; sourceId: number; sourceNo: string | null; sourceDate: string; stockOut: boolean; lineNum: number;
  itemId: number; itemName: string | null; itemCode: string | null; itemKind: number; hsnCode: string | null;
  trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean;
  godownId: number | null; godownName: string | null; qty: number; unitId: number; unitSymbol: string | null; decimals: number; factor: number;
  rate: number; rateIncludesGst?: boolean | null; discountPct: number; batchNo: string | null; openQty: number; serials: string[];
}
export interface DcPending { count: number; value: number; }
