import { Item, ItemGroup } from '../../Models/ItemModels';

export const GOODS = 1;
export const SERVICE = 2;
export const TAXABILITY = [{ id: 1, label: 'Taxable' }, { id: 2, label: 'Exempt' }, { id: 3, label: 'Nil rated' }, { id: 4, label: 'Non-GST' }];
export const ITC_TYPES = [{ id: 1, label: 'Inputs' }, { id: 2, label: 'Capital goods' }, { id: 3, label: 'Ineligible' }];
export const RATE_MAX = 9_999_999_999.99;

export function taxabilityName(t: number): string { return TAXABILITY.find(x => x.id === t)?.label ?? 'Taxable'; }
/** "18%", "0.25%" (a GST rate as people write it). */
export function pct(rate: number): string { return `${+rate}%`; }

/** A new item: goods, the base unit given (NOS), Primary group. */
export function blankItem(baseUnitId: number): Item {
  return {
    itemId: 0, kind: GOODS, name: '', code: null, barcode: null, itemGroupId: null, description: null, baseUnitId, reportUnitId: null, hsnCode: null,
    taxability: 1, itcType: 1, maintainStock: true, costing: null, trackBatch: false, trackExpiry: false, trackSerial: false, negativeStock: null, warrantyMonths: null,
    reorderLevel: null, minOrderQty: null, purchaseRate: null, salesRate: null, mrp: null, ratesIncludeGst: false,
    productMasterId: null, sparePartId: null, isActive: true, version: null, units: [],
  };
}

const blank = (s: string | null | undefined) => (s ?? '').trim() === '';

/** The same checks the API makes (ItemRules.Prepare), so the form says what is wrong before saving. */
export function itemProblem(f: Item): string | null {
  const name = (f.name ?? '').trim();
  if (f.kind !== GOODS && f.kind !== SERVICE) return 'Choose Goods or Service.';
  if (!name) return 'Enter the item name.';
  if (name.length > 200) return 'The name is at most 200 characters.';
  if ((f.code ?? '').trim().length > 100) return 'The code is at most 100 characters.';
  if ((f.barcode ?? '').trim().length > 40) return 'The barcode is at most 40 characters.';
  if ((f.description ?? '').trim().length > 500) return 'The description is at most 500 characters.';
  if (!f.baseUnitId) return 'Choose the base unit.';
  const hsn = (f.hsnCode ?? '').replace(/[\s.]/g, '');
  if (hsn) {
    if (!/^\d{2,8}$/.test(hsn)) return 'HSN/SAC is 2 to 8 digits.';
    if (f.kind === SERVICE && !hsn.startsWith('99')) return 'A service needs a SAC (99…).';
    if (f.kind === GOODS && hsn.startsWith('99')) return 'Goods need an HSN code; 99… is a SAC for services.';
  }
  if (f.kind === GOODS) {
    if (!f.maintainStock && (f.trackBatch || f.trackSerial)) return 'Batch and serial numbers need Maintain stock.';
    if (f.trackExpiry && !f.trackBatch) return 'Track expiry needs Track batch.';
    if (f.trackSerial && f.warrantyMonths != null && (f.warrantyMonths < 0 || f.warrantyMonths > 600 || !Number.isInteger(f.warrantyMonths))) return 'Warranty is 0 to 600 months.';
  }
  for (const [label, v] of [['Purchase rate', f.purchaseRate], ['Sales rate', f.salesRate], ['MRP', f.mrp]] as const)
    if (v != null && (v < 0 || v > RATE_MAX)) return `${label} must be between 0 and 9,999,999,999.99.`;
  for (const [label, v] of [['Reorder level', f.reorderLevel], ['Minimum order qty', f.minOrderQty]] as const)
    if (v != null && v < 0) return `${label} cannot be less than 0.`;
  const seen = new Set<number>();
  for (const u of f.units) {
    if (!u.unitId) return 'Choose the unit in Other units.';
    if (u.unitId === f.baseUnitId) return 'The base unit cannot be added again.';
    if (seen.has(u.unitId)) return `${u.unitSymbol ?? 'That unit'} is already in the list.`;
    seen.add(u.unitId);
    if (!(u.factor > 0)) return 'The factor must be more than 0.';
  }
  if (f.units.filter(u => u.isPurchaseDefault).length > 1) return 'Only one unit can be the purchase default.';
  if (f.units.filter(u => u.isSalesDefault).length > 1) return 'Only one unit can be the sales default.';
  if (f.reportUnitId && f.reportUnitId !== f.baseUnitId && !f.units.some(u => u.unitId === f.reportUnitId))
    return 'The GST report unit must be the base unit or one of the other units.';
  return null;
}

/** What is sent: trimmed, empty → null; a service carries no stock fields. */
export function cleanItem(f: Item): Item {
  const svc = f.kind === SERVICE;
  return {
    ...f, name: f.name.trim(), code: blank(f.code) ? null : f.code!.trim(), barcode: blank(f.barcode) ? null : f.barcode!.trim(),
    description: blank(f.description) ? null : f.description!.trim(), hsnCode: blank(f.hsnCode) ? null : f.hsnCode!.replace(/[\s.]/g, ''),
    maintainStock: svc ? false : f.maintainStock, trackBatch: svc ? false : f.trackBatch, trackExpiry: svc ? false : f.trackExpiry,
    trackSerial: svc ? false : f.trackSerial, costing: svc ? null : f.costing, negativeStock: svc ? null : f.negativeStock,
    warrantyMonths: svc || !f.trackSerial ? null : f.warrantyMonths ?? null, reorderLevel: svc ? null : f.reorderLevel, minOrderQty: svc ? null : f.minOrderQty,
    reportUnitId: f.reportUnitId === f.baseUnitId ? null : f.reportUnitId,
  };
}

/** Groups as a tree, for the picker: name with its depth. */
export function groupTree<T extends ItemGroup>(groups: T[]): { group: T; depth: number }[] {
  const out: { group: T; depth: number }[] = [];
  const byParent = new Map<number | null, T[]>();
  for (const g of groups) {
    const key = g.parentId && groups.some(p => p.itemGroupId === g.parentId) ? g.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), g]);
  }
  const walk = (parent: number | null, depth: number, seen: Set<number>) => {
    for (const g of (byParent.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
      if (seen.has(g.itemGroupId)) continue;
      seen.add(g.itemGroupId);
      out.push({ group: g, depth });
      walk(g.itemGroupId, depth + 1, seen);
    }
  };
  walk(null, 0, new Set());
  return out;
}

/** "Product", "Spare part" or "Finance": where an item comes from. */
export function sourceOf(r: { productMasterId: number | null; sparePartId: number | null }): 'Product' | 'Spare part' | 'Finance' {
  return r.productMasterId ? 'Product' : r.sparePartId ? 'Spare part' : 'Finance';
}

export function money(v: number | null | undefined): string {
  return v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** An HSN / SAC as typed, without spaces and dots. */
export function hsnTyped(v: string | null | undefined): string { return (v ?? '').replace(/[\s.]/g, ''); }
export function notInHsnList(typed: string): string { return `HSN "${typed.trim()}" is not in your HSN list. Pick one from the list, or clear it.`; }
