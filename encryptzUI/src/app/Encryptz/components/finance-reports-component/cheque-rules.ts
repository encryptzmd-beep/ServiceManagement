import { Cheque, ChequeStatus } from '../../Models/ChequeModels';
import { Period, dmy, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';

/** Cheque Register (page 57, approved mock docs/mockups/finance-cheque-register.html). */
export type ChequePeriod = 'month' | 'last' | 'quarter' | 'fy' | 'range';
export const CHEQUE_PERIODS: { id: ChequePeriod; name: string }[] = [{ id: 'month', name: 'This month' }, { id: 'last', name: 'Last month' }, { id: 'quarter', name: 'Quarter' }, { id: 'fy', name: 'Year' }, { id: 'range', name: 'Dates' }];
export function chequeRange(p: ChequePeriod, today: Date, range: { from: string; to: string }): { from: string; to: string } {
  const y = today.getFullYear(), m = today.getMonth();
  if (p === 'last') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  if (p === 'quarter') { const a = Math.floor(m / 3) * 3; return { from: ymd(new Date(y, a, 1)), to: ymd(new Date(y, a + 3, 0)) }; }
  return periodRange(p as Period, today, range);
}

/** As ChequeRules.Reasons of the API. */
export const BOUNCE_REASONS: { id: number; name: string }[] = [
  { id: 1, name: 'Funds insufficient' }, { id: 2, name: 'Signature differs' }, { id: 3, name: 'Payment stopped' }, { id: 4, name: 'Account closed' },
  { id: 5, name: 'Date of the cheque' }, { id: 6, name: 'Amount in words and figures differ' }, { id: 9, name: 'Other' },
];
export const reasonName = (id: number | null): string => BOUNCE_REASONS.find(r => r.id === id)?.name ?? '';

/** The boxes on top: they filter the list. Not cleared counts the ones that are too old. */
export type ChequeBox = 'all' | 'open' | 'later' | 'cleared' | 'bounced';
export const BOXES: { id: ChequeBox; name: string }[] = [{ id: 'all', name: 'All' }, { id: 'open', name: 'Not cleared' }, { id: 'later', name: 'Post-dated' }, { id: 'cleared', name: 'Cleared' }, { id: 'bounced', name: 'Bounced' }];
export const inBox = (c: Cheque, b: ChequeBox): boolean => b === 'all' || c.status === b || (b === 'open' && c.status === 'old');
const sum = (rows: Cheque[]): number => Math.round(rows.reduce((n, c) => n + +c.amount, 0) * 100) / 100;
export const chequesText = (n: number): string => n ? `${n} cheque${n === 1 ? '' : 's'}` : 'none';
export function boxesOf(rows: Cheque[]): { id: ChequeBox; name: string; amount: number; text: string }[] {
  return BOXES.map(b => {
    const mine = rows.filter(c => inBox(c, b.id)), old = b.id === 'open' ? mine.filter(c => c.status === 'old').length : 0;
    return { ...b, amount: sum(mine), text: chequesText(mine.length) + (old ? `, ${old} older than 3 months` : '') };
  });
}
export const totalOfCheques = sum;

const days = (a: string, b: string): number => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
const dayText = (n: number): string => `${n} day${n === 1 ? '' : 's'}`;
export const STATUS_NAME: Record<ChequeStatus, string> = { open: 'Not cleared', old: 'Not cleared', later: 'Post-dated', cleared: 'Cleared', bounced: 'Bounced' };
export const STATUS_PILL: Record<ChequeStatus, string> = { open: 'navyp', old: 'warn', later: 'warn', cleared: 'ok', bounced: 'bad' };
/** What stands under the status. */
export function statusText(c: Cheque, today: string): string {
  switch (c.status) {
    case 'bounced': return [dmy(c.bounceDate!), reasonName(c.reason), c.bounceVoucherNo].filter(Boolean).join(' · ');
    case 'cleared': return dmy(c.clearDate!);
    case 'later': return `due in ${dayText(days(today, c.chequeDate))}`;
    case 'old': return 'older than 3 months: the bank does not pay it';
    default: { const n = days(c.chequeDate, today); return n > 0 ? dayText(n) : 'today'; }
  }
}
export const partyText = (c: Cheque): string => (c.party || '—') + (c.others > 0 ? ` + ${c.others} more` : '');
export const chequeKey = (c: Cheque): string => `${c.voucherId}-${c.lineNum}`;
export function findCheques(rows: Cheque[], text: string): Cheque[] {
  const f = text.trim().toLowerCase(), n = f.replace(/,/g, '');
  if (!f) return rows;
  return rows.filter(c => [c.party, c.chequeNo, c.voucherNo, c.drawnOn, c.bankName, c.bounceVoucherNo].some(x => x?.toLowerCase().includes(f)) || (/^\d+(\.\d+)?$/.test(n) && (+c.amount).toFixed(2).startsWith(n)));
}
