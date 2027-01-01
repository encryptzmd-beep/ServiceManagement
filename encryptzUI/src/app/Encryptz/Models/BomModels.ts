// Finance › Masters › BOM (page 42, ProjectDB 107, MainDB 129). Quantities are in the item's base unit.

/** An item to choose. refuse: 0 fine, 1 not goods kept in stock, 2 inactive. bomId: it has a BOM. */
export interface BomItem {
  itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  bomId?: number | null; refuse?: number;
}
/** unitCost: today's stock cost of a component, or the typed cost of a by-product; empty without View on Finance Stock Value. */
export interface BomLine {
  itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; qty: number; lossPct?: number; unitCost?: number | null; hasBom?: boolean;
}
export interface BomExtra { name: string; amount: number; }
export interface Bom {
  bomId: number; itemId: number; itemName?: string | null; itemCode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; itemUsable?: boolean;
  qty: number; note?: string | null; isActive: boolean; version?: number | null; changedAt?: string | null; changedBy?: string | null;
  previousId?: number | null; nextId?: number | null; showValue?: boolean;
  components: BomLine[]; byProducts: BomLine[]; extras: BomExtra[];
}
export interface BomRow {
  bomId: number; itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; unitSymbol?: string | null; decimals?: number;
  trackBatch?: boolean; trackSerial?: boolean; trackExpiry?: boolean; qty: number; note?: string | null; isActive: boolean;
  components: number; byProducts: number; byProduct?: string | null; costOfOne?: number | null; changedAt?: string | null; changedBy?: string | null;
}
export interface BomPage { showValue: boolean; hasMore: boolean; rows: BomRow[]; }
