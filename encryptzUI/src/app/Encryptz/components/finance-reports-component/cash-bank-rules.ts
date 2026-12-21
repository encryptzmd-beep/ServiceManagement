import { CashBankMonthDto, CashBelowZeroDto, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { Period, dmy } from '../finance-vouchers-component/voucher-rules';

/** Finance › Reports › Cash / Bank book (page 16): the rules of the screen, kept apart so they are tested alone. */

export const CB_PERIODS: { id: Period; name: string; short: string }[] = [
  { id: 'today', name: 'Today', short: 'Today' }, { id: 'month', name: 'This month', short: 'Month' },
  { id: 'fy', name: 'This FY', short: 'FY' }, { id: 'range', name: 'From – To', short: 'From–To' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "December 2026"; a month cut by the period shows its days: "15 – 31 December 2026". */
export function monthName(m: Pick<CashBankMonthDto, 'from' | 'to'>): string {
  const f = m.from.slice(0, 10), t = m.to.slice(0, 10);
  const y = +f.slice(0, 4), mo = +f.slice(5, 7), fd = +f.slice(8, 10), td = +t.slice(8, 10);
  const last = new Date(y, mo, 0).getDate();
  const name = `${MONTHS[mo - 1]} ${y}`;
  return fd === 1 && td === last ? name : `${fd} – ${td} ${name}`;
}

/** yyyymm of a month row (kept in the URL to come back to it). */
export function monthKey(m: Pick<CashBankMonthDto, 'from'>): number { return +m.from.slice(0, 4) * 100 + +m.from.slice(5, 7); }

/** The red mark of a cash ledger: "below zero on 14-12-2026 (−350.00)". */
export function belowText(b: CashBelowZeroDto | undefined | null): string {
  return b ? `below zero on ${dmy(b.date)} (−${money(Math.abs(b.balance))})` : '';
}

/** The ledgers of the list in screen order (PgUp / PgDn on the month summary). */
export function cbLedgers(rows: TrialBalanceRowDto[]): TrialBalanceRowDto[] { return rows.filter(r => r.kind === 'L'); }

/** The ledger before (-1) or after (+1) this one; null at either end. */
export function neighbour(rows: TrialBalanceRowDto[], id: number, dir: 1 | -1): TrialBalanceRowDto | null {
  const l = cbLedgers(rows);
  const at = l.findIndex(r => r.id === id);
  return at < 0 ? null : l[at + dir] ?? null;
}

/** A group stays listed while the find matches a ledger under it. */
export function cbFind(rows: TrialBalanceRowDto[], find: string, matches: (r: TrialBalanceRowDto) => boolean): TrialBalanceRowDto[] {
  if (!find.trim()) return rows;
  const keep = new Set<TrialBalanceRowDto>();
  rows.forEach((r, i) => {
    if (!matches(r)) return;
    keep.add(r);
    // its groups above it
    let lvl = r.level;
    for (let j = i - 1; j >= 0 && lvl > 0; j--) if (rows[j].kind === 'G' && rows[j].level < lvl) { keep.add(rows[j]); lvl = rows[j].level; }
  });
  return rows.filter(r => keep.has(r));
}
