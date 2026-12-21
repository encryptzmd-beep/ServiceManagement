import { TrialBalanceRowDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { Period } from '../finance-vouchers-component/voucher-rules';

/** Finance › Reports › Trial Balance (page 15): the rules of the screen, kept apart so they are tested alone. */

export const TB_PERIODS: { id: Period; name: string; short: string }[] = [
  { id: 'month', name: 'This month', short: 'Month' }, { id: 'fy', name: 'This FY', short: 'FY' }, { id: 'range', name: 'From – To', short: 'From–To' },
];

/** A balance with its side: "1,63,500.00 Dr", "46,000.00 Cr"; empty for zero. */
export function drcr(n: number): string {
  if (Math.abs(n) < 0.005) return '';
  return `${money(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`;
}

/** The rows under a group (all of them, its whole branch of the tree), or every row at the top. */
function under(rows: TrialBalanceRowDto[], groupId: number | null): { rows: TrialBalanceRowDto[]; base: number } {
  if (groupId === null) return { rows, base: 0 };
  const at = rows.findIndex(r => r.kind === 'G' && r.id === groupId);
  if (at < 0) return { rows: [], base: 0 };
  const lvl = rows[at].level;
  const out: TrialBalanceRowDto[] = [];
  for (let i = at + 1; i < rows.length && rows[i].level > lvl; i++) out.push(rows[i]);
  return { rows: out, base: lvl + 1 };
}

/**
 * What the screen lists, with each row's indent: at the top or inside an opened group; Detailed shows the whole tree
 * under it, otherwise only the first level (Tally's condensed view).
 */
export function tbVisible(rows: TrialBalanceRowDto[], groupId: number | null, detailed: boolean): { row: TrialBalanceRowDto; indent: number }[] {
  const u = under(rows, groupId);
  return u.rows.filter(r => detailed || r.level === u.base).map(row => ({ row, indent: row.level - u.base }));
}

/** The groups from the top down to the opened one (the crumb "Trial Balance › Current Assets › Bank Accounts"). */
export function tbCrumbs(rows: TrialBalanceRowDto[], groupId: number | null): TrialBalanceRowDto[] {
  const out: TrialBalanceRowDto[] = [];
  const seen = new Set<number>();
  let id = groupId;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const g = rows.find(r => r.kind === 'G' && r.id === id);
    if (!g) break;
    out.unshift(g);
    id = g.parentGroupId;
  }
  return out;
}

export function tbMatches(r: TrialBalanceRowDto, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (!q) return true;
  if ((r.name ?? '').toLowerCase().includes(q)) return true;
  const n = q.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(n) && [r.opening, r.debit, r.credit, r.closing].some(v => Math.abs(v).toFixed(2).startsWith(n));
}

/** The closing in the two Tally columns: Dr on the left, Cr on the right. */
export function closingCols(n: number): { debit: number | null; credit: number | null } {
  if (Math.abs(n) < 0.005) return { debit: null, credit: null };
  return n > 0 ? { debit: n, credit: null } : { debit: null, credit: -n };
}
