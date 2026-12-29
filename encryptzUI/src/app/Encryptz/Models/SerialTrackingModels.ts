import { StockGodown } from './StockReportModels';

/** Finance › Reports › Serial Tracking (page 46, ProjectDB 114). No cost is on it. */
export interface SerialQuery { /** 0 all, 1 in stock, 2 with customers, 3 warranty ends in 30 days, 4 warranty over, 5 other. */ card: number; itemId: number | null; godownId: number | null; find: string; skip: number; take: number; }
export interface SerialCounts { pieces: number; inStock: number; withCustomers: number; ending: number; ended: number; other: number; }
export interface SerialRow {
  itemId: number; itemName: string; code: string | null; serialNo: string;
  /** 1 In stock, 2 With customer, 3 At job worker, 4 Back to supplier, 5 To another branch, 6 Used, 7 Not found, 8 Lost. */ state: number;
  whereName: string | null; outDate: string | null; outVoucherId: number | null; outTypeId: number | null; outVoucherNo: string | null;
  /** Only while a customer has it; null = no warranty. */ warrantyMonths: number | null; /** The last day of it. */ warrantyTill: string | null; daysLeft: number | null;
  inDate: string | null; /** 0 = opening stock. */ inVoucherId: number | null; inTypeId: number | null; inVoucherNo: string | null; inFrom: string | null;
}
export interface SerialItem { itemId: number; name: string; code: string | null; }
export interface SerialList { on: string; counts: SerialCounts; rows: SerialRow[]; items: SerialItem[]; godowns: StockGodown[]; }
export interface SerialMove {
  moveId: number; moveDate: string; /** 0 = opening stock. */ voucherId: number; voucherTypeId: number; voucherNo: string | null; partyName: string | null; godownName: string | null;
  /** 1 in, -1 out, 0 moved within the branch. */ direction: number;
}
/** The customer's phone, the invoice of a delivery note, the bill of a goods received. */
export interface SerialPapers { phone: string | null; invoiceId: number | null; invoiceNo: string | null; billId: number | null; billNo: string | null; }
export interface SerialDetail { on: string; piece: SerialRow; papers: SerialPapers; lines: SerialMove[]; }
