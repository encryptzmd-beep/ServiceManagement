import { BankCleared, BankEntry, BankLine, BankRec } from '../../Models/BankRecModels';
import { INSTRUMENTS } from '../../Models/FinanceModels';

export type BankTab = 'open' | 'lines' | 'cleared';
/** "Cheque 000231"; an entry without a number shows how it was paid. */
export function refText(e: Pick<BankEntry, 'refType' | 'refNo'>): string {
  const name = INSTRUMENTS.find(x => x.id === e.refType)?.name ?? '';
  return e.refType === 9 || !name ? e.refNo ?? '' : [name, e.refNo].filter(Boolean).join(' ');
}
export const voucherText = (e: Pick<BankEntry, 'voucherNo' | 'oldEntryId'>): string => e.oldEntryId ? 'Before the books' : e.voucherNo ?? '';
export const signed = (e: { paid?: number; received?: number; withdrawn?: number; deposited?: number }): number => Math.round(((+(e.received ?? e.deposited ?? 0)) - (+(e.paid ?? e.withdrawn ?? 0))) * 100) / 100;
/** "6,87,500.00 Dr"; a bank account in Cr is overdrawn. */
export const bookText = (n: number, money: (n: number) => string): string => !n ? money(0) : `${money(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`;
/** The balance of the bank: minus = overdrawn. */
export const bankText = (n: number, money: (n: number) => string): string => n < 0 ? `${money(-n)} overdrawn` : money(n);
const many = (n: number, one: string, more = one + 's'): string => `${n} ${n === 1 ? one : more}`;
export const entriesText = (n: number): string => many(n, 'entry', 'entries');

/** Why the bank has another balance than it should. */
export function whyText(d: Pick<BankRec, 'difference' | 'notExplained' | 'lineCount' | 'bankBalance' | 'lastLine'>, money: (n: number) => string): string {
  if (d.bankBalance === null) return d.lastLine ? 'no balance in the file' : 'nothing imported yet';
  const diff = d.difference ?? 0, rest = d.notExplained ?? 0;
  if (!diff && !d.lineCount) return 'the same: reconciled';
  const said = diff ? `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}` : 'the same';
  return [said + (d.lineCount ? `: ${many(d.lineCount, 'line')} to look at` : ''), rest ? `${money(Math.abs(rest))} not explained` : ''].filter(Boolean).join(', ');
}
/** What a part that no line explains may be. */
export const NOT_EXPLAINED = 'A part of the difference is not in the lines to look at. Look for a day that was not imported, an entry cleared by hand that is not in the statement, a cheque from before the books, or the opening balance of the account.';

export const HOW = ['', 'date typed', 'statement, by number', 'statement, said to be the same', 'statement, chosen', 'older entries together'];
export const howText = (r: Pick<BankCleared, 'how' | 'byName'>): string => r.how === 2 ? HOW[2] : `${HOW[r.how] ?? ''}${r.byName ? ' by ' + r.byName : ''}`;

const has = (f: string, ...x: (string | null | undefined)[]): boolean => x.some(v => v?.toLowerCase().includes(f));
const amountHas = (f: string, ...n: number[]): boolean => { const t = f.replace(/,/g, ''); return /^\d[\d.]*$/.test(t) && n.some(v => +v && (+v).toFixed(2).includes(t)); };
export function findEntries(rows: BankEntry[], text: string): BankEntry[] {
  const f = text.trim().toLowerCase();
  return !f ? rows : rows.filter(e => has(f, voucherText(e), e.party, refText(e), e.branchName) || amountHas(f, e.paid, e.received));
}
export function findLines(rows: BankLine[], text: string): BankLine[] {
  const f = text.trim().toLowerCase();
  return !f ? rows : rows.filter(l => has(f, l.text, l.refNo, l.perhaps?.voucherNo, l.perhaps?.party) || amountHas(f, l.withdrawn, l.deposited));
}
export interface LineGroup { name: string; rows: BankLine[]; }
export function lineGroups(rows: BankLine[], most = Infinity): LineGroup[] {
  const a = rows.filter(l => l.perhaps), b = rows.filter(l => !l.perhaps), first = a.slice(0, most);
  return [{ name: 'Perhaps the same: same amount, no number to be sure', rows: first }, { name: 'In the statement, not in the books', rows: b.slice(0, Math.max(0, most - first.length)) }].filter(g => g.rows.length);
}
