import { Gstr3b, Gstr3bAmount, Gstr3bLine, Gstr3bTax } from '../../Models/Gstr3bModels';

/** GSTR-3B (page 52, approved mock docs/mockups/finance-gstr3b.html). */
export type Gstr3bTab = 'return' | 'pay' | 'checks';
export const GSTR3B_TABS: { id: Gstr3bTab; name: string }[] = [{ id: 'return', name: 'Return' }, { id: 'pay', name: 'To pay' }, { id: 'checks', name: 'Checks' }];
export const FIX3B_TEXT: Record<string, string> = { ledger: 'Open the ledger', voucher: 'Open the bill', journal: 'Open the voucher', gstr1: 'Open GSTR-1', gstr2b: 'Open GSTR-2B Reconciliation' };

export type TaxKey = keyof Gstr3bTax;
export const TAXES: { key: TaxKey; name: string }[] = [{ key: 'igst', name: 'IGST' }, { key: 'cgst', name: 'CGST' }, { key: 'sgst', name: 'SGST' }, { key: 'cess', name: 'Cess' }];

/** The amounts the books do not hold, in the order of the dialog. */
export const AMOUNTS: { kind: number; name: string; table: string; taxes: TaxKey[] }[] = [
  { kind: 1, name: 'Input tax paid on import of goods', table: '4 (A)(1)', taxes: ['igst', 'cess'] },
  { kind: 2, name: 'Credit from an input service distributor', table: '4 (A)(4)', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 3, name: 'Taken back for good: rules 38, 42, 43', table: '4 (B)(1)', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 4, name: 'Taken back for now: bill not paid in 180 days, goods not received', table: '4 (B)(2)', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 5, name: 'Taken again, was in 4 (B)(2) of an earlier month', table: '4 (A)(5) and 4 (D)(1)', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 6, name: 'Credit from the month before', table: 'To pay', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 7, name: 'Interest', table: '5.1', taxes: ['igst', 'cgst', 'sgst', 'cess'] },
  { kind: 8, name: 'Late fee', table: '5.1', taxes: ['cgst', 'sgst'] },
];
/** The lines that hold only what is typed: Enter opens the dialog. */
export const TYPED_LINES: Record<string, number> = { impg: 1, isd: 2, rev2: 4, again: 5 };

export type AmountForm = Record<string, string>;
export const boxName = (kind: number, tax: TaxKey): string => `a${kind}-${tax}`;
export function amountForm(amounts: Gstr3bAmount[]): AmountForm {
  const f: AmountForm = {};
  for (const a of AMOUNTS) for (const t of a.taxes) { const v = +(amounts.find(x => x.kind === a.kind)?.[t] ?? 0); f[boxName(a.kind, t)] = v ? `${v}` : ''; }
  return f;
}
/** The form as it is sent, or why it is not right. */
export function readAmounts(f: AmountForm): { amounts: Gstr3bAmount[]; problem: string } {
  const amounts: Gstr3bAmount[] = [];
  for (const a of AMOUNTS) {
    const x: Gstr3bAmount = { kind: a.kind, igst: 0, cgst: 0, sgst: 0, cess: 0 };
    for (const t of a.taxes) {
      const s = (f[boxName(a.kind, t)] ?? '').replace(/[,\s]/g, '');
      if (s && !/^\d{1,10}(\.\d{1,2})?$/.test(s)) return { amounts: [], problem: `${a.name}: ${t === 'cess' ? 'cess' : t.toUpperCase()} is an amount like 1250.50, not below 0.` };
      x[t] = +s || 0;
    }
    if (x.igst || x.cgst || x.sgst || x.cess) amounts.push(x);
  }
  return { amounts, problem: '' };
}

export const taxOf = (f: Gstr3bTax): number => Math.round((+f.igst + +f.cgst + +f.sgst + +f.cess) * 100) / 100;
export const sum = <T>(rows: T[], of: (r: T) => number): number => Math.round(rows.reduce((s, r) => s + +of(r), 0) * 100) / 100;

/** The lines under their headings. */
export function groups(lines: Gstr3bLine[]): { name: string; lines: Gstr3bLine[] }[] {
  const out: { name: string; lines: Gstr3bLine[] }[] = [];
  for (const l of lines) { const last = out[out.length - 1]; if (last?.name === l.group) last.lines.push(l); else out.push({ name: l.group, lines: [l] }); }
  return out;
}
/** What the cards at the top say. */
export function cards(d: Gstr3b): { sales: number; credit: number; back: number; cash: number; reverse: number } {
  const line = (id: string) => d.lines.find(l => l.id === id), tax = (id: string) => { const l = line(id); return l ? taxOf(l) : 0; };
  return { sales: sum(d.pay, p => p.onSales), credit: tax('net'), back: -(tax('rev1') + tax('rev2')) || 0, cash: sum(d.pay, p => p.cash), reverse: tax('rcm') };
}
