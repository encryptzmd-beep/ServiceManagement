/** The rules of the Stock tab of Opening Balances (page 25) that need no server: parsing, checks, labels. */
import { SpareStock, StockOpeningItem, StockOpeningRow } from '../../Models/StockOpeningModels';

export const STOCK_CHIPS = [
  { id: 0, name: 'All' }, { id: 1, name: 'With stock' }, { id: 2, name: 'Without' }, { id: 3, name: 'Batch / serial' },
];

/** "1,200.5" → 1200.5; "" → 0; not a number → null. */
export function parseQty(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const t = (text ?? '').replace(/,/g, '').trim();
  if (!t) return 0;
  if (!/^-?\d*\.?\d+$/.test(t) && !/^-?\d+\.$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const decimalsOf = (n: number) => { const s = String(n); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };

export function qtyText(qty: number | null | undefined, decimals: number): string {
  if (!qty) return '';
  return qty.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function rateText(rate: number | null | undefined): string {
  if (rate == null) return '';
  return rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

/** Serial numbers from a text box: one per line (or pasted from Excel with tabs / commas), trimmed, blanks left out. */
export function serialsFrom(text: string): string[] {
  return (text ?? '').split(/[\r\n\t,;]+/).map(s => s.trim()).filter(Boolean);
}

/** The item opens the panel instead of being typed in the grid. */
export function needsPanel(item: Pick<StockOpeningItem, 'trackBatch' | 'trackSerial' | 'rowsCount'>): boolean {
  return item.trackBatch || item.trackSerial || item.rowsCount > 1;
}

/** The link of a panel item: "3 serials ›", "2 batches ›", "2 godowns ›", or "Add batches ›". */
export function panelLabel(item: StockOpeningItem): string {
  if (item.trackSerial) return item.serialCount ? `${item.serialCount} ${item.serialCount === 1 ? 'serial' : 'serials'} ›` : 'Add serials ›';
  if (item.trackBatch) return item.batchCount ? `${item.batchCount} ${item.batchCount === 1 ? 'batch' : 'batches'} ›` : 'Add batches ›';
  return `${item.godownCount} godowns ›`;
}

export function trackTag(item: Pick<StockOpeningItem, 'trackBatch' | 'trackExpiry' | 'trackSerial'>): string {
  if (item.trackSerial) return 'Serial';
  if (item.trackBatch) return item.trackExpiry ? 'Batch · expiry' : 'Batch';
  return '';
}

/** What is wrong with the rows of an item, or null. The server checks again. */
export function rowsProblem(item: StockOpeningItem, rows: StockOpeningRow[], multipleGodowns: boolean): string | null {
  const seen = new Set<string>();
  const serials = new Set<string>();
  for (const r of rows) {
    if (!(r.qty > 0)) return `${item.name}: type a quantity above 0 on every row, or remove the row.`;
    if (decimalsOf(r.qty) > item.decimals) return `${item.name}: ${item.unitSymbol} takes ${item.decimals} decimal(s).`;
    if (!(r.rate >= 0)) return `${item.name}: the rate cannot be less than 0.`;
    if (multipleGodowns && !r.godownId) return `${item.name}: choose the godown of every row.`;
    const batch = (r.batchNo ?? '').trim();
    if (item.trackBatch) {
      if (!batch) return `${item.name}: type the batch number of every row.`;
      if (item.trackExpiry && !r.expiryDate) return `${item.name}: type the expiry date of batch ${batch}.`;
      if (r.expiryDate && r.mfgDate && r.expiryDate < r.mfgDate) return `${item.name}: batch ${batch} expires before it was made.`;
    }
    const key = `${r.godownId}|${batch.toUpperCase()}`;
    if (seen.has(key)) return item.trackBatch ? `${item.name}: batch ${batch} is twice in one godown.` : `${item.name}: a godown is used twice.`;
    seen.add(key);
    if (item.trackSerial) {
      if (!Number.isInteger(r.qty)) return `${item.name}: serial items are counted in whole pieces.`;
      if (r.serials.length !== r.qty) return `${item.name}: ${r.qty} piece(s) need ${r.qty} serial number(s); ${r.serials.length} typed.`;
      for (const s of r.serials) {
        const k = s.toUpperCase();
        if (serials.has(k)) return `Serial number ${s} is typed twice.`;
        serials.add(k);
      }
    }
  }
  return null;
}

/** "Take from spare parts stock": what can be filled. Batch and serial items are left for typing. */
export function spareSummary(list: SpareStock[]): { ready: SpareStock[]; noRate: SpareStock[]; tracked: SpareStock[] } {
  const tracked = list.filter(s => s.trackBatch || s.trackSerial);
  const plain = list.filter(s => !s.trackBatch && !s.trackSerial);
  return { ready: plain.filter(s => s.purchaseRate != null), noRate: plain.filter(s => s.purchaseRate == null), tracked };
}

/** The next batch number when it ends in digits: R32-2511 → R32-2512; otherwise the same. */
export function nextBatchNo(no: string | null | undefined): string {
  const t = no ?? '';
  const m = /^(.*?)(\d+)$/.exec(t);
  if (!m) return t;
  const n = String(Number(m[2]) + 1).padStart(m[2].length, '0');
  return m[1] + n;
}

/** Value of a row, rounded to paise as the server does. */
export const valueOf = (qty: number, rate: number): number => Math.round(qty * rate * 100) / 100;
