import { GodownStockRow, GodownTransferLine } from './GodownTransferModels';

// Finance › Inventory › Project Material (page 49, ProjectDB 117, MainDB 136). Dates come as yyyy-MM-ddT00:00:00; quantities in the item's base unit.

export interface ProjectMaterialLine extends GodownTransferLine {
  lineId?: number;
  /** A return: the issue line it comes back from. */
  issueLineId?: number | null; issueNo?: string | null; issueId?: number | null;
  /** An issue: what came back from this line. */
  back?: number;
}
export interface ProjectMaterialRef { voucherId: number; voucherNo?: string | null; voucherDate: string; }

/** kind: 1 issued, 2 taken back. Status: 1 saved, 3 cancelled. */
export interface ProjectMaterial {
  voucherId: number; kind: number; voucherNo?: string | null; seriesId?: number | null; manualNo?: string | null; voucherDate: string | null;
  finProjectId: number; projectName?: string | null; costCentre?: string | null; customerName?: string | null; projectOpen?: boolean;
  godownId: number; godown?: string | null; handledBy?: string | null; note?: string | null;
  status: number; cancelReason?: string | null; version?: number | null; userName?: string | null; at?: string | null; branchName?: string | null;
  updating?: number; previousId?: number | null; nextId?: number | null; showValue?: boolean;
  lines: ProjectMaterialLine[]; returns?: ProjectMaterialRef[];
}
export interface ProjectMaterialRow {
  voucherId: number; kind: number; voucherNo?: string | null; voucherDate: string; finProjectId: number; projectName?: string | null; godown?: string | null; handledBy?: string | null; note?: string | null;
  status: number; userName?: string | null; lines: number; items?: string | null; qty: number;
  /** Only when the quantity is of one item. */
  unit?: string | null; value?: number | null; partBack: boolean;
}
/** vouchers and value: all that match, without the cancelled ones. */
export interface ProjectMaterialPage { showValue: boolean; hasMore: boolean; vouchers: number; value?: number | null; rows: ProjectMaterialRow[]; }
/** kind 0: issues and returns. */
export interface ProjectMaterialListQuery {
  kind: 0 | 1 | 2; projectId?: number | null; itemId?: number | null; showCancelled?: boolean; from?: string | null; to?: string | null; search?: string | null; skip?: number; take?: number;
}
export interface ProjectMaterialProject { finProjectId: number; name: string; costCentre?: string | null; customerName?: string | null; /** A closed project takes goods back, but is given none. */ isOpen: boolean; value?: number | null; hasMaterial: boolean; }

/** An issue line of which something can still come back. */
export interface ProjectMaterialOpen extends Omit<GodownStockRow, 'fromQty' | 'toQty'> { issueLineId: number; issueId: number; issueNo?: string | null; issueDate: string; issued: number; back: number; pending: number; }

export interface ProjectMaterialReportRow {
  finProjectId: number; projectName?: string | null; costCentre?: string | null; customerName?: string | null; itemId: number; itemName?: string | null; itemCode?: string | null; unitSymbol?: string | null; decimals: number;
  issued: number; back: number; issuedValue?: number | null; backValue?: number | null; /** The purchase is not entered yet. */ noCost: boolean;
}
export interface ProjectMaterialReport { from: string; to: string; showValue: boolean; issues: number; returns: number; rows: ProjectMaterialReportRow[]; updating: string[]; }
