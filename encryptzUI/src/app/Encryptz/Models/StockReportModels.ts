/** Finance › Reports › Stock Summary and Stock Item Ledger (page 37, ProjectDB 102). A value is null without the Stock Value right. */
export interface StockFigures {
  openQty: number; openValue: number | null; inQty: number; inValue: number | null;
  outQty: number; outValue: number | null; closeQty: number; closeValue: number | null;
}
export interface StockItem extends StockFigures {
  itemId: number; name: string; code: string | null; itemGroupId: number | null; unitSymbol: string; decimals: number;
  trackBatch: boolean; trackSerial: boolean; rate: number | null;
}
export interface StockGroup { itemGroupId: number; parentId: number | null; name: string; }
export interface StockGodown { godownId: number; name: string; }
export interface StockGodownItem { godownId: number; itemId: number; qty: number; value: number | null; }
export interface StockBatch { itemId: number; batchNo: string; expiryDate: string | null; qty: number; value: number | null; }
export interface StockSummary {
  from: string; to: string; godownId: number | null; showValue: boolean; items: StockItem[]; groups: StockGroup[]; godowns: StockGodown[];
  byGodown: StockGodownItem[]; batches: StockBatch[]; updating: string[];
  /** Sent by other branches and not received yet: in no total. */
  onTheWay?: { transfers: number; qty: number; value: number | null } | null;
}
export interface StockSummaryQuery { from: string; to: string; godownId?: number | null; all?: boolean; }

export interface StockLedgerHead extends StockFigures {
  itemId: number; name: string; code: string | null; groupName: string | null; unitSymbol: string; decimals: number;
  trackBatch: boolean; trackSerial: boolean; costing: number; rate: number | null; allCount: number; updating: boolean;
}
export interface StockLedgerRow {
  stockMoveId: number; moveDate: string; voucherId: number; voucherTypeId: number; voucherNo: string | null; partyName: string | null; godownName: string | null;
  batchNo: string | null; expiryDate: string | null; serials: string | null; qtyIn: number; qtyOut: number; value: number | null; balQty: number; balValue: number | null;
}
export interface StockLedger { from: string; to: string; godownId: number | null; showValue: boolean; item: StockLedgerHead; rows: StockLedgerRow[]; hasMore: boolean; }
export interface StockLedgerQuery { from: string; to: string; godownId?: number | null; skip?: number; take?: number; }
