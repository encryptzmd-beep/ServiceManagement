import { HsnImportRow, HsnRate, HsnRateAdd } from '../../../Models/HsnModels';

/** The GST rates in use (full rate: CGST + SGST, or IGST). The API checks the same list. */
export const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 12, 18, 28, 40];
export const MAX_IMPORT_ROWS = 2000;

const pct = (n: number) => `${+n.toFixed(3)}%`;

/** "18%", "5% / 18%", "—". */
export function rateText(min: number | null | undefined, max: number | null | undefined): string {
  if (min == null) return '—';
  return max == null || min === max ? pct(min) : `${pct(min)} / ${pct(max)}`;
}

/** "9 + 9": CGST and SGST are each half the rate. */
export function splitText(rate: number | null | undefined): string {
  if (rate == null) return '';
  const h = +(rate / 2).toFixed(4);
  return `${h} + ${h}`;
}

const money = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** When a rate applies, in words. */
export function condText(r: Pick<HsnRate, 'condType' | 'condValue' | 'condText'>): string {
  switch (r.condType) {
    case 1: return `Sale value up to ${money(r.condValue ?? 0)}`;
    case 2: return `Sale value above ${money(r.condValue ?? 0)}`;
    case 3: return r.condText ?? 'As described';
    default: return 'Always';
  }
}

export function cessText(r: Pick<HsnRate, 'cessType' | 'cessPercent' | 'cessPerUnit'>): string {
  switch (r.cessType) {
    case 1: return pct(r.cessPercent ?? 0);
    case 2: return `${money(r.cessPerUnit ?? 0)} / unit`;
    case 3: return `${pct(r.cessPercent ?? 0)} + ${money(r.cessPerUnit ?? 0)} / unit`;
    default: return '—';
  }
}

/** dd-MM-yyyy from yyyy-MM-dd… */
export function dmy(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
}

/** A rate is in force on a date (yyyy-MM-dd). */
export function inForce(r: Pick<HsnRate, 'fromDate' | 'toDate'>, on: string): boolean {
  return r.fromDate.slice(0, 10) <= on && (!r.toDate || r.toDate.slice(0, 10) >= on);
}

/** The same checks the API makes on a rate change. */
export function rateProblem(f: HsnRateAdd, sourceRequired: boolean): string | null {
  if (!f.fromDate) return 'Enter the date the rate starts on.';
  if (f.fromDate < '2017-07-01') return 'GST started on 01-07-2017; the rate cannot start earlier.';
  if (f.gstRate == null || !GST_RATES.includes(+f.gstRate)) return `GST % must be one of ${GST_RATES.join(', ')}.`;
  if ((f.condType === 1 || f.condType === 2) && !(f.condValue != null && f.condValue > 0)) return 'Enter the sale value the condition compares with.';
  if (f.condType === 3 && !(f.condText ?? '').trim()) return 'Enter the words the description contains.';
  if ((f.cessType === 1 || f.cessType === 3) && !(f.cessPercent != null && f.cessPercent > 0 && f.cessPercent <= 300)) return 'Enter the cess % (up to 300).';
  if ((f.cessType === 2 || f.cessType === 3) && !(f.cessPerUnit != null && f.cessPerUnit > 0)) return 'Enter the cess per unit.';
  if (sourceRequired && !(f.source ?? '').trim()) return 'Enter the source (the notification), for example 9/2025-CT(Rate).';
  return null;
}

/** The columns of the import sheet, in order. */
export const IMPORT_COLUMNS = ['Code', 'Type', 'Description', 'UQC', 'Starts on', 'GST %', 'Cess %', 'Cess per unit', 'Source', 'Verified'];

export const cellText = (v: unknown): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map(t => t.text).join('');
    if (o.text != null) return String(o.text);
    if (o.result != null) return cellText(o.result);
  }
  return String(v).trim();
};

/** 22-09-2025, 2025-09-22 or an Excel date → yyyy-MM-dd; null when empty or not a date. */
export function isoDate(v: unknown): string | null {
  const t = cellText(v);
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const num = (v: unknown): number | null => {
  const t = cellText(v).replace(/[%₹,\s]/g, '');
  if (!t) return null;
  const n = Number(t);
  return isFinite(n) ? n : NaN;
};

/** The rows of a sheet (row 1 = titles), as the API takes them. A bad number stays NaN → null so the API refuses it. */
export function importRows(values: unknown[][]): HsnImportRow[] {
  const rows: HsnImportRow[] = [];
  values.forEach((r, i) => {
    if (i === 0 || !r || r.every(c => cellText(c) === '')) return;
    const n = (k: number) => { const x = num(r[k]); return x == null || isNaN(x) ? (x == null ? null : -1) : x; };
    rows.push({
      rowNumber: i + 1, code: cellText(r[0]) || null, kind: (cellText(r[1]).toUpperCase().startsWith('S') ? 'S' : cellText(r[1]) ? 'G' : null),
      description: cellText(r[2]) || null, uqc: cellText(r[3]) || null, fromDate: isoDate(r[4]),
      gstRate: n(5), cessPercent: n(6), cessPerUnit: n(7), source: cellText(r[8]) || null, verified: /^(y|yes|1|true)$/i.test(cellText(r[9])),
    });
  });
  return rows;
}

export async function workbook(): Promise<any> {
  const mod: any = await import('exceljs');
  const Workbook = (mod.default ?? mod).Workbook ?? mod.Workbook;
  return new Workbook();
}

/** The first sheet of an .xlsx file as rows of cell values (index 0 = column A). */
export async function readSheet(file: File): Promise<unknown[][]> {
  const wb = await workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  const out: unknown[][] = [];
  ws?.eachRow({ includeEmpty: true }, (row: any, n: number) => { out[n - 1] = (row.values as unknown[]).slice(1); });
  return Array.from(out, r => r ?? []);
}

export async function downloadSheet(name: string, titles: string[], rows: string[][], fileName: string): Promise<void> {
  const wb = await workbook();
  const ws = wb.addWorksheet(name);
  ws.columns = titles.map(t => ({ header: t, width: Math.max(12, t.length + 2), style: { numFmt: '@' } }));
  rows.forEach(r => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  const buffer = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

/** Today in India, yyyy-MM-dd. */
export function todayIso(): string {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}
