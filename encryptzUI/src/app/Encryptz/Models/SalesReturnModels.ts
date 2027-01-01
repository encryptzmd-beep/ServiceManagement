// Finance › Vouchers › Sales Return (Credit Note with items, ProjectDB 100, MainDB 122). Dates come as yyyy-MM-ddT00:00:00.
import { PurchaseRow } from './PurchaseModels';
import { ReturnAllocation, ReturnableLine } from './PurchaseReturnModels';
import { SalesInvoice } from './SalesInvoiceModels';

/**
 * A sales return. Lines: sourceItemId = the invoice line it comes back on (it keeps that line's unit, rate with or without GST,
 * discount, GST rate and batch); partyRefNo / partyRefDate = the customer's debit note (optional). No charges, no due date,
 * nothing received.
 */
export interface SalesReturn extends SalesInvoice {
  noteReason: number | null; hasItems?: boolean;
  /** Save: null = taken off the invoices the lines came from (the rest On account); else the bills chosen (Alt+B). */
  allocations?: ReturnAllocation[] | null;
}

/** An invoice line of the customer that can still come back. costPerBase: what one base unit went out at. */
export interface SalesReturnableLine extends ReturnableLine { rateIncludesGst: boolean | null; }
/** A serial number sold on an invoice line and not in stock now. */
export interface SalesReturnableSerial { voucherItemId: number; serialNo: string; }
export interface SalesReturnable { lines: SalesReturnableLine[]; serials: SalesReturnableSerial[]; }

export interface SalesReturnRow extends PurchaseRow { noteReason: number | null; hasTyped: boolean; }
export interface SalesReturnPage { allCount: number; total: number; rows: SalesReturnRow[]; hasMore: boolean; }
