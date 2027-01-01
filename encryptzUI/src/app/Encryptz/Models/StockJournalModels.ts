import { GodownTransferLine } from './GodownTransferModels';

// Finance › Inventory › Stock Journal (page 41, ProjectDB 106, MainDB 128). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.

/** An item that can be made. */
export interface StockJournalItem {
  itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean;
}
/** typedRate: a made item's cost of one as typed; empty = worked out from what was used. */
export interface StockJournalLine extends GodownTransferLine { typedRate?: number | null; }
export interface StockJournalExtra { name: string; amount: number; }

/** Status: 1 Saved, 3 Cancelled. purpose, when nothing is made: 1 Own use, 2 Wastage, 3 Free sample, 4 Other. A godown is 0 when that side is empty. */
export interface StockJournal {
  voucherId: number; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string | null;
  fromGodownId: number; fromGodown?: string | null; toGodownId: number; toGodown?: string | null; purpose?: number | null; doneBy?: string | null; note?: string | null;
  status: number; cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; branchName?: string | null;
  updating?: number; previousId?: number | null; nextId?: number | null; showValue?: boolean;
  /** Filled from this item's BOM by someone who may not see costs: the server takes its costs. */
  bomItemId?: number | null;
  used: StockJournalLine[]; made: StockJournalLine[]; extras: StockJournalExtra[];
}
/** kind: 1 made, 2 used only, 3 made only (nothing used). */
export interface StockJournalRow {
  voucherId: number; voucherNo?: string | null; voucherDate: string; kind: number; purpose?: number | null; doneBy?: string | null; note?: string | null;
  status: number; userName?: string | null; usedLines: number; usedItem?: string | null; madeLines: number; madeItem?: string | null; value?: number | null;
}
export interface StockJournalPage { showValue: boolean; hasMore: boolean; rows: StockJournalRow[]; }
export interface StockJournalListQuery { kind?: number | null; showCancelled: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
