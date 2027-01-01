import { VOUCHER_TYPE } from '../../Models/FinanceModels';
import { APPROVAL_STATE, ApprovalRow, ApprovalWaiting } from '../../Models/ApprovalModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy } from '../finance-vouchers-component/voucher-rules';

/** The voucher types a rule can be for (the server allows no other). */
export const APPROVAL_TYPES: { id: number; name: string; path: string; right: 'purchase' | 'payment' | 'journal' | 'purchaseOrder' }[] = [
  { id: 10, name: 'Purchase Order', path: '/finance/vouchers/purchase-order', right: 'purchaseOrder' },
  { id: 2, name: 'Purchase', path: '/finance/vouchers/purchase', right: 'purchase' },
  { id: VOUCHER_TYPE.payment, name: 'Payment', path: '/finance/vouchers/payment', right: 'payment' },
  { id: VOUCHER_TYPE.journal, name: 'Journal', path: '/finance/vouchers/journal', right: 'journal' },
];

/** "New · bill MCS/2291", "Change of JV/0012", "PO/0004"; the number once it is in the books. */
export function voucherText(r: ApprovalRow): string {
  const bill = r.partyRefNo ? ` · bill ${r.partyRefNo}` : '';
  return (r.isChange && r.state !== APPROVAL_STATE.approved ? `Change of ${r.voucherNo}` : r.voucherNo || 'New') + bill;
}

export function stateText(r: Pick<ApprovalRow, 'state' | 'isChange'>): string {
  return r.state === APPROVAL_STATE.waiting ? (r.isChange ? 'Change waiting' : 'Waiting for approval') : r.state === APPROVAL_STATE.sentBack ? 'Sent back' : r.state === APPROVAL_STATE.approved ? 'Approved' : 'Withdrawn';
}

const dayOf = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
/** Whole days from a time of the server ("2026-12-31T10:42:00") to today. */
export function daysSince(at: string, today: Date): number { return Math.max(0, dayOf(today) - Date.UTC(+at.slice(0, 4), +at.slice(5, 7) - 1, +at.slice(8, 10)) / 86400000); }
/** "Today 10:42", "Yesterday 17:05", "3 days ago". */
export function sinceText(at: string | null | undefined, today: Date): string {
  if (!at) return '';
  const n = daysSince(at, today);
  return n === 0 ? `Today ${at.slice(11, 16)}` : n === 1 ? `Yesterday ${at.slice(11, 16)}` : `${n} days ago`;
}
export function whenText(at: string | null | undefined): string { return at ? `${dmy(at)} ${at.slice(11, 16)}` : ''; }

/** "1,85,000.00 to Malabar Cooling Spares is waiting for approval already." */
export function waitingText(list: ApprovalWaiting[], party: string): string {
  const total = list.reduce((s, x) => s + +x.amount, 0);
  return !list.length ? '' : `${money(total)} to ${party} is waiting for approval already${list.length > 1 ? ` (${list.length} payments)` : ''}.`;
}
