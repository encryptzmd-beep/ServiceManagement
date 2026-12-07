/** ₹ with two decimals, Indian grouping: 48500 → "₹48,500.00". */
export function inr(value: number | null | undefined): string {
  return '₹' + Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** The rate a line charges: the item master's sales rate, or its MRP when there is none. */
export function chargedRate(p: { mrp?: number | null; salesRate?: number | null }): number {
  return p.salesRate != null ? Number(p.salesRate) : Number(p.mrp || 0);
}

/**
 * What a product search shows at the right of a product: the rate it is billed at, and the MRP
 * under it (the bill prints the MRP and charges the rate).
 */
export function productRateLabels(p: { mrp?: number | null; salesRate?: number | null }): { rate: string; mrp: string } {
  return { rate: 'Rate ' + inr(chargedRate(p)), mrp: 'MRP ' + inr(p.mrp) };
}

/** A spare part row of the product search (ItemType "Spare"; it has no product master id). */
export function isSparePart(p: { itemType?: string | null; sparePartId?: number | null }): boolean {
  return p.itemType === 'Spare' && !!p.sparePartId;
}

/** A key that tells a product and a spare part apart (both lists number from 1). */
export function itemKey(p: { productMasterId?: number | null; itemType?: string | null; sparePartId?: number | null }): string {
  return isSparePart(p) ? 's' + p.sparePartId : 'p' + (p.productMasterId ?? 0);
}
