import { Gstr2bPreview, Gstr2bRow, Gstr2bTotal } from '../../Models/Gstr2bModels';
import { gstOf } from './gstr1-rules';

export type Gstr2bTab = 'look' | 'agreed' | 'all';
export const SECTIONS: { state: number; name: string }[] = [
  { state: 1, name: 'Different figures' }, { state: 2, name: 'Perhaps the same bill: same supplier and amount, another number' }, { state: 3, name: 'In GSTR-2B, not in the books' }, { state: 4, name: 'In the books, not in GSTR-2B' },
  { state: 5, name: 'Agreed' }, { state: 6, name: 'Accepted as it is' }, { state: 7, name: 'Not ours' }, { state: 8, name: 'Only listed: not compared with the books' }];

export const inTab = (state: number, tab: Gstr2bTab): boolean => tab === 'all' || (tab === 'look' ? state <= 4 : state >= 5 && state <= 7);

export function findRows(rows: Gstr2bRow[], text: string): Gstr2bRow[] {
  const f = text.trim().toLowerCase();
  return !f ? rows : rows.filter(r => [r.supplier, r.gstin, r.doc?.number, r.bill?.number, r.bill?.voucherNo].some(x => x?.toLowerCase().includes(f)));
}
export interface Gstr2bSection { state: number; name: string; rows: Gstr2bRow[]; }
/** The rows of a tab under their headings, the first `most` of them. */
export function sectionsOf(rows: Gstr2bRow[], tab: Gstr2bTab, most = Infinity): Gstr2bSection[] {
  let left = most;
  return SECTIONS.filter(s => inTab(s.state, tab)).map(s => { const all = rows.filter(r => r.state === s.state), some = all.slice(0, Math.max(0, left)); left -= some.length; return { ...s, rows: some }; }).filter(s => s.rows.length);
}
/** The total of both sides; a document or bill of another month, and what is only listed, is not in it. */
export function totalsOf(rows: Gstr2bRow[]): { doc: Gstr2bTotal; bill: Gstr2bTotal } {
  const zero = (): Gstr2bTotal => ({ documents: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 }), r = { doc: zero(), bill: zero() };
  for (const x of rows) for (const k of ['doc', 'bill'] as const) {
    const f = x[k];
    if (!f?.inMonth || x.state === 8) continue;
    r[k].documents++;
    for (const n of ['taxable', 'igst', 'cgst', 'sgst', 'cess'] as const) r[k][n] += +f[n];
  }
  return r;
}
/** "books have 10,260.00 more GST than GSTR-2B" */
export function apart(inFile: Gstr2bTotal, inBooks: Gstr2bTotal, money: (n: number) => string): string {
  const d = Math.round((gstOf(inBooks) - gstOf(inFile)) * 100) / 100;
  return !d ? 'the same GST on both sides' : `books have ${money(Math.abs(d))} ${d > 0 ? 'more' : 'less'} GST than GSTR-2B`;
}
const many = (n: number, one: string, more = one + 's'): string => `${n} ${n === 1 ? one : more}`;
/** "9 invoices, 1 credit note" */
export function contents(p: Gstr2bPreview): string {
  return [many(p.invoices, 'invoice'), many(p.creditNotes, 'credit note'), ...(p.debitNotes ? [many(p.debitNotes, 'debit note')] : []), many(p.imports, 'import'), ...(p.distributed ? [`${p.distributed} from a distributor`] : [])].join(', ');
}
/** The month before or after: 202601, -1 = 202512. */
export function stepMonth(ym: number, by: number): number { const n = Math.floor(ym / 100) * 12 + (ym % 100) - 1 + by; return Math.floor(n / 12) * 100 + (n % 12) + 1; }
export const monthName = (ym: number): string => new Date(Math.floor(ym / 100), (ym % 100) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export const CREDIT = ['Not taken', 'Taken in part', 'Taken'];

export interface CompareLine { name: string; doc: string; bill: string; diff: string; }
/** The two sides beside each other. */
export function compareLines(r: Gstr2bRow, money: (n: number) => string, date: (d: string) => string): CompareLine[] {
  const d = r.doc, b = r.bill, amt = (n: number | undefined) => n === undefined ? '—' : +n ? money(+n) : '—';
  const line = (name: string, x?: number, y?: number): CompareLine => ({ name, doc: amt(x), bill: amt(y), diff: d && b ? amt(Math.round((+y! - +x!) * 100) / 100) : '' });
  const all = [line('Taxable', d?.taxable, b?.taxable), line('IGST', d?.igst, b?.igst), line('CGST', d?.cgst, b?.cgst), line('SGST', d?.sgst, b?.sgst)];
  if (+(d?.cess ?? 0) || +(b?.cess ?? 0)) all.push(line('Cess', d?.cess, b?.cess));
  const day = b?.date ?? b?.voucherDate;
  return [{ name: 'Number', doc: d?.number ?? '—', bill: b ? b.number || '—' : '—', diff: '' }, { name: 'Date', doc: d ? date(d.date) : '—', bill: day ? date(day) : '—', diff: '' }, ...all, line('Bill amount', d?.amount, b?.amount),
    ...(d?.reverseCharge || b?.reverseCharge ? [{ name: 'Reverse charge', doc: d ? (d.reverseCharge ? 'Yes' : 'No') : '—', bill: b ? (b.reverseCharge ? 'Yes' : 'No') : '—', diff: '' }] : []),
    { name: 'Credit', doc: d ? (d.creditAvailable ? 'Available' : 'Not available') : '—', bill: b ? CREDIT[b.credit] : '—', diff: '' }];
}
