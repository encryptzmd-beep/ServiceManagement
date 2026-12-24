// Finance › Vouchers › Purchase Return (Debit Note with items, ProjectDB 97, MainDB 118). Dates come as yyyy-MM-ddT00:00:00.
import { Purchase, PurchaseRow } from './PurchaseModels';

/** 1 Goods returned, 4 Damaged / short, 6 Wrong item, 5 Other. */
export const RETURN_REASONS: { id: number; name: string }[] = [
  { id: 1, name: 'Goods returned' }, { id: 4, name: 'Damaged / short' }, { id: 6, name: 'Wrong item' }, { id: 5, name: 'Other' },
];
export const returnReasonName = (id: number | null | undefined) => RETURN_REASONS.find(r => r.id === id)?.name ?? '';

/** A bill the return is taken off (allocType 1: Against ref of the bill's New ref, or an opening bill), or 4 On account. */
export interface ReturnAllocation {
  allocType: number; againstAllocationId?: number | null; openingBillId?: number | null; refNo?: string | null; billVoucherNo?: string | null; amount: number;
}

/**
 * A purchase return. Lines: sourceItemId = the bill line it goes back on (it keeps that line's unit, rate, discount and GST rate);
 * partyRefNo / partyRefDate = the supplier's credit note (optional). No charges and no due date.
 */
export interface PurchaseReturn extends Purchase {
  noteReason: number | null; hasItems?: boolean;
  /** Save: null = taken off the bills the lines came from (the rest On account); else the bills chosen (Alt+B). */
  allocations?: ReturnAllocation[] | null;
}

/** A bill line of the supplier that can still go back. */
export interface ReturnableLine {
  billId: number; billNo: string | null; billDate: string; partyRefNo: string | null; partyRefDate: string | null; placeOfSupply: string | null;
  isReverseCharge: boolean; itemLedgerId: number | null; voucherItemId: number; lineNum: number; itemId: number; itemName: string | null;
  itemCode: string | null; itemKind: number; hsnCode: string | null; trackBatch: boolean; trackSerial: boolean; trackExpiry: boolean; maintainStock: boolean;
  unitId: number; unitSymbol: string | null; decimals: number; factor: number; rate: number; discountPct: number; taxable: number; gstRate: number;
  godownId: number | null; godownName: string | null; batchNo: string | null; expiryDate: string | null;
  billed: number; returned: number; returnable: number; costPerBase: number | null;
}
/** A serial number that came in on a bill line and is in stock now. */
export interface ReturnableSerial { voucherItemId: number; serialNo: string; godownId: number; godownName: string | null; }
export interface PurchaseReturnable { lines: ReturnableLine[]; serials: ReturnableSerial[]; }

export interface PurchaseReturnRow extends PurchaseRow { noteReason: number | null; hasTyped: boolean; }
export interface PurchaseReturnPage { allCount: number; total: number; rows: PurchaseReturnRow[]; hasMore: boolean; }
