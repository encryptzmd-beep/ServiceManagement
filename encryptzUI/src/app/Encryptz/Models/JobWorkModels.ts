import { StockJournalLine } from './StockJournalModels';

// Finance › Inventory › Job Work (page 44, ProjectDB 112, MainDB 131). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.

/** Material on a challan, and what became of it. Rates and values come only with View on Finance Stock Value, and on the print. */
export interface JobWorkLine {
  lineNum?: number | null; itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; hsnCode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; batchNo?: string | null; expiryDate?: string | null;
  qty: number; rate?: number | null; value?: number | null; used?: number; back?: number; lost?: number; /** Still with the job worker. */ pending?: number;
  serials: string[]; /** The serial numbers still with the job worker. */ openSerials?: string[];
}
/** A line of a receipt. side: 2 made, 3 used, 4 back unused, 5 lost. outLine: the line of the challan it comes off. */
export interface JobWorkReceiptLine {
  lineNum: number; side: number; outLine?: number | null; itemId: number; itemName?: string | null; itemCode?: string | null; unitSymbol?: string | null; decimals?: number;
  batchNo?: string | null; expiryDate?: string | null; qty: number; typedRate?: number | null; unitCost?: number | null; value?: number | null; serials?: string | null;
}
/** kind: 1 job work charge, 2 other. Not posted: it only goes into the cost of the made goods. */
export interface JobWorkCost { kind: number; name: string; amount: number; }
/** Status: 1 Received, 3 Cancelled. */
export interface JobWorkReceipt {
  voucherId: number; voucherNo?: string | null; voucherDate: string; godownId: number; godown?: string | null; workerDocNo?: string | null; handledBy?: string | null; note?: string | null;
  status: number; cancelReason?: string | null; version: number; userName?: string | null; at?: string | null; lines: JobWorkReceiptLine[]; costs: JobWorkCost[];
}
/** A challan with its receipts. Status: 1 Sent, 3 Cancelled. returnKind: 1 one year (material), 2 three years (machines), 3 no limit (moulds, dies). */
export interface JobWork {
  voucherId: number; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string | null; openReceiptId?: number | null;
  workerLedgerId: number; worker?: string | null; workerGodownId?: number; workerAddress?: string | null; workerPin?: string | null; workerGstin?: string | null; workerState?: string | null;
  godownId: number; godown?: string | null; makeItemId?: number | null; makeItem?: string | null; makeCode?: string | null; makeQty?: number | null; makeUnit?: string | null; madeQty?: number;
  returnKind: number; returnBy?: string | null; workText?: string | null; vehicleNo?: string | null; transporter?: string | null; ewayBillNo?: string | null; note?: string | null;
  status: number; cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; branchName?: string | null;
  updating?: number; previousId?: number | null; nextId?: number | null; showValue?: boolean; lines: JobWorkLine[]; receipts?: JobWorkReceipt[];
}
export interface JobWorkMaterial { lineNum: number; used: number; back: number; lost: number; usedSerials: string[]; backSerials: string[]; lostSerials: string[]; }
/** version: of the challan. */
export interface JobWorkReceive {
  version?: number | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string; godownId: number; workerDocNo?: string | null; handledBy?: string | null; note?: string | null;
  bomItemId?: number | null; made: StockJournalLine[]; material: JobWorkMaterial[]; costs: JobWorkCost[];
}
/** A challan (state: 1 with the job worker, 2 partly back, 3 closed), or a receipt with its challanNo. */
export interface JobWorkRow {
  voucherId: number; voucherNo?: string | null; voucherDate: string; workerLedgerId: number; worker?: string | null; lines: number; firstItem?: string | null;
  makeItem?: string | null; makeQty?: number | null; makeUnit?: string | null; value?: number | null; returnBy?: string | null; returnKind?: number | null; status: number; state: number;
  openLines: number; openQty: number; openUnit?: string | null; challanNo?: string | null; workerDocNo?: string | null; qty?: number | null; unit?: string | null; note?: string | null; userName?: string | null;
}
export interface JobWorkPage { showValue: boolean; hasMore: boolean; openChallans: number; rows: JobWorkRow[]; }
/** side: 1 challans, 2 receipts. state (challans): 1 open, 2 closed. */
export interface JobWorkListQuery { side: 1 | 2; workerId?: number | null; state?: number | null; showCancelled?: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
export interface JobWorkPendingRow {
  voucherId: number; voucherNo?: string | null; voucherDate: string; workerLedgerId: number; worker?: string | null; lineNum: number; itemId: number; itemName?: string | null; itemCode?: string | null;
  unitSymbol?: string | null; decimals?: number; batchNo?: string | null; sent: number; used: number; back: number; lost: number; pending: number; value?: number | null; days: number; returnBy?: string | null; returnKind: number;
}
export interface JobWorkPending { showValue: boolean; asOn: string; rows: JobWorkPendingRow[]; }
