/** Finance › Masters › Opening Balances › Stock (page 25): FinanceOpeningsController (stock), ProjectDB 88. */

/** chip: 0 all, 1 with stock, 2 without, 3 batch / serial items. groupId: null all, 0 Primary, else the group with its sub-groups. */
export interface StockOpeningQuery { locationId?: number | null; groupId?: number | null; find?: string; chip?: number; skip?: number; take?: number; }

/** One item with its opening in the branch. godownId, godownName and rate are set only when it has one row. */
export interface StockOpeningItem {
  itemId: number; name: string; code: string | null; itemGroupId: number | null; groupName: string | null; groupPath: string | null;
  unitSymbol: string; decimals: number; trackBatch: boolean; trackExpiry: boolean; trackSerial: boolean; purchaseRate: number | null; isActive: boolean;
  qty: number; amount: number; rowsCount: number; godownCount: number; batchCount: number; serialCount: number;
  godownId: number | null; godownName: string | null; rate: number | null; version: number; total: number;
}
export interface StockGodown { godownId: number; name: string; isDefault: boolean; }
export interface StockOpeningGrid {
  booksStart: string | null; multipleGodowns: boolean; itemCount: number; withStock: number; value: number; branchValue: number;
  godowns: StockGodown[]; rows: StockOpeningItem[];
}
/** A godown × batch row of an item; dates yyyy-MM-dd. */
export interface StockOpeningRow {
  stockOpeningId?: number; godownId: number; godownName?: string | null; batchNo: string | null; mfgDate: string | null; expiryDate: string | null;
  qty: number; rate: number; amount?: number; serials: string[];
}
export interface StockOpeningItemSave { itemId: number; version: number; rows: StockOpeningRow[]; }
export interface SpareStock { itemId: number; name: string; code: string | null; qty: number; purchaseRate: number | null; trackBatch: boolean; trackSerial: boolean; }
export interface ItemStockUse { locationId: number; locationName: string; qty: number; amount: number; rowsCount: number; noExpiry: number; serialCount: number; }
