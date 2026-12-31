/** Finance › Banking › Cheque Register (page 57). Received = money in, issued = money out. */
export interface ChequeQuery { issued: boolean; from: string; to: string; ledgerId: number | null; locationId: number | null; }
/** later = post-dated, old = not cleared and older than the bank pays. */
export type ChequeStatus = 'open' | 'later' | 'old' | 'cleared' | 'bounced';
export interface Cheque {
  voucherId: number; lineNum: number; voucherTypeId: number; voucherNo: string; voucherDate: string; locationId: number; branchName: string | null; ledgerId: number; bankName: string | null;
  amount: number; chequeNo: string | null; chequeDate: string; drawnOn: string | null; party: string | null; others: number; clearDate: string | null;
  bounceId: number | null; bounceDate: string | null; reason: number | null; note: string | null; bounceVoucherId: number | null; bounceVoucherNo: string | null; bounceVoucherTypeId: number | null; bouncedBy: string | null;
  status: ChequeStatus;
}
export interface ChequeName { id: number; name: string; }
export interface ChequeRegister { from: string; to: string; today: string; locationId: number; branches: ChequeName[]; banks: ChequeName[]; rows: Cheque[]; cut: boolean; }
export interface ChequePlanBill { party: string | null; bill: string | null; backAs: string | null; dueDate: string | null; amount: number; kind: 'back' | 'closed' | 'account'; }
/** What marking a cheque as bounced enters. */
export interface ChequePlan {
  voucherId: number; lineNum: number; voucherNo: string; voucherDate: string; chequeNo: string | null; amount: number; version: number; newTypeId: number; nextNo: string | null; numberByHand: boolean;
  lines: { name: string; drCr: string; amount: number }[]; bills: ChequePlanBill[];
}
export interface ChequeBounce { voucherId: number; lineNum: number; version: number; date: string; reason: number; note: string; manualNo: string; }
