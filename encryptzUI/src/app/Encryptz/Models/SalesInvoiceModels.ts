// Finance › Vouchers › Sales Invoice (ProjectDB 98, MainDB 119). Dates come as yyyy-MM-ddT00:00:00.
import { GrvBill, HsnRow, PurchaseCharge, PurchaseItem, PurchasePosting } from './PurchaseModels';

/** One item line of an invoice: quantity and rate in the line's unit (no free quantity). */
export interface SalesItem extends PurchaseItem {
  /** The rate includes GST (null = the item's own setting). */
  rateIncludesGst?: boolean | null;
  /** Where the rate came from when the item was picked: Party (the customer's list), Default (the default list), Item (its sale rate). */
  rateSource?: string | null;
  /** Picked from a delivery note that took the stock out: the invoice takes no stock for it (ProjectDB 99). */
  sourceStockOut?: boolean;
}

/** 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other (bank ledgers only). */
export const INSTRUMENTS: { id: number; name: string }[] = [
  { id: 5, name: 'UPI' }, { id: 2, name: 'NEFT' }, { id: 4, name: 'IMPS' }, { id: 3, name: 'RTGS' }, { id: 1, name: 'Cheque' }, { id: 9, name: 'Other' },
];
export function instrumentName(id: number | null | undefined): string { return INSTRUMENTS.find(i => i.id === id)?.name ?? ''; }

export interface SalesInvoice {
  voucherId: number; locationId?: number; locationName?: string | null; voucherTypeId?: number;
  seriesId?: number | null; seriesName?: string | null; voucherNo?: string | null; manualNo?: string | null;
  voucherDate: string | null; reference?: string | null; narration?: string | null;
  /** The invoice amount. */
  amount: number; status: number; version?: number | null; cancelReason?: string | null;
  partyLedgerId: number | null; partyName?: string | null; partyGstin?: string | null; partyStateCode?: string | null; partyAddress?: string | null; partyPin?: string | null;
  /** The customer's order number and date (optional). */
  partyRefNo?: string | null; partyRefDate?: string | null; dueDate?: string | null;
  godownId: number | null; godownName?: string | null; itemLedgerId?: number | null; itemLedgerName?: string | null;
  /** The project the sale belongs to (ProjectDB 116); empty = none. */
  finProjectId?: number | null; projectName?: string | null;
  salesmanId?: number | null; salesmanName?: string | null; shipToAddressId?: number | null; shipTo?: string | null;
  placeOfSupply?: string | null; gstDocKind?: number | null; createdByName?: string | null;
  billRef?: string | null; settled?: number;
  /** Money received with the invoice: a linked receipt. */
  receiptId?: number | null; receiptNo?: string | null; receivedAmount: number; receivedLedgerId?: number | null; receivedLedgerName?: string | null;
  receivedInstrument?: number | null; receivedRef?: string | null;
  /** Finance Settings › Print UPI ID and name (for the print). */
  upiId?: string | null; upiName?: string | null;
  previousId?: number | null; nextId?: number | null;
  confirmCredit?: boolean;
  items: SalesItem[]; charges: PurchaseCharge[]; postings?: PurchasePosting[]; hsn?: HsnRow[];
  /** Read: the sales returns of the invoice (not cancelled); while there are any it is not changed or cancelled. */
  returns?: GrvBill[];
}

/** The invoice worked out by the server (POST compute): nothing saved. */
export interface SalesInvoiceComputed {
  items: SalesItem[]; gross: number; discount: number; charges: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number;
  roundOff: number; total: number; taxMode: string; placeOfSupply: string | null; interState: boolean; docKind: number | null; gstr1Table: string | null;
  invoiceNote: string | null; dueDate: string | null; balance: number; balanceAfter: number; creditLimit: number | null; creditMode: number;
  hsn: HsnRow[]; postings: PurchasePosting[]; warnings: string[]; problems: string[];
}

export interface SalesInvoiceRow {
  voucherId: number; voucherNo: string | null; voucherDate: string; amount: number; status: number; partyLedgerId: number | null; partyName: string | null;
  partyGstin: string | null; seriesId: number | null; seriesName: string | null; salesmanName: string | null; narration: string | null;
  taxable: number; gst: number; toReceive: number | null; receivedNow: number;
}
export interface SalesInvoicePage { allCount: number; total: number; rows: SalesInvoiceRow[]; hasMore: boolean; }
export interface SalesInvoiceListQuery { showCancelled?: boolean; seriesId?: number | null; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface SalesInvoiceSaved { voucherId: number; voucherNo: string | null; receiptNo: string | null; needsConfirm: boolean; warnings: string[]; }

export interface SalesBatch { godownId: number; godownName: string | null; batchNo: string | null; expiryDate: string | null; qty: number; }
export interface SalesSerial { serialNo: string; godownId: number; godownName: string | null; }
/** What a line takes of an item: the rate, the batches and serial numbers in stock at the branch, the customer's last rate. */
export interface SalesItemInfo {
  rate: number | null; source: string; discountPct: number | null; rateIncludesGst: boolean;
  lastRate: number | null; lastInclGst: boolean | null; lastDate: string | null; lastNo: string | null;
  batches: SalesBatch[]; serials: SalesSerial[];
}
export interface SalesShipTo { addressId: number; label: string | null; address: string | null; pin: string | null; stateCode: string | null; gstin: string | null; isDefault: boolean; }
/** The customer: credit, balance at all branches, ship-to addresses. */
export interface SalesParty {
  ledgerId: number; name: string | null; isBillWise: boolean; creditDays: number; gstin: string | null; stateCode: string | null;
  creditLimit: number | null; creditLimitMode: number | null; address: string | null; pin: string | null; balance: number; shipTo: SalesShipTo[];
}
export interface SalesProjectPick { finProjectId: number; name: string; costCentre: string | null; customerLedgerId: number | null; }
export interface SalesmanPick { salesmanId: number; name: string; code: string | null; }
