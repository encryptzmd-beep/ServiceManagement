import { GstRateLine, GstRatePick } from '../../Models/PurchaseModels';

/** "5%", "0.25%". */
export function pct(r: number): string { return `${+r}%`; }
/** "5% or 18%", "5%, 12% or 18%". */
export function ratesText(rates: GstRatePick[]): string {
  const t = rates.map(r => pct(r.rate));
  return t.length < 2 ? t.join('') : `${t.slice(0, -1).join(', ')} or ${t[t.length - 1]}`;
}
/** The HSN of the line has more than one GST rate. */
export function hasRates(l: GstRateLine): boolean { return (l.gstRates?.length ?? 0) > 1; }
/** ... and none is chosen: the voucher is not saved. */
export function needsRate(l: GstRateLine): boolean { return hasRates(l) && l.gstRate == null; }
/** Next to the HSN of the line: why it has the rate it has, or the rates there are. */
export function rateNote(l: GstRateLine): string {
  if (!hasRates(l)) return '';
  if (l.gstRateChoice == null && l.gstRate != null && l.gstRateAutoBy === 'item') return 'rate chosen on the item';
  if (l.gstRateChoice == null && l.gstRate != null && l.gstRateAutoBy === 'value') return 'rate by the value of one';
  return l.gstRates!.map(r => pct(r.rate)).join(' / ');
}
/** What stops a save (the words of the server's GstEngine.ChooseRate); n = the line's index. */
export function rateProblem(l: GstRateLine, n: number): string | null {
  return needsRate(l) ? `Line ${n + 1}: choose the GST rate of ${l.itemName} (${ratesText(l.gstRates!)}).` : null;
}
/** A saved line keeps its rate when it is changed (0.1% is merchant export, not a rate of the HSN). */
export function keepRate(l: GstRateLine): void {
  l.gstRateChoice = l.gstRate == null || +l.gstRate === 0.1 ? null : +l.gstRate;
  l.gstRateKept = l.gstRateChoice != null;
}
/** Another item on the line: nothing chosen, nothing known. */
export function clearRate(l: GstRateLine): void {
  l.gstRate = null; l.gstRateChoice = null; l.gstRates = []; l.gstRateAuto = null; l.gstRateAutoBy = null; l.gstRateKept = false;
}
/** The server's rates on the line. A kept rate that the line takes by itself is no choice: it follows the item or the value again. */
export function takeRates(l: GstRateLine, s: GstRateLine): void {
  l.gstRates = s.gstRates ?? [];
  l.gstRateAuto = s.gstRateAuto ?? null;
  l.gstRateAutoBy = s.gstRateAutoBy ?? null;
  if (l.gstRateKept && (!hasRates(l) || (l.gstRateAuto != null && +l.gstRateAuto === l.gstRateChoice))) l.gstRateChoice = null;
  l.gstRateKept = false;
}
