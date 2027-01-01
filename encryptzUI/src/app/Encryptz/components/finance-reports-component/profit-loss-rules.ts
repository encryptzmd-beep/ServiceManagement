import { ProfitLossDto, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { tbVisible } from './trial-balance-rules';

/** Finance › Reports › Profit & Loss (page 17): the lines of the screen, kept apart so they are tested alone. */

/**
 * One line of a side. kind: G a group (opens its Group Summary), L a ledger and S a stock ledger (open the Ledger report),
 * stock the Opening / Closing Stock line (opens the Closing Stock page), gp gross profit or loss, np nett profit or loss, sum the Trading total,
 * total the Total, gap an empty line that keeps the two sides level, sec a heading (vertical);
 * Balance Sheet: pl the Profit & Loss A/c line (opens the Profit & Loss), part a part of it, diff the difference in opening balances.
 * inner: the amount sits in the inner column (a ledger or sub-group under its group).
 * less: a deduction in the vertical form, shown in brackets.
 */
export interface PlLine {
  key: string; kind: 'G' | 'L' | 'S' | 'stock' | 'gp' | 'np' | 'sum' | 'total' | 'gap' | 'sec' | 'pl' | 'part' | 'diff';
  name: string; amount: number | null; inner: boolean; indent: number; id?: number; note?: string; loss?: boolean; less?: boolean;
}

export const plOpens = (l: PlLine | null | undefined): boolean => !!l && (l.kind === 'G' || l.kind === 'L' || l.kind === 'S' || l.kind === 'pl' || l.kind === 'stock');

/** "1,20,000.00"; a deduction or an amount on the wrong side in brackets. */
export function plAmount(l: PlLine): string {
  if (l.amount === null) return '';
  const neg = (l.amount < 0) !== !!l.less;
  const t = money(Math.abs(l.amount));
  return neg && Math.abs(l.amount) >= 0.005 ? `(${t})` : t;
}

/** The lines of one tree: the top groups with their amount, and in Detailed the rows under them in the inner column. */
export function treeLines(rows: TrialBalanceRowDto[], side: 'dr' | 'cr', detailed: boolean, less = false): PlLine[] {
  return tbVisible(rows, null, detailed).map(({ row, indent }) => ({
    key: row.kind + row.id, kind: row.kind as 'G' | 'L', id: row.id, indent, inner: indent > 0,
    name: (less && indent === 0 ? 'Less: ' : '') + (row.name ?? ''),
    amount: side === 'dr' ? row.closing : -row.closing, less: less && indent === 0,
  }));
}

function stockLines(r: ProfitLossDto, which: 'opening' | 'closing', detailed: boolean, less = false): PlLine[] {
  const amt = which === 'opening' ? r.openingStock : r.closingStock;
  const on = which === 'opening' ? r.openingStockOn : r.closingStockOn;
  if (!on && !r.stock.length && Math.abs(amt) < 0.005) return [];
  const day = which === 'opening' ? r.from : r.to;
  const note = on ? `Entered as on ${dmy(on)}` : which === 'opening' && dmy(r.from) === dmy(r.booksStart) ? `Stock openings, ${dmy(day)}` : `Stock-in-Hand on ${dmy(day)}`;
  const out: PlLine[] = [{ key: 'stock-' + which, kind: 'stock', name: (less ? 'Less: ' : '') + (which === 'opening' ? 'Opening Stock' : 'Closing Stock'),
                           amount: amt, inner: false, indent: 0, note, less }];
  // an entered closing stock takes the place of every Stock-in-Hand ledger
  if (detailed && !on) for (const s of r.stock) {
    out.push({ key: `S${s.ledgerId}-${which}`, kind: 'S', id: s.ledgerId, name: s.name ?? '', amount: which === 'opening' ? s.opening : s.closing, inner: true, indent: 1 });
  }
  return out;
}

export const gap = (k: string): PlLine => ({ key: k, kind: 'gap', name: '', amount: null, inner: false, indent: 0 });
export function level(a: PlLine[], b: PlLine[], k: string): void {
  while (a.length < b.length) a.push(gap(`${k}-a${a.length}`));
  while (b.length < a.length) b.push(gap(`${k}-b${b.length}`));
}

export const hasTrading = (r: ProfitLossDto): boolean =>
  !!(r.tradingDr.length || r.tradingCr.length || r.stock.length || r.closingStockOn || Math.abs(r.tradingTotal) >= 0.005);

/** Tally's horizontal form: the left (Dr) and right (Cr) side, the Trading part on top, kept level line by line. */
export function plSides(r: ProfitLossDto, detailed: boolean): { left: PlLine[]; right: PlLine[] } {
  const gp = r.grossProfit, np = r.nettProfit;
  const left: PlLine[] = [], right: PlLine[] = [];
  if (hasTrading(r)) {
    left.push(...stockLines(r, 'opening', detailed), ...treeLines(r.tradingDr, 'dr', detailed));
    right.push(...treeLines(r.tradingCr, 'cr', detailed), ...stockLines(r, 'closing', detailed));
    if (gp > 0) left.push({ key: 'gp-co', kind: 'gp', name: 'Gross Profit c/o', amount: gp, inner: false, indent: 0 });
    if (gp < 0) right.push({ key: 'gl-co', kind: 'gp', name: 'Gross Loss c/o', amount: -gp, inner: false, indent: 0, loss: true });
    level(left, right, 't');
    left.push({ key: 'sum-l', kind: 'sum', name: '', amount: r.tradingTotal, inner: false, indent: 0 });
    right.push({ key: 'sum-r', kind: 'sum', name: '', amount: r.tradingTotal, inner: false, indent: 0 });
    if (gp < 0) left.push({ key: 'gl-bf', kind: 'gp', name: 'Gross Loss b/f', amount: -gp, inner: false, indent: 0, loss: true });
    if (gp > 0) right.push({ key: 'gp-bf', kind: 'gp', name: 'Gross Profit b/f', amount: gp, inner: false, indent: 0 });
  }
  left.push(...treeLines(r.plDr, 'dr', detailed));
  right.push(...treeLines(r.plCr, 'cr', detailed));
  if (np > 0) left.push({ key: 'np', kind: 'np', name: 'Nett Profit', amount: np, inner: false, indent: 0 });
  if (np < 0) right.push({ key: 'nl', kind: 'np', name: 'Nett Loss', amount: -np, inner: false, indent: 0, loss: true });
  // the two Trading sides are level already; level the rest
  const cut = left.findIndex(x => x.kind === 'sum') + 1;
  const l2 = left.splice(cut), r2 = right.splice(cut);
  level(l2, r2, 'p');
  left.push(...l2, { key: 'total-l', kind: 'total', name: 'Total', amount: r.plTotal, inner: false, indent: 0 });
  right.push(...r2, { key: 'total-r', kind: 'total', name: 'Total', amount: r.plTotal, inner: false, indent: 0 });
  return { left, right };
}

/** The vertical form (Ctrl+V, and always on a phone): incomes first, deductions in brackets. */
export function plVertical(r: ProfitLossDto, detailed: boolean): PlLine[] {
  const out: PlLine[] = [];
  if (hasTrading(r)) {
    out.push({ key: 'sec-t', kind: 'sec', name: 'Trading', amount: null, inner: false, indent: 0 });
    out.push(...treeLines(r.tradingCr, 'cr', detailed), ...stockLines(r, 'closing', detailed));
    out.push(...stockLines(r, 'opening', detailed, true), ...treeLines(r.tradingDr, 'dr', detailed, true));
    out.push({ key: 'gp', kind: 'gp', name: r.grossProfit < 0 ? 'Gross Loss' : 'Gross Profit', amount: r.grossProfit, inner: false, indent: 0, loss: r.grossProfit < 0 });
  }
  out.push({ key: 'sec-p', kind: 'sec', name: 'Profit & Loss', amount: null, inner: false, indent: 0 });
  out.push(...treeLines(r.plCr, 'cr', detailed), ...treeLines(r.plDr, 'dr', detailed, true));
  out.push({ key: 'np', kind: 'np', name: r.nettProfit < 0 ? 'Nett Loss' : 'Nett Profit', amount: r.nettProfit, inner: false, indent: 0, loss: r.nettProfit < 0 });
  return out;
}

/** The tree a group is in, and whether its amounts are shown as income (credit). */
export function plTreeOf(r: ProfitLossDto, groupId: number): { rows: TrialBalanceRowDto[]; income: boolean } | null {
  for (const [rows, income] of [[r.tradingDr, false], [r.tradingCr, true], [r.plDr, false], [r.plCr, true]] as const) {
    if (rows.some(x => x.kind === 'G' && x.id === groupId)) return { rows, income };
  }
  return null;
}

export function plMatches(l: PlLine, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (!q || !plOpens(l)) return false;
  if (l.name.toLowerCase().includes(q)) return true;
  const n = q.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(n) && l.amount !== null && Math.abs(l.amount).toFixed(2).startsWith(n);
}
