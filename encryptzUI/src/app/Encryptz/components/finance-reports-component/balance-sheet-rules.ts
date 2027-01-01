import { BalanceSheetDto, TrialBalanceRowDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { PlLine, level, treeLines } from './profit-loss-rules';

/** Finance › Reports › Balance Sheet (page 18): the lines of the screen, kept apart so they are tested alone. */

const signed = (n: number): string => (n < 0 ? '−' : '') + money(n);

/** The Profit & Loss A/c line; Detailed adds its parts (Opening Balance, Current Period, Transferred) in the inner column. */
export function plLines(r: BalanceSheetDto, detailed: boolean): PlLine[] {
  const note = `Opening ${signed(r.plOpening)} · this period ${signed(r.plCurrent)}` + (Math.abs(r.plTransferred) >= 0.005 ? ` · transferred ${signed(r.plTransferred)}` : '');
  const out: PlLine[] = [{ key: 'pl', kind: 'pl', name: 'Profit & Loss A/c', amount: r.plTotal, inner: false, indent: 0, loss: r.plTotal < 0, note: detailed ? undefined : note }];
  if (detailed) {
    out.push({ key: 'pl-open', kind: 'part', name: 'Opening Balance', amount: r.plOpening, inner: true, indent: 1 });
    out.push({ key: 'pl-cur', kind: 'part', name: 'Current Period', amount: r.plCurrent, inner: true, indent: 1 });
    if (Math.abs(r.plTransferred) >= 0.005) out.push({ key: 'pl-tr', kind: 'part', name: 'Transferred', amount: r.plTransferred, inner: true, indent: 1 });
  }
  return out;
}

const diffLine = (r: BalanceSheetDto): PlLine =>
  ({ key: 'diff', kind: 'diff', name: 'Difference in opening balances', amount: Math.abs(r.difference), inner: false, indent: 0, loss: true });
const totalLine = (k: string, amount: number): PlLine => ({ key: k, kind: 'total', name: 'Total', amount, inner: false, indent: 0 });
const hasDiff = (r: BalanceSheetDto) => Math.abs(r.difference) >= 0.005;

/** The liabilities side: the groups (credit shown positive), the Profit & Loss A/c, the difference when the assets are more. */
function leftLines(r: BalanceSheetDto, detailed: boolean): PlLine[] {
  const out = [...treeLines(r.liabilities, 'cr', detailed), ...plLines(r, detailed)];
  if (hasDiff(r) && r.difference > 0) out.push(diffLine(r));
  return out;
}
function rightLines(r: BalanceSheetDto, detailed: boolean): PlLine[] {
  const out = treeLines(r.assets, 'dr', detailed);
  if (hasDiff(r) && r.difference < 0) out.push(diffLine(r));
  return out;
}

/** Tally's horizontal form: Capital and Liabilities on the left, Assets on the right, level line by line, the same Total. */
export function bsSides(r: BalanceSheetDto, detailed: boolean): { left: PlLine[]; right: PlLine[] } {
  const left = leftLines(r, detailed), right = rightLines(r, detailed);
  level(left, right, 'b');
  left.push(totalLine('total-l', r.totalLiabilities));
  right.push(totalLine('total-r', r.totalAssets));
  return { left, right };
}

/** The vertical form (Ctrl+V, and always on a phone): Capital and Liabilities with their total, then Assets with theirs. */
export function bsVertical(r: BalanceSheetDto, detailed: boolean): PlLine[] {
  return [
    { key: 'sec-l', kind: 'sec', name: 'Capital and Liabilities', amount: null, inner: false, indent: 0 },
    ...leftLines(r, detailed), totalLine('total-l', r.totalLiabilities),
    { key: 'sec-a', kind: 'sec', name: 'Assets', amount: null, inner: false, indent: 0 },
    ...rightLines(r, detailed), totalLine('total-r', r.totalAssets),
  ];
}

/** The side a group is on, and whether its amounts are shown as credit (liabilities). */
export function bsTreeOf(r: BalanceSheetDto, groupId: number): { rows: TrialBalanceRowDto[]; credit: boolean } | null {
  if (r.liabilities.some(x => x.kind === 'G' && x.id === groupId)) return { rows: r.liabilities, credit: true };
  if (r.assets.some(x => x.kind === 'G' && x.id === groupId)) return { rows: r.assets, credit: false };
  return null;
}
