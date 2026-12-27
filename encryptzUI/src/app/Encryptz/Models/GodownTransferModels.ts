// Finance › Inventory › Godown Transfer (page 40, ProjectDB 105, MainDB 127). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.

interface TransferItem {
  itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; batchNo?: string | null; expiryDate?: string | null;
  /** Costs and values come only with View on Finance Stock Value. */
  unitCost?: number | null; serials: string[];
}
export interface GodownTransferLine extends TransferItem { qty: number; value?: number | null; }
/** An item (and batch) that is in the From godown. */
export interface GodownStockRow extends TransferItem { fromQty: number; toQty: number; }
export interface GodownStock { showValue: boolean; rows: GodownStockRow[]; }
export interface GodownStockQuery { asOn: string; fromGodownId: number; toGodownId?: number | null; voucherId?: number | null; }

/** Status: 1 Moved, 3 Cancelled. */
export interface GodownTransfer {
  voucherId: number; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string | null;
  fromGodownId: number; fromGodown?: string | null; toGodownId: number; toGodown?: string | null; movedBy?: string | null; note?: string | null;
  status: number; cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; branchName?: string | null;
  updating?: number; previousId?: number | null; nextId?: number | null; showValue?: boolean;
  lines: GodownTransferLine[];
}
export interface GodownTransferRow {
  voucherId: number; voucherNo?: string | null; voucherDate: string; fromGodown?: string | null; toGodown?: string | null; movedBy?: string | null; note?: string | null;
  status: number; userName?: string | null; lines: number; firstItem?: string | null; value?: number | null;
}
export interface GodownTransferPage { showValue: boolean; hasMore: boolean; rows: GodownTransferRow[]; }
export interface GodownTransferListQuery { godownId?: number | null; showCancelled: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface GodownTransferSaved { voucherId: number; voucherNo?: string | null; warnings: string[]; }
