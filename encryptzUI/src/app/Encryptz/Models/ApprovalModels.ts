/** Finance › Audit › Approvals: the vouchers that wait for approval (ProjectDB 137). */
import { TrailChoice, VoucherTrailChange } from './VoucherTrailModels';

/** R a voucher that waits outside the books, O a purchase order (its id is then the voucher's). */
export type ApprovalKind = 'R' | 'O';
/** 1 waiting, 2 sent back, 3 approved, 4 withdrawn. */
export const APPROVAL_STATE = { waiting: 1, sentBack: 2, approved: 3, withdrawn: 4 } as const;
export interface ApprovalRow {
  kind: ApprovalKind; id: number; locationId: number; branchName?: string | null; voucherTypeId: number; typeName?: string | null;
  /** The voucher in the books: of a change, of an order, and once approved. */
  voucherId?: number | null; voucherNo?: string | null;
  /** A change of a voucher that is in the books already. */
  isChange: boolean;
  voucherDate: string; amount: number; oldAmount?: number | null; partyName?: string | null; partyRefNo?: string | null; narration?: string | null;
  roleName?: string | null; state: number; reason?: string | null; madeByName?: string | null; madeAt: string; decidedByName?: string | null; decidedAt?: string | null;
  version: number; canDecide: boolean; isMine: boolean;
}
export interface ApprovalCounts {
  waiting: number; sentBack: number; approved: number; total: number;
  /** What the caller can approve. */
  forMe: number; forMeAmount: number; oldest?: string | null;
  /** Approvals is switched on. */
  enabled: boolean;
}
export interface ApprovalPage { /** The branch the person is working in. */ locationId: number; counts: ApprovalCounts; rows: ApprovalRow[]; hasMore: boolean; branches: TrailChoice[]; people: TrailChoice[]; }
export interface ApprovalBill { refNo?: string | null; billDate?: string | null; pending?: number | null; paid: number; }
/** voucher: as its own page shows it (VoucherDto or Purchase); none for a purchase order. */
export interface ApprovalDetail { row: ApprovalRow; fields: VoucherTrailChange[]; bills: ApprovalBill[]; partyBalance?: number | null; voucher?: unknown; }
export interface ApprovalQuery { state: number; type?: number | null; branch?: number | null; madeBy?: number | null; search?: string | null; skip?: number; take?: number; }
export interface ApprovalWaiting { requestId: number; amount: number; voucherDate: string; partyRefNo?: string | null; state: number; madeByName?: string | null; }
