// Finance › Inventory › Physical Stock (page 39, ProjectDB 104, MainDB 126). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.

/** inBook and not found: goes out of stock; found and not inBook: comes in. */
export interface StockCountSerial { serialNo: string; inBook: boolean; found: boolean; }

export interface StockCountLine {
  itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; batchNo?: string | null; expiryDate?: string | null;
  bookQty: number;
  /** null = not counted: the line is not changed. */
  countedQty: number | null;
  /** Of a shortage: 1 Difference, 2 Wastage, 3 Damaged, 4 Used. */
  reason?: number | null;
  /** Costs and values come only with View on Finance Stock Value. */
  unitCost?: number | null; inValue?: number | null; outValue?: number | null;
  serials: StockCountSerial[];
}

/** 1 Counting (the stock is not touched), 2 Adjusted, 3 Cancelled. */
export const COUNT_STATUS = { counting: 1, adjusted: 2, cancelled: 3 } as const;

export interface StockCount {
  stockCountId: number; asOn: string | null; godownId: number; godownName?: string | null; itemGroupId?: number | null; itemGroupName?: string | null; allItems: boolean;
  countedBy?: string | null; note?: string | null; status: number; voucherId?: number | null; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null;
  cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; branchName?: string | null;
  /** Lines of an adjusted count whose book stock has changed since. */
  changedItems?: number; updating?: number; previousId?: number | null; nextId?: number | null; showValue?: boolean;
  lines: StockCountLine[];
}
export interface StockCountSheet { updating: number; showValue: boolean; lines: StockCountLine[]; }
export interface StockCountSheetQuery { asOn: string; godownId: number; itemGroupId?: number | null; allItems: boolean; id?: number | null; }

export interface StockCountRow {
  stockCountId: number; voucherId?: number | null; voucherNo?: string | null; asOn: string; godownName?: string | null; countedBy?: string | null; note?: string | null;
  status: number; userName?: string | null; lines: number; counted: number; different: number; shortValue?: number | null; extraValue?: number | null;
}
export interface StockCountPage { allCount: number; countingCount: number; adjustedCount: number; showValue: boolean; hasMore: boolean; rows: StockCountRow[]; }
export interface StockCountListQuery { chip: number; showCancelled: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface StockCountSaved { stockCountId: number; voucherId?: number | null; voucherNo?: string | null; warnings: string[]; bookChanged: boolean; }
