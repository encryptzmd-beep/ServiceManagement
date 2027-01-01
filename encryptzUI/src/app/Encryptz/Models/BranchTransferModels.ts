// Finance › Inventory › Branch Transfer (page 43, ProjectDB 108, MainDB 130). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.
// Values, GST and ledger entries come only with View on Finance Stock Value.
import { GodownTransferLine } from './GodownTransferModels';
import { VoucherNewDto } from './FinanceModels';

export interface BranchTransferLine extends GodownTransferLine {
  lineNum?: number | null;
  /** The value of one, without GST; sent empty = the cost of the day. */
  rate?: number | null; gstRateChoice?: number | null; hsnCode?: string | null; gstRate?: number | null;
  cgst?: number | null; sgst?: number | null; igst?: number | null; cess?: number | null;
  received?: number; notSent?: number; lost?: number; takenBack?: number; onTheWay?: number; openSerials?: string[];
}
/** Outcome: 1 Received, 2 Not sent, 3 Lost or damaged on the way, 4 Taken back. */
export interface BranchReceiptLine {
  voucherId: number; lineNum: number; outcome: number; qty: number; value?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null; cess?: number | null; serials?: string | null;
}
/** Kind: 1 received by the other branch, 2 taken back by the sender. */
export interface BranchReceipt {
  voucherId: number; voucherNo?: string | null; voucherDate: string; kind: number; locationId: number; branch?: string | null; godown?: string | null; handledBy?: string | null; note?: string | null;
  roundOff?: number | null; total?: number | null; status: number; cancelReason?: string | null; version: number; userName?: string | null; at?: string | null; lines: BranchReceiptLine[];
}
export interface BranchLedgerEntry { voucherId: number; voucherNo?: string | null; ledgerId: number; ledger?: string | null; groupName?: string | null; drCr?: string | null; amount: number; }

/** Document: 1 Delivery challan, 2 Tax invoice (gstDocKind 2 = Bill of supply). Status: 1 Sent, 3 Cancelled. */
export interface BranchTransfer {
  voucherId: number; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string | null;
  fromLocationId?: number; fromBranch?: string | null; toLocationId: number; toBranch?: string | null; toAddress?: string | null; fromGodownId: number; fromGodown?: string | null;
  document?: number; gstDocKind?: number | null; fromGstin?: string | null; toGstin?: string | null; fromState?: string | null; toState?: string | null; placeOfSupply?: string | null;
  vehicleNo?: string | null; transporter?: string | null; ewayBillNo?: string | null; note?: string | null;
  goodsValue?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null; cess?: number | null; roundOff?: number | null; total?: number | null;
  status: number; cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; previousId?: number | null; nextId?: number | null;
  isSender?: boolean; showValue?: boolean; lines: BranchTransferLine[]; receipts?: BranchReceipt[]; ledger?: BranchLedgerEntry[];
}
/** Document 0 = goods cannot be sent there; problem says why. */
export interface BranchChoice { locationId: number; name?: string | null; gstin?: string | null; stateCode?: string | null; document: number; problem?: string | null; }
export interface BranchTransferNew { voucher: VoucherNewDto; branch: BranchChoice; others: BranchChoice[]; }

export interface BranchPreviewLine { itemId: number; hsnCode?: string | null; rates: number[]; gstRate: number; note?: string | null; rate?: number | null; value?: number | null; tax?: number | null; }
export interface BranchTransferPreview {
  document: number; taxMode: string; gstDocKind: number; placeOfSupply?: string | null; goodsValue?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null; cess?: number | null;
  roundOff?: number | null; total?: number | null; lines: BranchPreviewLine[]; problems: string[]; warnings: string[]; showValue: boolean;
}

export interface BranchReceiveLine { lineNum: number; received: number; notSent: number; lost: number; receivedSerials: string[]; notSentSerials: string[]; lostSerials: string[]; }
/** /receive, or /take-back (without lines); version = the transfer's. */
export interface BranchReceive { version?: number | null; voucherDate: string | null; godownId: number; handledBy?: string | null; note?: string | null; seriesId?: number | null; manualNo?: string | null; lines: BranchReceiveLine[]; }

export interface BranchTransferRow {
  voucherId: number; voucherNo?: string | null; voucherDate: string; otherBranch?: string | null; document: number; gstDocKind?: number | null; vehicleNo?: string | null; ewayBillNo?: string | null; note?: string | null;
  status: number; userName?: string | null; lines: number; firstItem?: string | null; qty: number; onTheWay: number; toTakeBack: number; value?: number | null; gst?: number | null;
}
export interface BranchTransferPage { showValue: boolean; hasMore: boolean; /** Transfers the branch has to receive. */ coming: number; rows: BranchTransferRow[]; }
/** side: 1 sent, 2 coming; state: 1 on the way, 2 to take back, 3 received. */
export interface BranchTransferListQuery { side: number; otherId?: number | null; state?: number | null; showCancelled: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number; }
