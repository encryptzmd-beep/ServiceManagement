import { Bom, BomLine } from '../../Models/BomModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { roundDown, roundTo, roundUp } from '../finance-bom-component/bom-rules';
import { MoveLine, fromStock, setQty } from '../finance-godown-transfer-component/godown-transfer-rules';
import { ExtraLine, MadeLine, newMade, savedExtra, setMadeQty, setRate } from './stock-journal-rules';

/** Fill from BOM (page 42): the lines of a stock journal for a quantity made. Everything can be changed before the journal is saved. */

export interface NeedRow { line: BomLine; needed: number; have: number; left: number; }
export interface FillPlan { rows: NeedRow[]; enough: number; byProducts: { line: BomLine; qty: number }[]; extras: { name: string; amount: number }[]; }

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const of = (rows: GodownStockRow[], itemId: number): GodownStockRow[] => rows.filter(r => r.itemId === itemId);

/** What is needed for qty, against what the godown has. enough: how many can be made from it. */
export function fillPlan(bom: Bom, qty: number, stock: GodownStockRow[]): FillPlan {
  const times = qty / +bom.qty;
  let enough = Infinity;
  const rows = bom.components.map(line => {
    const each = +line.qty * (100 + +(line.lossPct ?? 0)) / 100, d = line.decimals ?? 0;
    const have = roundTo(of(stock, line.itemId).reduce((t, r) => t + +r.fromQty, 0), 4), needed = roundUp(each * times, d);
    enough = Math.min(enough, have * +bom.qty / each);
    return { line, needed, have, left: roundTo(have - needed, 4) };
  });
  return {
    rows, enough: Number.isFinite(enough) ? roundDown(enough, bom.decimals ?? 0) : 0,
    byProducts: bom.byProducts.map(line => ({ line, qty: roundTo(+line.qty * times, line.decimals ?? 0) })).filter(b => b.qty > 0),
    extras: bom.extras.map(e => ({ name: e.name, amount: round2(+e.amount * times) })).filter(e => e.amount > 0),
  };
}

/**
 * The used lines: a batch with the earliest expiry first (the stock comes in that order); what is short stays on the last batch, so the
 * line says so. Pieces with serial numbers are ticked by the person: the line only says how many.
 */
export function fillUsed(plan: FillPlan, stock: GodownStockRow[]): MoveLine[] {
  const out: MoveLine[] = [];
  for (const { line, needed } of plan.rows) {
    const rows = of(stock, line.itemId);
    if (!rows.length) rows.push({ itemId: line.itemId, itemName: line.itemName, itemCode: line.itemCode, unitSymbol: line.unitSymbol, decimals: line.decimals, trackBatch: line.trackBatch, trackSerial: line.trackSerial,
      trackExpiry: line.trackExpiry, batchNo: null, expiryDate: null, fromQty: 0, toQty: 0, unitCost: line.unitCost ?? null, serials: [] } as GodownStockRow);
    let rest = needed;
    rows.forEach((r, i) => {
      if (!(rest > 0)) return;
      const l = fromStock(r), q = i === rows.length - 1 ? rest : Math.min(rest, l.fromQty);
      if (!(q > 0)) return;
      if (l.trackSerial) l.need = q; else setQty(l, String(q));
      out.push(l);
      rest = roundTo(rest - q, 4);
    });
  }
  return out;
}

/** The made lines: the item itself, its cost worked out, then the by-products at the cost of the BOM. */
export function fillMade(bom: Bom, qty: number, plan: FillPlan): MadeLine[] {
  const line = (i: BomLine | Bom, n: number, cost?: number | null): MadeLine => {
    const l = newMade({ itemId: i.itemId, itemName: i.itemName, itemCode: i.itemCode, unitSymbol: i.unitSymbol, decimals: i.decimals, trackBatch: i.trackBatch, trackSerial: i.trackSerial, trackExpiry: i.trackExpiry });
    if (l.trackSerial) l.need = n; else setMadeQty(l, String(n));
    if (cost != null) setRate(l, String(+cost));
    return l;
  };
  return [line(bom, qty), ...plan.byProducts.map(b => line(b.line, b.qty, b.line.unitCost))];
}
export const fillExtras = (plan: FillPlan): ExtraLine[] => plan.extras.map(savedExtra);
