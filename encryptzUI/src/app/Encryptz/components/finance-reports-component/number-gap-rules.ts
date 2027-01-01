import { GapSeries, NumberGap } from '../../Models/NumberGapModels';

/** Voucher Number Gaps (page 58, approved mock docs/mockups/finance-number-gaps.html). */
export const yearName = (y: number): string => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
export const gapKey = (s: GapSeries): string => `${s.seriesId}|${s.periodKey}|${s.stem}`;
export const gapName = (g: { from: number; to: number; fromNo: string; toNo: string }): string => g.from === g.to ? g.fromNo : `${g.fromNo} to ${g.toNo}`;
const count = (n: number): string => (+n).toLocaleString('en-IN');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** What tells rows of one series apart: the month of a series that restarts monthly, the text before typed numbers. */
export function gapPeriod(s: GapSeries, year: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(s.periodKey), month = m && s.periodKey !== yearName(year) ? MONTHS[+m[2] - 1] : undefined;
  return [month ? `${month} ${m![1]}` : '', s.stem ? `${s.stem}…` : ''].filter(Boolean).join(' · ');
}

export type GapStatus = 'missing' | 'written' | 'later' | 'none';
export const missingOf = (s: GapSeries): NumberGap[] => s.gaps.filter(g => g.kind === 'missing');
export const laterOf = (s: GapSeries): NumberGap[] => s.gaps.filter(g => g.kind === 'later');
export function gapStatus(s: GapSeries): GapStatus {
  return s.missing ? (missingOf(s).every(g => g.reason) ? 'written' : 'missing') : s.toCome ? 'later' : 'none';
}
export const GAP_PILL: Record<GapStatus, string> = { missing: 'bad', written: 'warn', later: 'navyp', none: 'ok' };
export const gapStatusText = (s: GapSeries): string => ({ missing: `${count(s.missing)} missing`, written: 'Reason written', later: `${count(s.toCome)} still to come`, none: 'No gaps' })[gapStatus(s)];

export type GapBox = 'all' | 'missing' | 'later' | 'cancelled' | 'none';
export const GAP_BOXES: { id: GapBox; name: string }[] = [{ id: 'all', name: 'All series' }, { id: 'missing', name: 'Missing' }, { id: 'later', name: 'Still to come' }, { id: 'cancelled', name: 'Cancelled' }, { id: 'none', name: 'No gaps' }];
export function inGapBox(s: GapSeries, b: GapBox): boolean {
  return b === 'all' || (b === 'missing' ? s.missing > 0 : b === 'later' ? s.toCome > 0 : b === 'cancelled' ? s.cancelled > 0 : !s.missing && !s.toCome);
}
export function gapBoxes(rows: GapSeries[], year: number): { id: GapBox; name: string; figure: string; text: string }[] {
  return GAP_BOXES.map(b => {
    const mine = rows.filter(s => inGapBox(s, b.id)), sum = (f: (s: GapSeries) => number) => mine.reduce((n, s) => n + f(s), 0);
    const figure = b.id === 'missing' ? sum(s => s.missing) : b.id === 'later' ? sum(s => s.toCome) : b.id === 'cancelled' ? sum(s => s.cancelled) : mine.length;
    const text = b.id === 'all' ? yearName(year) : b.id === 'none' ? 'series in order' : !mine.length ? 'none' : b.id === 'cancelled' ? 'numbers kept' : `in ${mine.length} series`;
    return { ...b, figure: count(figure), text };
  });
}
export function findSeries(rows: GapSeries[], text: string): GapSeries[] {
  const f = text.trim().toLowerCase();
  if (!f) return rows;
  return rows.filter(s => [s.typeName, s.seriesName, s.branchName, s.firstNo, s.lastNo, ...s.gaps.flatMap(g => [g.fromNo, g.toNo, g.reason]), ...s.cancelledNos.flatMap(c => [c.voucherNo, c.cancelledBy, c.cancelReason])].some(x => x?.toLowerCase().includes(f)));
}
export const gapCount = count;
