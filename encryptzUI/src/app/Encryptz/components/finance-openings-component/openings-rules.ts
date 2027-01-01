import { LEDGER_KIND, OpeningBillDto, OpeningRowDto } from '../../Models/FinanceModels';

/** Finance › Masters › Opening Balances: the rules the page shares (no Angular, tested on its own). */

export const TRACK_BY = [{ id: 0, name: 'Branch only', tag: 'Branch' }, { id: 1, name: 'Cost centre', tag: 'Cost centre' }, { id: 2, name: 'Project', tag: 'Project' }];

export const OPENING_CHIPS = [
  { id: 'all', name: 'All' }, { id: 'with', name: 'With opening' }, { id: 'without', name: 'Without' },
  { id: 'party', name: 'Parties' }, { id: 'bank', name: 'Bank & cash' },
];

/** The side an opening starts on: assets and expenses Dr; liabilities, capital and income Cr. */
export const naturalSide = (nature: number): 'D' | 'C' => (nature === 2 || nature === 3 ? 'C' : 'D');

/** Liabilities, assets, then the Profit & Loss ledgers (folded). */
export const bandOf = (nature: number): 'liab' | 'asset' | 'pl' => (nature === 2 ? 'liab' : nature === 1 ? 'asset' : 'pl');
export const BAND_NAMES = { liab: 'Liabilities', asset: 'Assets', pl: 'Profit & Loss ledgers (usually no opening)' } as const;

/** stock = the Opening Stock ledger, from the Stock tab; auto = another stock ledger (Closing Stock), worked out by the books. */
export type OpeningSource = 'typed' | 'bills' | 'split' | 'stock' | 'auto';

/** Where the opening of a ledger comes from: typed in the grid, its bills, its split rows, or stock (with Items). */
export function sourceOf(r: Pick<OpeningRowDto, 'isBillWise' | 'trackBy' | 'ledgerKind'> & { systemKey?: string | null }): OpeningSource {
  if (r.ledgerKind === LEDGER_KIND.stock) return r.systemKey === 'OPENING_STOCK' ? 'stock' : 'auto';
  if (r.isBillWise) return 'bills';
  if (r.trackBy > 0) return 'split';
  return 'typed';
}

/** "1,85,000.00" or "185000" → 185000; null when it is not an amount (or negative). */
export function parseAmount(text: string | number | null | undefined): number | null {
  if (text == null) return 0;
  const s = String(text).replace(/[,\s₹]/g, '');
  if (s === '') return 0;
  if (!/^\d*\.?\d*$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Dr is plus, Cr is minus. */
export const signed = (amount: number, drCr: string): number => (drCr === 'C' ? -amount : amount);

/** Total Dr, total Cr and the difference (Dr − Cr) of a list of openings. */
export function totals(rows: { amount: number; drCr: string }[]): { dr: number; cr: number; diff: number } {
  let dr = 0, cr = 0;
  for (const r of rows) { if (r.drCr === 'C') cr += r.amount || 0; else dr += r.amount || 0; }
  dr = Math.round(dr * 100) / 100; cr = Math.round(cr * 100) / 100;
  return { dr, cr, diff: Math.round((dr - cr) * 100) / 100 };
}

/** yyyy-MM-dd of a date (local), or of the date part of an ISO string. */
export function isoDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  if (typeof d === 'string') return d.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

/** dd-MM-yyyy for the screen. */
export const dmy = (iso: string | null | undefined): string => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');

/** On the books start: "18 days" overdue, "not due", or for an advance "paid in advance". */
export function overdueText(b: Pick<OpeningBillDto, 'refType' | 'dueDate'>, booksStart: string | null | undefined): { text: string; late: boolean } {
  if (b.refType === 2) return { text: 'paid in advance', late: false };
  if (!b.dueDate || !booksStart) return { text: '—', late: false };
  const days = Math.round((Date.parse(booksStart.slice(0, 10)) - Date.parse(b.dueDate.slice(0, 10))) / 86400000);
  return days > 0 ? { text: `${days} ${days === 1 ? 'day' : 'days'}`, late: true } : { text: 'not due', late: false };
}

/** The next bill number after "KES/2025/1184" is "KES/2025/1185"; with no number at the end, "-2" is added. */
export function nextBillNo(no: string): string {
  const m = /^(.*?)(\d+)$/.exec(no ?? '');
  if (!m) return no ? `${no}-2` : '';
  const n = String(Number(m[2]) + 1).padStart(m[2].length, '0');
  return m[1] + n;
}

/** What is wrong with the bills on screen before they are sent (the API checks the same), or null. */
export function billsProblem(bills: OpeningBillDto[], trackBy: number, booksStart: string | null | undefined): string | null {
  const seen = new Set<string>();
  let n = 0;
  for (const b of bills) {
    n++;
    const amount = parseAmount(b.amount);
    if (!amount && !(b.billNo ?? '').trim()) continue;
    const at = ` (line ${n})`;
    if (amount == null || amount <= 0) return 'Enter the amount' + at + '.';
    if (b.refType === 1 && !(b.billNo ?? '').trim()) return 'Enter the bill number' + at + '.';
    if (!b.billDate) return 'Enter the bill date' + at + '.';
    if (booksStart && b.billDate.slice(0, 10) > booksStart.slice(0, 10)) return `A bill dated after the books start (${dmy(booksStart)}) is not an opening${at}.`;
    if (b.dueDate && b.dueDate < b.billDate) return 'The due date is before the bill date' + at + '.';
    if (trackBy > 0 && !b.costCentreId) return 'Choose the cost centre' + at + '.';
    if (trackBy === 2 && !b.finProjectId) return 'Choose the project' + at + '.';
    if (b.refType === 1) {
      const key = b.billNo.trim().toLowerCase();
      if (seen.has(key)) return `Bill number ${b.billNo.trim()} is used twice.`;
      seen.add(key);
    }
  }
  return null;
}
