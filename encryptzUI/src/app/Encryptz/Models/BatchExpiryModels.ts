import { StockGodown, StockGroup } from './StockReportModels';

/** Finance › Reports › Batch / Expiry (page 45, ProjectDB 113). A rate or value is null without the Stock Value right. */
export interface BatchItem { itemId: number; name: string; code: string | null; itemGroupId: number | null; unitSymbol: string; decimals: number; rate: number | null; }
/** A batch in one godown; a used up batch has one row with quantity 0. */
export interface BatchRow {
  itemId: number; godownId: number; batchNo: string; expiryDate: string | null; /** The first date, when its vouchers carry more than one. */ otherExpiry: string | null;
  qty: number; value: number | null; inDate: string | null; inFrom: string | null;
}
export interface BatchList { on: string; showValue: boolean; items: BatchItem[]; rows: BatchRow[]; groups: StockGroup[]; godowns: StockGodown[]; updating: string[]; }
export interface BatchMove {
  stockMoveId: number; moveDate: string; /** 0 = opening stock. */ voucherId: number; voucherTypeId: number; voucherNo: string | null; partyName: string | null; godownName: string | null;
  expiryDate: string | null; qtyIn: number; qtyOut: number; balQty: number;
}
export interface BatchCustomer { ledgerId: number; name: string; phone: string | null; sold: number; returned: number; }
export interface BatchDetail {
  on: string; showValue: boolean; item: BatchItem; batchNo: string; expiryDate: string | null; otherExpiry: string | null; inDate: string | null; inFrom: string | null;
  rows: BatchRow[]; godowns: StockGodown[]; moves: number; qtyIn: number; qtyOut: number; lines: BatchMove[]; customers: BatchCustomer[]; updating: boolean;
}
